import type { FetchTransport } from "../../security/oauth2-desktop.ts";
import type { AccessTokenSource } from "../oauth-api-client.ts";
import type {
    ComposeMailInput,
    ListMailOptions,
    MailAddress,
    MailBodyPart,
    MailDraft,
    MailMessage,
    MailMessageSummary,
    MailProvider,
    MailSendResult,
    MailThread,
    SearchMailOptions,
} from "../mail-provider.ts";
import {
    ProviderValidationError,
    requireUserConfirmation,
    type ProviderHealth,
    type ProviderRequestContext,
    type UserConfirmation,
} from "../provider.ts";
import {
    providerDateTime,
    untrustedText,
    type Page,
    type UntrustedExternalText,
} from "../types.ts";
import {
    isMicrosoftNextLink,
    MicrosoftGraphClient,
} from "./microsoft-graph-client.ts";

const PROVIDER_ID = "microsoft.outlook-mail";
const SUMMARY_FIELDS = [
    "id", "conversationId", "subject", "from", "receivedDateTime",
    "isRead", "categories", "bodyPreview",
].join(",");
const MESSAGE_FIELDS = [
    SUMMARY_FIELDS, "toRecipients", "ccRecipients", "body", "internetMessageHeaders",
].join(",");

interface GraphCollection<T> {
    readonly value?: T[];
    readonly "@odata.nextLink"?: string;
}

interface MicrosoftEmailAddressResource {
    readonly name?: string;
    readonly address?: string;
}

interface MicrosoftRecipientResource {
    readonly emailAddress?: MicrosoftEmailAddressResource;
}

interface MicrosoftMessageResource {
    readonly id?: string;
    readonly conversationId?: string;
    readonly subject?: string;
    readonly from?: MicrosoftRecipientResource;
    readonly toRecipients?: MicrosoftRecipientResource[];
    readonly ccRecipients?: MicrosoftRecipientResource[];
    readonly receivedDateTime?: string;
    readonly isRead?: boolean;
    readonly categories?: string[];
    readonly bodyPreview?: string;
    readonly body?: {
        readonly contentType?: string;
        readonly content?: string;
    };
    readonly internetMessageHeaders?: Array<{
        readonly name?: string;
        readonly value?: string;
    }>;
}

export interface MicrosoftMailProviderOptions {
    readonly oauth: AccessTokenSource;
    readonly transport?: FetchTransport;
    readonly timeZone?: string;
}

/** Outlook Mail adapter over Microsoft Graph; no SDK or background login. */
export class MicrosoftMailProvider implements MailProvider {
    readonly id = PROVIDER_ID;
    readonly kind = "mail" as const;
    readonly displayName = "Outlook Mail";

    private readonly api: MicrosoftGraphClient;
    private readonly timeZone: string;

    constructor(options: MicrosoftMailProviderOptions) {
        this.api = new MicrosoftGraphClient(
            this.id,
            options.oauth,
            options.transport,
        );
        this.timeZone = options.timeZone?.trim()
            || Intl.DateTimeFormat().resolvedOptions().timeZone
            || "UTC";
    }

    async healthCheck(context?: ProviderRequestContext): Promise<ProviderHealth> {
        await this.api.request("me/messages", {
            query: { "$top": 1, "$select": "id" },
            signal: context?.signal,
        });
        return { providerId: this.id, status: "ready", checkedAt: new Date() };
    }

    async listMessages(options: ListMailOptions = {}): Promise<Page<MailMessageSummary>> {
        return await this.fetchSummaries(options, false);
    }

    async searchMessages(options: SearchMailOptions): Promise<Page<MailMessageSummary>> {
        return await this.fetchSummaries(options, true);
    }

