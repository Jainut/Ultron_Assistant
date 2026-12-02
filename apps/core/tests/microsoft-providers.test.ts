import assert from "node:assert/strict";
import test from "node:test";

import { MicrosoftCalendarProvider } from "../src/providers/microsoft/microsoft-calendar.provider.ts";
import { MicrosoftMailProvider } from "../src/providers/microsoft/microsoft-mail.provider.ts";
import { createMicrosoftOAuthClient } from "../src/providers/microsoft/microsoft-oauth.ts";
import { MicrosoftTodoProvider } from "../src/providers/microsoft/microsoft-todo.provider.ts";
import {
    ProviderConflictError,
    ProviderValidationError,
    type UserConfirmation,
} from "../src/providers/provider.ts";
import { providerDateTime } from "../src/providers/types.ts";
import { InMemorySecretStore } from "../src/security/secret-store.ts";
import type { FetchTransport } from "../src/security/oauth2-desktop.ts";

const oauth = {
    async getAccessToken(): Promise<string> {
        return "microsoft-test-token";
    },
};

const confirmed = (action: string): UserConfirmation => ({
    confirmedByUser: true,
    confirmedAt: new Date(),
    action,
});

test("Microsoft OAuth usa tenant v2, PKCE loopback e scopes mínimos escolhidos", async () => {
    const store = new InMemorySecretStore({ insecurePurpose: "tests-only" });
    let authorizationUrl: URL | undefined;
    const client = createMicrosoftOAuthClient({
        clientId: "microsoft-client-id",
        tenant: "common",
        scopes: ["offline_access", "Tasks.ReadWrite", "Calendars.ReadWrite"],
        transport: async (_input, init) => {
            const form = new URLSearchParams(String(init?.body));
            assert.equal(form.get("grant_type"), "authorization_code");
            assert.equal(form.get("redirect_uri")?.startsWith("http://localhost:"), true);
            return jsonResponse({
                access_token: "graph-token",
                refresh_token: "graph-refresh",
                token_type: "Bearer",
                expires_in: 3600,
                scope: "Tasks.ReadWrite Calendars.ReadWrite",
            });
        },
    }, store);

    const state = await client.authorizeInteractive({
        timeoutMs: 5_000,
        openAuthorizationUrl: async url => {
            authorizationUrl = url;
            const callback = new URL(url.searchParams.get("redirect_uri")!);
            callback.searchParams.set("state", url.searchParams.get("state")!);
            callback.searchParams.set("code", "microsoft-code");
            assert.equal((await fetch(callback)).status, 200);
        },
    });

    assert.equal(state.authorized, true);
    assert.equal(authorizationUrl?.pathname, "/common/oauth2/v2.0/authorize");
    assert.equal(
        authorizationUrl?.searchParams.get("scope"),
        "offline_access Tasks.ReadWrite Calendars.ReadWrite",
    );
    assert.throws(() => createMicrosoftOAuthClient({
        clientId: "microsoft-client-id",
        tenant: "../common",
        scopes: ["Tasks.ReadWrite"],
    }, store), TypeError);
});

