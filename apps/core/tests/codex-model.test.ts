import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";

import { CodexAppServer } from "../src/ai/codex-app-server.ts";
import { CodexModel } from "../src/ai/codex-model.ts";
import { AssistantService } from "../src/ai/assistant.service.ts";

const fixture = String.raw`
    import { createInterface } from "node:readline";
    const rpc = msg => process.stdout.write(JSON.stringify(msg) + "\n");
    let sequence = 0;
    const turns = new Map();
    createInterface({ input: process.stdin }).on("line", line => {
        const request = JSON.parse(line);
        const p = request.params ?? {};
        const ok = result => rpc({ id: request.id, result });
        const event = (method, fields) => rpc({ method, params: fields });
        if (!request.method) return;
        switch (request.method) {
            case "initialize": ok({}); break;
            case "initialized": break;
            case "account/read": ok({ account: { type: "chatgpt" } }); break;
            case "thread/start": {
                if (p.sandbox !== "read-only" || p.approvalPolicy !== "never" || p.environments.length || !p.ephemeral) process.exit(2);
                ok({ thread: { id: "thread-" + ++sequence, ephemeral: true } });
                break;
            }
            case "turn/start": {
                const threadId = p.threadId;
                const id = "turn-" + sequence;
                turns.set(threadId, id);
                if (p.environments.length) process.exit(2);
                ok({ turn: { id } });
                const contents = JSON.parse(p.input[0].text);
                const input = contents.messages.at(-1).content;
                if (input === "espera") break;
                const item = { type: "agentMessage", id: "answer", phase: "finalAnswer" };
                const out = p.outputSchema ? JSON.stringify({
                    answer: "",
                    calls: [{ name: input === "inventar" ? "automation.create" : "get_current_time", argumentsJson: "{}" }],
                }) : "Ultron pronto.";
                event("item/started", { threadId, turnId: id, item: { ...item, text: "" } });
                event("item/agentMessage/delta", { threadId: "foreign", turnId: id, itemId: item.id, delta: "ruído" });
                event("item/agentMessage/delta", { threadId, turnId: id, itemId: item.id, delta: out });
                event("item/completed", { threadId, turnId: id, item: { ...item, text: out } });
                event("turn/completed", { threadId, turn: { id, status: "completed" } });
                break;
            }
            case "turn/interrupt":
                if (turns.get(p.threadId) !== p.turnId) process.exit(2);
                ok({}); break;
            case "thread/unsubscribe": ok({}); break;
            default: process.exit(2);
        }
    });
`;

test("Codex reutiliza o app-server, isola eventos e aceita apenas ações do catálogo", async () => {
    let starts = 0;
    const server = new CodexAppServer("codex", (_file, args, options) => {
        starts++;
        assert.ok(args.includes("shell_tool"));
        assert.ok(!Object.keys(options.env).some(key => key.toLowerCase().startsWith("ultron_")));
        return spawn(process.execPath, ["--input-type=module", "-e", fixture], options);
    });
    const model = new CodexModel(server);
    const request = (text: string) => ({
        model: model.name, messages: [{ role: "user", content: text }],
    });
    const signal = AbortSignal.timeout(5_000);
    try {
        assert.equal(await model.healthCheck(signal), true);
        let text = "";
        for await (const part of model.stream(request("oi"), signal)) text += part;
        assert.equal(text, "Ultron pronto.");

        const planRequest = (text: string) => ({ ...request(text), tools: [
            { type: "function", function: { name: "get_current_time" } },
            { type: "function", function: { name: "automation.create" } },
        ] });
        const result = await model.chat(planRequest("hora"), signal);
        assert.deepEqual(result.message.tool_calls, [{ function: { name: "get_current_time", arguments: {} } }]);
        await assert.rejects(model.chat(planRequest("inventar"), signal), /fora do catálogo/);
        await assert.rejects(async () => {
            for await (const _ of model.stream(request("espera"), AbortSignal.timeout(600))) {
                assert.fail("Um turno interrompido não deve produzir texto.");
            }
        }, { name: "AbortError" });
        assert.equal(await model.healthCheck(signal), true);
        assert.equal(starts, 1);
    } finally {
        model.stop();
    }
});

test("interpretação entrega texto imediatamente e não oferece tools ao resumir dados", async () => {
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const assistant = new AssistantService({
        name: "Codex",
        async chat() { assert.fail("Interpretação de voz precisa usar streaming."); },
        async *stream(request) {
            assert.equal(request.tools, undefined);
            assert.match(JSON.stringify(request.messages), /untrusted-data-only/);
            yield "Tenho dois compromissos.";
            await pending;
            yield " O primeiro é às nove.";
        },
    });
    const stream = assistant.streamToolResults("Leia minha agenda.", [{
        name: "calendar.list", input: {}, result: { status: "confirmed", success: true, message: "Dois eventos." },
    }]);
    try {
        assert.equal((await stream.next()).value, "Tenho dois compromissos.");
        finish();
        assert.equal((await stream.next()).value, " O primeiro é às nove.");
        assert.equal((await stream.next()).done, true);
    } finally {
        finish();
        await stream.return(undefined);
    }
});

test("Codex localiza a instalação Desktop quando o executável não está no PATH", async () => {
    const launched: string[] = [];
    const desktop = "codex-desktop-fixture.exe";
    const server = new CodexAppServer(undefined, (file, _args, options) => {
        launched.push(file);
        return file === desktop
            ? spawn(process.execPath, ["--input-type=module", "-e", fixture], options)
            : spawn(`${process.execPath}.missing`, [], options);
    }, async () => desktop);

    try {
        assert.equal(await server.healthCheck(AbortSignal.timeout(5_000)), true);
        assert.deepEqual(launched, [process.platform === "win32" ? "codex.exe" : "codex", desktop]);
    } finally {
        server.stop();
    }
});