    async getMessage(
        messageId: string,
        context?: ProviderRequestContext,
    ): Promise<MailMessage> {
        validateResourceId(messageId, "email");
        const resource = await this.api.request<MicrosoftMessageResource>(
            `me/messages/${encodeURIComponent(messageId)}`,
            {
                query: { "$select": MESSAGE_FIELDS },
                headers: textBodyHeaders(),
                signal: context?.signal,
            },
        );
        return parseMessage(resource, this.timeZone);
    }

    async getThread(
        threadId: string,
        context?: ProviderRequestContext,
    ): Promise<MailThread> {
        validateResourceId(threadId, "conversa");
        const resource = await this.api.request<GraphCollection<MicrosoftMessageResource>>(
            "me/messages",
            {
                query: {
                    "$filter": `conversationId eq '${escapeODataLiteral(threadId)}'`,
                    "$orderby": "receivedDateTime asc",
                    "$top": 100,
                    "$select": MESSAGE_FIELDS,
                },
                headers: textBodyHeaders(),
                signal: context?.signal,
            },
        );
        const messages = (resource.value ?? [])
            .filter(hasMessageId)
            .map(message => parseMessage(message, this.timeZone));
        return {
            id: threadId,
            messages,
            snippet: untrustedText(
                messages.at(-1)?.snippet.value ?? "",
                this.id,
                threadId,
                "snippet",
            ),
        };
    }

    async markAsRead(
        messageId: string,
        context?: ProviderRequestContext,
    ): Promise<void> {
        validateResourceId(messageId, "email");
        await this.api.request(
            `me/messages/${encodeURIComponent(messageId)}`,
            {
                method: "PATCH",
                body: { isRead: true },
                signal: context?.signal,
            },
        );
    }

    async createDraft(
        input: ComposeMailInput,
        context?: ProviderRequestContext,
    ): Promise<MailDraft> {
        const resource = await this.createDraftResource(input, context?.signal);
        return {
            id: resource.id!,
            messageId: resource.id,
            threadId: resource.conversationId,
        };
    }

    async sendMessage(
        input: ComposeMailInput,
        confirmation: UserConfirmation,
        context?: ProviderRequestContext,
    ): Promise<MailSendResult> {
        requireUserConfirmation(this.id, confirmation, "mail.send");
        const draft = await this.createDraftResource(input, context?.signal);
        await this.api.request(
            `me/messages/${encodeURIComponent(draft.id!)}/send`,
            { method: "POST", signal: context?.signal },
        );
        return {
            id: draft.id!,
            threadId: draft.conversationId,
            accepted: true,
        };
    }

    private async fetchSummaries(
        options: SearchMailOptions,
        searchMode: boolean,
    ): Promise<Page<MailMessageSummary>> {
        const limit = clamp(options.maxResults ?? 20, 1, 100);
        const search = searchMode ? buildMicrosoftSearch(options) : undefined;
        const path = pagePath(
            options.pageToken,
            searchMode ? "me/messages" : "me/mailFolders/inbox/messages",
        );
        const filters = search ? [] : buildMicrosoftFilters(options);
        const resource = await this.api.request<GraphCollection<MicrosoftMessageResource>>(
            path,
            {
                query: options.pageToken ? undefined : {
                    "$top": limit,
                    "$select": SUMMARY_FIELDS,
                    ...(search ? { "$search": search } : {}),
                    ...(filters.length ? { "$filter": filters.join(" and ") } : {}),
                    ...(!search ? { "$orderby": "receivedDateTime desc" } : {}),
                },
                headers: textBodyHeaders(),
                signal: options.signal,
            },
        );
        const items = (resource.value ?? [])
            .filter(hasMessageId)
            .map(message => parseSummary(message, this.timeZone))
            // $search cannot be combined reliably with every OData filter, so
            // enforce the remaining structured filters locally as well.
            .filter(message => !options.unreadOnly || message.unread)
            .filter(message => !options.newerThan
                || message.receivedAt.date >= options.newerThan.date)
            .slice(0, limit);
        const nextLink = resource["@odata.nextLink"];
        return {
            items,
            ...(isMicrosoftNextLink(nextLink) ? { nextPageToken: nextLink } : {}),
        };
    }