test("Outlook Mail lista, pesquisa, lê e protege escrita e envio", async () => {
    const requests: Array<{ url: URL; method: string; body?: Record<string, unknown>; headers: Headers }> = [];
    let draftCounter = 0;
    const transport: FetchTransport = async (input, init) => {
        const url = new URL(input);
        const method = init?.method ?? "GET";
        const body = init?.body
            ? JSON.parse(String(init.body)) as Record<string, unknown>
            : undefined;
        const headers = new Headers(init?.headers);
        requests.push({ url, method, body, headers });
        assert.equal(headers.get("authorization"), "Bearer microsoft-test-token");

        if (method === "GET" && url.pathname.endsWith("/mailFolders/inbox/messages")) {
            return jsonResponse({
                value: [outlookMessage("mail-1", false), outlookMessage("mail-read", true)],
                "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/messages?$skiptoken=safe",
            });
        }
        if (method === "GET" && url.pathname.endsWith("/me/messages")) {
            if (url.searchParams.get("$filter")?.startsWith("conversationId eq")) {
                return jsonResponse({ value: [outlookMessage("mail-1", false, true)] });
            }
            return jsonResponse({ value: [outlookMessage("mail-1", false)] });
        }
        if (method === "GET" && url.pathname.endsWith("/messages/mail-1")) {
            return jsonResponse(outlookMessage("mail-1", false, true));
        }
        if (method === "PATCH" && url.pathname.endsWith("/messages/mail-1")) {
            return jsonResponse(outlookMessage("mail-1", true, true));
        }
        if (method === "POST" && url.pathname.endsWith("/createReply")) {
            return jsonResponse({ id: "reply-draft", conversationId: "conversation-1" }, 201);
        }
        if (method === "PATCH" && url.pathname.endsWith("/messages/reply-draft")) {
            return jsonResponse({ id: "reply-draft", conversationId: "conversation-1", ...body });
        }
        if (method === "POST" && url.pathname.endsWith("/me/messages")) {
            draftCounter += 1;
            return jsonResponse({
                id: `draft-${draftCounter}`,
                conversationId: `draft-conversation-${draftCounter}`,
                ...body,
            }, 201);
        }
        if (method === "POST" && /\/messages\/draft-\d+\/send$/.test(url.pathname)) {
            return new Response(null, { status: 202 });
        }
        throw new Error(`Unexpected Outlook Mail request: ${method} ${url}`);
    };
    const mail = new MicrosoftMailProvider({
        oauth,
        transport,
        timeZone: "America/Sao_Paulo",
    });

    const listed = await mail.listMessages({ unreadOnly: true, maxResults: 2 });
    assert.deepEqual(listed.items.map(item => item.id), ["mail-1"]);
    assert.equal(listed.items[0]?.subject.trust, "untrusted");
    assert.equal(listed.items[0]?.from[0]?.address.value, "sender@example.com");
    assert.match(listed.nextPageToken ?? "", /\$skiptoken=safe/);
    const listRequest = requests[0]!;
    assert.equal(listRequest.url.searchParams.get("$filter"), "isRead eq false");
    assert.equal(listRequest.url.searchParams.get("$top"), "2");

    const searched = await mail.searchMessages({
        from: "sender@example.com",
        subject: "Processo seletivo",
        unreadOnly: true,
    });
    assert.equal(searched.items.length, 1);
    const search = requests.at(-1)!.url.searchParams.get("$search") ?? "";
    assert.match(search, /from:sender@example\.com/);
    assert.match(search, /subject:Processo seletivo/);

    const message = await mail.getMessage("mail-1");
    assert.equal(message.body[0]?.mimeType, "text/plain");
    assert.equal(message.body[0]?.content.trust, "untrusted");
    assert.equal(message.headers["message-id"]?.trust, "untrusted");
    assert.equal(requests.at(-1)?.headers.get("prefer"), 'outlook.body-content-type="text"');

    const thread = await mail.getThread("conversation-1");
    assert.equal(thread.messages.length, 1);
    assert.equal(thread.messages[0]?.threadId, "conversation-1");
    assert.match(requests.at(-1)?.url.searchParams.get("$filter") ?? "", /conversationId eq/);

    await mail.markAsRead("mail-1");
    assert.deepEqual(requests.at(-1)?.body, { isRead: true });

    const draft = await mail.createDraft({
        to: ["person@example.com"],
        subject: "Assunto",
        text: "Mensagem",
    });
    assert.equal(draft.id, "draft-1");
    assert.deepEqual(
        (requests.at(-1)?.body?.toRecipients as Array<{ emailAddress: { address: string } }>)[0],
        { emailAddress: { address: "person@example.com" } },
    );

    const reply = await mail.createDraft({
        to: ["sender@example.com"],
        subject: "Re: Processo seletivo",
        text: "Obrigado.",
        inReplyToMessageId: "mail-1",
        threadId: "conversation-1",
    });
    assert.equal(reply.id, "reply-draft");
    assert.equal(requests.at(-2)?.url.pathname.endsWith("/messages/mail-1/createReply"), true);

    await assert.rejects(
        mail.sendMessage({
            to: ["person@example.com"], subject: "Teste", text: "Corpo",
        }, confirmed("mail.other")),
        ProviderValidationError,
    );
    const sent = await mail.sendMessage({
        to: ["person@example.com"], subject: "Teste", text: "Corpo",
    }, confirmed("mail.send"));
    assert.equal(sent.accepted, true);
    assert.equal(sent.id, "draft-2");
    assert.equal(requests.at(-1)?.url.pathname.endsWith("/messages/draft-2/send"), true);
});

