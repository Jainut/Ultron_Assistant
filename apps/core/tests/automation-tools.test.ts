import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { AutomationEngine } from "../src/automation-engine/automation-engine.ts";
import { registerAutomationTools } from "../src/tools/automation/index.ts";
import { ToolRegistry } from "../src/tools/tool-registry.ts";
import { NotificationCenter } from "../src/notifications/notification-center.ts";
import { cancelLocalReminderTool, createLocalReminderTool, parseLocalReminder, registerLocalReminderDelivery } from "../src/personal-automation/local-reminder.ts";

test("tools de automação criam, listam, agendam e excluem estado persistente", async () => {
    const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "ultron-automation-tools-"));
    try {
        const engine = new AutomationEngine({ storageDirectory: temporaryRoot });
        const registry = new ToolRegistry();
        registerAutomationTools(registry, engine);

        const created = await registry.execute<{ id: string }>("automation.create", {
            name: "Teste persistente",
            trigger: { type: "system.startup", config: {} },
            actions: [{ type: "get_current_time", input: {} }],
            timezone: "America/Sao_Paulo",
        });
        assert.equal(created.status, "confirmed");
        assert.ok(created.data?.id);

        const listed = await registry.execute<{ automations: unknown[] }>("automation.list", {});
        assert.equal(listed.data?.automations.length, 1);

        const run = await registry.execute("automation.run", {
            automationId: created.data!.id,
        });
        assert.equal(run.status, "accepted");

        const blocked = await registry.execute("automation.delete", {
            automationId: created.data!.id,
        }, { conversationId: "automation-test" });
        assert.equal(blocked.status, "unknown");
        assert.ok(registry.pendingConfirmation("automation-test"));

        const removed = await registry.approvePendingConfirmation("automation-test");
        assert.equal(removed?.result.status, "confirmed");
        assert.equal((await engine.listAutomations()).length, 0);
        assert.equal((await engine.jobs.list()).length, 0);
    } finally {
        await rm(temporaryRoot, { recursive: true, force: true });
    }
});

test("timer de voz agenda, entrega após reinicialização e pode ser cancelado", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const input = parseLocalReminder("Ultron, daqui a quinze minutos, me lembra de tirar o pão.");
    assert.deepEqual(input, { delayMinutes: 15, message: "tirar o pão" });
    assert.deepEqual(parseLocalReminder("timer de dois minutos"), { delayMinutes: 2 });
    assert.equal(parseLocalReminder("me lembra de responder esse e-mail amanhã"), undefined);
    const root = await mkdtemp(path.join(os.tmpdir(), "ultron-local-reminder-"));
    const notifications = new NotificationCenter({ filePath: path.join(root, "inbox.json") });
    const engine = new AutomationEngine({ storageDirectory: root });
    const registry = new ToolRegistry();
    registry.register(createLocalReminderTool(engine));
    registerLocalReminderDelivery(engine, notifications);
    try {
        const result = await registry.execute<{ at: string }>("automation.createLocalReminder", input);
        assert.equal(result.status, "confirmed");
        const restarted = new AutomationEngine({ storageDirectory: root });
        registerLocalReminderDelivery(restarted, notifications);
        t.mock.timers.setTime(Date.parse(result.data!.at));
        await restarted.scheduler.tick();
        t.mock.timers.setTime(Date.now() + 1_000);
        await restarted.scheduler.tick();
        assert.deepEqual((await notifications.list()).map(record => record.message), ["tirar o pão"]);
        const restartedRegistry = new ToolRegistry();
        restartedRegistry.register(createLocalReminderTool(restarted));
        restartedRegistry.register(cancelLocalReminderTool(restarted));
        const pending = await restartedRegistry.execute<{ at: string }>("automation.createLocalReminder", { delayMinutes: 30 });
        assert.equal(pending.status, "confirmed", pending.message);
        const cancelled = await restartedRegistry.execute("automation.cancelLocalReminder", {});
        assert.equal(cancelled.status, "confirmed", cancelled.message);
        t.mock.timers.setTime(Date.parse(pending.data!.at));
        await restarted.scheduler.tick();
        assert.equal((await notifications.list()).length, 1);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});