    private async createDraftResource(
        input: ComposeMailInput,
        signal?: AbortSignal,
    ): Promise<MicrosoftMessageResource> {
        validateComposeInput(input);
        let resource: MicrosoftMessageResource;

        if (input.inReplyToMessageId) {
            validateResourceId(input.inReplyToMessageId, "email de origem");
            resource = await this.api.request<MicrosoftMessageResource>(
                `me/messages/${encodeURIComponent(input.inReplyToMessageId)}/createReply`,
                { method: "POST", signal },
            );
            if (!resource.id) throw missingDraftId();
            resource = await this.api.request<MicrosoftMessageResource>(
                `me/messages/${encodeURIComponent(resource.id)}`,
                {
                    method: "PATCH",
                    body: serializeDraft(input),
                    signal,
                },
            );
        } else {
            if (input.threadId) {
                throw new ProviderValidationError(
                    this.id,
                    "Para responder uma conversa no Outlook, informe o ID do email de origem.",
                );
            }
            resource = await this.api.request<MicrosoftMessageResource>(
                "me/messages",
                { method: "POST", body: serializeDraft(input), signal },
            );
        }

        if (!resource.id) throw missingDraftId();
        return resource;
    }
}

function parseMessage(resource: MicrosoftMessageResource, timeZone: string): MailMessage {
    const summary = parseSummary(resource, timeZone);
    const headers: Record<string, UntrustedExternalText> = {};
    for (const header of resource.internetMessageHeaders ?? []) {
        const name = header.name?.trim().toLocaleLowerCase("en-US");
        if (!name || typeof header.value !== "string") continue;
        headers[name] = untrustedText(
            header.value,
            PROVIDER_ID,
            summary.id,
            `header.${name}`,
        );
    }
    return {
        ...summary,
        to: parseRecipients(resource.toRecipients, summary.id, "to"),
        cc: parseRecipients(resource.ccRecipients, summary.id, "cc"),
        headers,
        body: parseBody(resource, summary.id),
    };
}

function parseSummary(
    resource: MicrosoftMessageResource,
    timeZone: string,
): MailMessageSummary {
    const id = resource.id ?? "unknown";
    const received = new Date(resource.receivedDateTime ?? 0);
    return {
        id,
        threadId: resource.conversationId ?? id,
        subject: untrustedText(resource.subject, PROVIDER_ID, id, "subject"),
        from: resource.from
            ? parseRecipients([resource.from], id, "from")
            : [],
        receivedAt: providerDateTime(
            Number.isFinite(received.getTime()) ? received : new Date(0),
            timeZone,
        ),
        unread: resource.isRead === false,
        labels: [...(resource.categories ?? [])],
        snippet: untrustedText(resource.bodyPreview, PROVIDER_ID, id, "snippet"),
    };
}

function parseRecipients(
    recipients: readonly MicrosoftRecipientResource[] | undefined,
    resourceId: string,
    field: string,
): MailAddress[] {
    return (recipients ?? []).flatMap((recipient, index) => {
        const address = recipient.emailAddress?.address?.trim();
        if (!address) return [];
        const name = recipient.emailAddress?.name?.trim();
        return [{
            ...(name ? {
                name: untrustedText(name, PROVIDER_ID, resourceId, `${field}.${index}.name`),
            } : {}),
            address: untrustedText(
                address,
                PROVIDER_ID,
                resourceId,
                `${field}.${index}.address`,
            ),
        }];
    });
}

function parseBody(resource: MicrosoftMessageResource, resourceId: string): MailBodyPart[] {
    const content = resource.body?.content;
    if (typeof content !== "string" || content.length === 0) return [];
    const mimeType = resource.body?.contentType?.toLocaleLowerCase("en-US") === "html"
        ? "text/html"
        : "text/plain";
    return [{
        mimeType,
        content: untrustedText(content, PROVIDER_ID, resourceId, `body.${mimeType}`),
    }];
}