test("Microsoft To Do resolve a lista padrão, preserva origem e protege exclusão", async () => {
    const requests: Array<{ url: URL; init?: RequestInit; body?: Record<string, unknown> }> = [];
    const transport: FetchTransport = async (input, init) => {
        const url = new URL(input);
        const method = init?.method ?? "GET";
        const body = init?.body
            ? JSON.parse(String(init.body)) as Record<string, unknown>
            : undefined;
        requests.push({ url, init, body });
        assert.equal(new Headers(init?.headers).get("authorization"), "Bearer microsoft-test-token");

        if (method === "GET" && url.pathname.endsWith("/me/todo/lists")) {
            return jsonResponse({ value: [
                { id: "flagged", wellknownListName: "flaggedEmails" },
                { id: "tasks-list", wellknownListName: "defaultList", isOwner: true },
            ] });
        }
        if (method === "GET" && url.pathname.endsWith("/tasks")) {
            return jsonResponse({
                value: [
                    todoTask("active", "Responder contrato", "notStarted", "2026-08-22T02:00:00.0000000"),
                    todoTask("completed", "Já feita", "completed", "2026-08-22T02:00:00.0000000"),
                    todoTask("future", "Depois", "notStarted", "2026-09-22T02:00:00.0000000"),
                ],
                "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/todo/lists/tasks-list/tasks?$skiptoken=safe",
            });
        }
        if (method === "POST" && url.pathname.endsWith("/tasks")) {
            return jsonResponse({
                id: "created",
                status: "notStarted",
                lastModifiedDateTime: "2026-08-20T12:00:00Z",
                ...body,
            }, 201);
        }
        if (method === "PATCH" && url.pathname.endsWith("/tasks/created")) {
            return jsonResponse({
                id: "created",
                title: "Responder email",
                status: body?.status ?? "notStarted",
                body: { content: "Preparar resposta", contentType: "text" },
            });
        }
        if (method === "DELETE" && url.pathname.endsWith("/tasks/created")) {
            return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected Microsoft To Do request: ${method} ${url}`);
    };
    const tasks = new MicrosoftTodoProvider({
        oauth,
        transport,
        timeZone: "America/Sao_Paulo",
    });

    const dueMax = providerDateTime("2026-08-23T03:00:00Z", "America/Sao_Paulo");
    const listed = await tasks.listTasks({ dueMax, maxResults: 10 });
    assert.deepEqual(listed.items.map(item => item.id), ["active"]);
    assert.equal(listed.items[0]?.title.trust, "untrusted");
    assert.match(listed.nextPageToken ?? "", /\$skiptoken=safe/);
    assert.equal(requests[1]?.url.searchParams.get("$expand"), "linkedResources");
    assert.equal(new Headers(requests[1]?.init?.headers).get("prefer"), 'outlook.timezone="UTC"');

    const source = {
        trust: "untrusted" as const,
        provider: "google.gmail",
        type: "email",
        resourceId: "message-123",
        threadId: "thread-123",
    };
    const due = providerDateTime("2026-08-21T23:00:00-03:00", "America/Sao_Paulo");
    const created = await tasks.createTask({
        title: "Responder email",
        notes: "Preparar resposta",
        due,
        source,
    });
    assert.equal(created.id, "created");
    assert.equal(created.due?.iso, due.iso);
    assert.equal(created.source?.resourceId, "message-123");
    const posted = requests.find(request => request.init?.method === "POST")?.body as {
        linkedResources: Array<{ externalId: string; webUrl: string }>;
        dueDateTime: { dateTime: string; timeZone: string };
    };
    assert.equal(posted.linkedResources[0]?.externalId.includes("message-123"), false);
    assert.match(posted.linkedResources[0]?.webUrl ?? "", /^https:\/\/mail\.google\.com/);
    assert.equal(posted.dueDateTime.timeZone, "UTC");
    assert.equal(posted.dueDateTime.dateTime.endsWith("Z"), false);
    assert.equal(requests.filter(request => request.url.pathname.endsWith("/me/todo/lists")).length, 1);

    await tasks.createTask({
        title: "Responder Outlook",
        source: {
            trust: "untrusted",
            provider: "microsoft.outlook-mail",
            type: "email",
            resourceId: "outlook-message-1",
        },
    });
    const outlookPost = requests.filter(request => request.init?.method === "POST").at(-1)?.body as {
        linkedResources: Array<{ webUrl: string }>;
    };
    assert.equal(
        outlookPost.linkedResources[0]?.webUrl,
        "https://outlook.office.com/mail/",
    );

    const completed = await tasks.completeTask("created");
    assert.equal(completed.status, "completed");
    await assert.rejects(
        tasks.deleteTask("created", confirmed("task.other")),
        ProviderValidationError,
    );
    await tasks.deleteTask("created", confirmed("task.delete"));
    assert.equal(requests.at(-1)?.init?.method, "DELETE");
});

test("Outlook Calendar usa calendarView, evita conflito e mantém confirmação central", async () => {
    const requests: Array<{ url: URL; init?: RequestInit; body?: Record<string, unknown> }> = [];
    let returnConflict = true;
    const transport: FetchTransport = async (input, init) => {
        const url = new URL(input);
        const method = init?.method ?? "GET";
        const body = init?.body
            ? JSON.parse(String(init.body)) as Record<string, unknown>
            : undefined;
        requests.push({ url, init, body });
        assert.equal(new Headers(init?.headers).get("authorization"), "Bearer microsoft-test-token");

        if (method === "GET" && url.pathname.endsWith("/calendarView")) {
            return jsonResponse({ value: returnConflict ? [calendarEvent("busy", "Ocupado")] : [] });
        }
        if (method === "POST" && url.pathname.endsWith("/calendar/events")) {
            return jsonResponse({
                id: "created-event",
                showAs: "busy",
                subject: body?.subject,
                start: body?.start,
                end: body?.end,
                isAllDay: body?.isAllDay,
                attendees: body?.attendees,
            }, 201);
        }
        if (method === "PATCH" && url.pathname.endsWith("/events/created-event")) {
            return jsonResponse({
                id: "created-event",
                showAs: "busy",
                subject: body?.subject,
                start: graphDateTime("2026-08-21T18:00:00.0000000"),
                end: graphDateTime("2026-08-21T19:00:00.0000000"),
                attendees: [],
            });
        }
        if (method === "DELETE" && url.pathname.endsWith("/events/created-event")) {
            return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected Outlook Calendar request: ${method} ${url}`);
    };
    const calendar = new MicrosoftCalendarProvider({
        oauth,
        transport,
        timeZone: "America/Sao_Paulo",
    });
    const start = providerDateTime("2026-08-21T15:00:00-03:00", "America/Sao_Paulo");
    const end = providerDateTime("2026-08-21T16:00:00-03:00", "America/Sao_Paulo");

    await assert.rejects(
        calendar.createEvent({ summary: "Entrevista", start, end }),
        ProviderConflictError,
    );
    assert.equal(requests.some(request => request.init?.method === "POST"), false);
    const conflictRequest = requests[0]!;
    assert.equal(conflictRequest.url.pathname, "/v1.0/me/calendar/calendarView");
    assert.equal(conflictRequest.url.searchParams.get("startDateTime"), start.iso);
    assert.equal(new Headers(conflictRequest.init?.headers).get("prefer"), 'outlook.timezone="UTC"');

    returnConflict = false;
    const created = await calendar.createEvent({
        summary: "Entrevista",
        description: "Conversa técnica",
        start,
        end,
        attendees: ["pessoa@example.com"],
    });
    assert.equal(created.id, "created-event");
    assert.equal(created.summary.trust, "untrusted");
    assert.equal(created.start.iso, start.iso);
    const post = requests.find(request => request.init?.method === "POST")?.body as {
        subject: string;
        start: { dateTime: string; timeZone: string };
        attendees: Array<{ emailAddress: { address: string } }>;
    };
    assert.equal(post.subject, "Entrevista");
    assert.equal(post.start.timeZone, "UTC");
    assert.equal(post.start.dateTime, "2026-08-21T18:00:00.000");
    assert.equal(post.attendees[0]?.emailAddress.address, "pessoa@example.com");

    const updated = await calendar.updateEvent("created-event", { summary: "Entrevista final" });
    assert.equal(updated.summary.value, "Entrevista final");

    const allDayStart = providerDateTime(
        "2026-08-22T03:00:00.000Z",
        "America/Sao_Paulo",
        true,
    );
    const allDayEnd = providerDateTime(
        "2026-08-23T03:00:00.000Z",
        "America/Sao_Paulo",
        true,
    );
    const allDay = await calendar.createEvent({
        summary: "Dia inteiro",
        start: allDayStart,
        end: allDayEnd,
        checkConflicts: false,
    });
    const allDayPost = requests.filter(request => request.init?.method === "POST").at(-1)?.body as {
        start: { dateTime: string; timeZone: string };
        end: { dateTime: string; timeZone: string };
        isAllDay: boolean;
    };
    assert.deepEqual(allDayPost.start, {
        dateTime: "2026-08-22T00:00:00.000",
        timeZone: "America/Sao_Paulo",
    });
    assert.equal(allDayPost.end.dateTime, "2026-08-23T00:00:00.000");
    assert.equal(allDayPost.isAllDay, true);
    assert.equal(allDay.start.iso, allDayStart.iso);

    await assert.rejects(
        calendar.cancelEvent("created-event", confirmed("calendar.other")),
        ProviderValidationError,
    );
    await calendar.cancelEvent("created-event", confirmed("calendar.cancel"));
    assert.equal(requests.at(-1)?.init?.method, "DELETE");
});