function serializeDraft(input: ComposeMailInput) {
    return {
        subject: input.subject,
        body: { contentType: "Text", content: input.text },
        toRecipients: serializeRecipients(input.to),
        ...(input.cc?.length ? { ccRecipients: serializeRecipients(input.cc) } : {}),
        ...(input.bcc?.length ? { bccRecipients: serializeRecipients(input.bcc) } : {}),
    };
}

function serializeRecipients(addresses: readonly string[]) {
    return addresses.map(address => ({ emailAddress: { address: address.trim() } }));
}

function buildMicrosoftSearch(options: SearchMailOptions): string | undefined {
    const fragments: string[] = [];
    const query = cleanSearchValue(options.query);
    const from = cleanSearchValue(options.from);
    const subject = cleanSearchValue(options.subject);
    if (query) fragments.push(escapeKqlValue(query));
    if (from) fragments.push(`from:${escapeKqlValue(from)}`);
    if (subject) fragments.push(`subject:${escapeKqlValue(subject)}`);
    return fragments.length ? `"${fragments.join(" AND ")}"` : undefined;
}

function buildMicrosoftFilters(options: SearchMailOptions): string[] {
    const filters: string[] = [];
    if (options.unreadOnly) filters.push("isRead eq false");
    if (options.newerThan) {
        filters.push(`receivedDateTime ge ${options.newerThan.iso}`);
    }
    return filters;
}

function cleanSearchValue(value: string | undefined): string | undefined {
    const cleaned = value?.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
    if (!cleaned) return undefined;
    if (cleaned.length > 500) {
        throw new ProviderValidationError(PROVIDER_ID, "Busca de email muito longa.");
    }
    return cleaned;
}

function escapeKqlValue(value: string): string {
    return value.replace(/["\\]/g, character => `\\${character}`);
}

function escapeODataLiteral(value: string): string {
    return value.replace(/'/g, "''");
}

function validateComposeInput(input: ComposeMailInput): void {
    if (input.to.length === 0) {
        throw new ProviderValidationError(PROVIDER_ID, "Ao menos um destinatário é obrigatório.");
    }
    for (const address of [...input.to, ...(input.cc ?? []), ...(input.bcc ?? [])]) {
        if (!address.trim() || /[\r\n]/.test(address)) {
            throw new ProviderValidationError(PROVIDER_ID, "Endereço de email inválido.");
        }
    }
    for (const header of [input.subject, input.inReplyToMessageId, input.threadId]) {
        if (header && /[\r\n]/.test(header)) {
            throw new ProviderValidationError(PROVIDER_ID, "Cabeçalho de email inválido.");
        }
    }
}

function validateResourceId(value: string, resource: string): void {
    if (!value.trim() || value.length > 8_192 || /[\u0000-\u001f\u007f]/.test(value)) {
        throw new ProviderValidationError(PROVIDER_ID, `ID de ${resource} inválido.`);
    }
}

function pagePath(token: string | undefined, fallback: string): string {
    if (!token) return fallback;
    if (!isMicrosoftNextLink(token)) {
        throw new ProviderValidationError(PROVIDER_ID, "Token de paginação inválido.");
    }
    return token;
}

function textBodyHeaders(): Record<string, string> {
    return { Prefer: 'outlook.body-content-type="text"' };
}

function hasMessageId(
    resource: MicrosoftMessageResource,
): resource is MicrosoftMessageResource & { readonly id: string } {
    return typeof resource.id === "string" && resource.id.length > 0;
}

function missingDraftId(): ProviderValidationError {
    return new ProviderValidationError(PROVIDER_ID, "O Outlook não retornou o ID do rascunho.");
}

function clamp(value: number, minimum: number, maximum: number): number {
    if (!Number.isFinite(value)) return minimum;
    return Math.max(minimum, Math.min(maximum, Math.trunc(value)));
}