test("Outlook Calendar persiste origem e evita evento duplicado após retry", async () => {
    const requests: Array<{ url: URL; init?: RequestInit; body?: Record<string, unknown> }> = [];
    let stored: Record<string, unknown> | undefined;
    let posts = 0;
    const transport: FetchTransport = async (input, init) => {
        const url = new URL(input);
        const method = init?.method ?? "GET";
        const body = init?.body
            ? JSON.parse(String(init.body)) as Record<string, unknown>
            : undefined;
        requests.push({ url, init, body });
        if (method === "GET" && url.pathname.endsWith("/calendarView")) {
            return jsonResponse({ value: stored ? [stored] : [] });
        }
        if (method === "POST" && url.pathname.endsWith("/calendar/events")) {
            posts += 1;
            stored = {
                ...body,
                id: "email-event-1",
                showAs: "busy",
                isCancelled: false,
            };
            // Graph does not necessarily echo extended properties on create.
            const { singleValueExtendedProperties: _metadata, ...response } = stored;
            return jsonResponse(response, 201);
        }
        throw new Error(`Unexpected Outlook Calendar request: ${method} ${url}`);
    };
    const calendar = new MicrosoftCalendarProvider({ oauth, transport, timeZone: "UTC" });
    const start = providerDateTime("2026-09-21T15:00:00.000Z", "UTC");
    const end = providerDateTime("2026-09-21T16:00:00.000Z", "UTC");
    const source = {
        trust: "untrusted" as const,
        provider: "microsoft.outlook.mail",
        type: "email",
        resourceId: "outlook-mail-1",
        threadId: "conversation-1",
    };

    const first = await calendar.createEvent({ summary: "Entrevista", start, end, source });
    const second = await calendar.createEvent({ summary: "Entrevista", start, end, source });

    assert.equal(posts, 1);
    assert.equal(first.id, "email-event-1");
    assert.equal(first.source?.resourceId, "outlook-mail-1");
    assert.equal(second.source?.resourceId, "outlook-mail-1");
    const post = requests.find(request => request.init?.method === "POST")?.body as {
        transactionId?: string;
        singleValueExtendedProperties?: Array<{ id: string; value: string }>;
    };
    assert.match(post.transactionId ?? "", /^[0-9a-f-]{36}$/);
    assert.equal(post.singleValueExtendedProperties?.length, 1);
    assert.equal(JSON.stringify(post).includes("outlook-mail-1"), false);
    const lookup = requests.find(request => request.url.pathname.endsWith("/calendarView"));
    assert.match(lookup?.url.searchParams.get("$expand") ?? "", /UltronSource/);
});

test("providers Microsoft rejeitam paginação fora do Graph antes da rede", async () => {
    let requests = 0;
    const transport: FetchTransport = async () => {
        requests += 1;
        return jsonResponse({ value: [] });
    };
    const tasks = new MicrosoftTodoProvider({
        oauth,
        transport,
        defaultTaskListId: "tasks-list",
    });
    const calendar = new MicrosoftCalendarProvider({ oauth, transport });
    const mail = new MicrosoftMailProvider({ oauth, transport });
    const start = providerDateTime("2026-08-21T03:00:00Z", "America/Sao_Paulo");
    const end = providerDateTime("2026-08-22T03:00:00Z", "America/Sao_Paulo");

    await assert.rejects(
        tasks.listTasks({ pageToken: "https://attacker.example/steal" }),
        ProviderValidationError,
    );
    await assert.rejects(
        calendar.listEvents({
            timeMin: start,
            timeMax: end,
            pageToken: "https://attacker.example/steal",
        }),
        ProviderValidationError,
    );
    await assert.rejects(
        mail.listMessages({ pageToken: "https://attacker.example/steal" }),
        ProviderValidationError,
    );
    assert.equal(requests, 0);
});

function todoTask(id: string, title: string, status: string, due: string) {
    return {
        id,
        title,
        status,
        body: { content: `${title} notas`, contentType: "text" },
        dueDateTime: graphDateTime(due),
        lastModifiedDateTime: "2026-08-20T12:00:00Z",
        linkedResources: [],
    };
}

function calendarEvent(id: string, subject: string) {
    return {
        id,
        subject,
        showAs: "busy",
        start: graphDateTime("2026-08-21T18:30:00.0000000"),
        end: graphDateTime("2026-08-21T19:30:00.0000000"),
        attendees: [],
    };
}

function outlookMessage(id: string, isRead: boolean, full = false) {
    return {
        id,
        conversationId: "conversation-1",
        subject: "Processo seletivo",
        from: { emailAddress: { name: "Empresa", address: "sender@example.com" } },
        toRecipients: [{ emailAddress: { address: "user@example.com" } }],
        ccRecipients: [],
        receivedDateTime: "2026-08-20T12:00:00Z",
        isRead,
        categories: ["Focused"],
        bodyPreview: "Trecho do email",
        ...(full ? {
            body: { contentType: "text", content: "Conteúdo do email" },
            internetMessageHeaders: [{ name: "Message-ID", value: `<${id}@example.com>` }],
        } : {}),
    };
}

function graphDateTime(dateTime: string) {
    return { dateTime, timeZone: "UTC" };
}

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
    });
}
