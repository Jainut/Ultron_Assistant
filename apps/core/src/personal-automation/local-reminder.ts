import type { AutomationEngine } from "../automation-engine/automation-engine.ts";
import type { NotificationCenter } from "../notifications/notification-center.ts";
import type { ToolDefinition } from "../tools/tool.ts";

interface ReminderInput { delayMinutes: number; message?: string }

const numberWords: Record<string, number> = {
    um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6,
    sete: 7, oito: 8, nove: 9, dez: 10, quinze: 15, vinte: 20, trinta: 30,
    quarenta: 40, cinquenta: 50, sessenta: 60,
};
const durationPattern = `(\\d+|${Object.keys(numberWords).join("|")})\\s+(minutos?|horas?)`;
const timerPattern = new RegExp(`^(?:(?:coloca|coloque|inicia|inicie|cria|crie) (?:um )?)?(?:timer|temporizador) de ${durationPattern}$`);
const reminderPattern = new RegExp(`^daqui (?:a )?${durationPattern},?\\s+me (?:lembra|lembre|avisa|avise)(?: (?:de|para|pra))?\\s+(.+)$`);

export function parseLocalReminder(input: string): ReminderInput | undefined {
    const source = input.trim().replace(/^ultron[,.!?\s]+/i, "").replace(/[.!?]+$/, "");
    const text = source.toLowerCase().replace(/[áàãâéêíóôõúç]/g, char => (
        char.normalize("NFD").replace(/\p{Diacritic}/gu, "")
    ));
    const match = timerPattern.exec(text) ?? reminderPattern.exec(text);
    if (!match) return undefined;
    const amount = /^\d+$/.test(match[1]) ? Number(match[1]) : numberWords[match[1]];
    const delayMinutes = amount * (match[2].startsWith("hora") ? 60 : 1);
    const message = match[3] === undefined ? undefined : source.slice(match.index + match[0].length - match[3].length);
    return { delayMinutes, ...(message ? { message } : {}) };
}

export const LOCAL_REMINDER_ACTION = "personal.localReminder";

export function registerLocalReminderDelivery(engine: AutomationEngine, notifications: NotificationCenter): void {
    if (engine.actions.has(LOCAL_REMINDER_ACTION)) return;
    engine.actions.register(LOCAL_REMINDER_ACTION, async (input, context) => {
        const message = input && typeof input === "object" && !Array.isArray(input) ? input.message : undefined;
        if (typeof message !== "string" || !message.trim()) throw new Error("Lembrete sem texto.");
        const record = await notifications.publish({
            title: "Lembrete", message, source: LOCAL_REMINDER_ACTION,
            trust: "untrusted-derived", dedupeKey: `local-reminder:${context.jobId}`,
        }, { signal: context.signal });
        return { notificationId: record.id };
    });
}

export function createLocalReminderTool(
    engine: AutomationEngine,
    now: () => number = Date.now,
): ToolDefinition<ReminderInput, { at: string; automationId: string }> {
    return {
        name: "automation.createLocalReminder",
        description: "Agenda um timer ou lembrete local, usando os minutos e o texto pedidos explicitamente pelo usuário.",
        category: "automation",
        inputSchema: {
            type: "object",
            properties: { delayMinutes: { type: "integer" }, message: { type: "string", maxLength: 240 } },
            required: ["delayMinutes"], additionalProperties: false,
        },
        capabilities: ["automation.write"], confirmationLevel: "none",
        executionMode: "async", successStatus: "confirmed", responsePolicy: { deterministic: true },
        async execute(input, context) {
            context.signal?.throwIfAborted();
            if (!Number.isSafeInteger(input.delayMinutes) || input.delayMinutes < 1 || input.delayMinutes > 43_200) {
                return { success: false, status: "failed", message: "Diga um intervalo entre um minuto e 30 dias." };
            }
            const at = new Date(now() + input.delayMinutes * 60_000).toISOString();
            const automation = await engine.createAutomation({
                name: "Lembrete local",
                trigger: { type: "time.schedule", config: { schedule: { kind: "once", at } } },
                actions: [{ type: LOCAL_REMINDER_ACTION, input: { message: input.message?.trim() || "O tempo acabou." } }],
            });
            return {
                success: true, status: "confirmed", data: { at, automationId: automation.id },
                message: `Vou te avisar daqui a ${input.delayMinutes} ${input.delayMinutes === 1 ? "minuto" : "minutos"}.`,
            };
        },
    };
}

export function cancelLocalReminderTool(engine: AutomationEngine): ToolDefinition<Record<string, never>> {
    return {
        name: "automation.cancelLocalReminder",
        description: "Cancela o timer local quando há exatamente um pendente e o usuário pede para cancelá-lo.",
        category: "automation",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        capabilities: ["automation.write"], confirmationLevel: "none",
        executionMode: "async", successStatus: "confirmed", responsePolicy: { deterministic: true },
        async execute(_input, context) {
            context.signal?.throwIfAborted();
            const pending = (await engine.jobs.list()).filter(job => (
                (job.status === "scheduled" || job.status === "retrying")
                && job.actions.length === 1
                && job.actions[0].type === LOCAL_REMINDER_ACTION
            ));
            context.signal?.throwIfAborted();
            if (pending.length === 0) return { success: false, status: "failed", message: "Não encontrei um timer pendente." };
            if (pending.length > 1) return {
                success: false, status: "failed", message: "Há mais de um timer pendente. Não sei qual você quer cancelar.",
            };
            const updated = await engine.jobs.update(pending[0].id, job => (
                job.status === "scheduled" || job.status === "retrying"
                    ? { ...job, status: "cancelled", nextRun: null, updatedAt: new Date().toISOString() }
                    : job
            ));
            return updated?.status === "cancelled"
                ? { success: true, status: "confirmed", message: "Timer cancelado." }
                : { success: false, status: "failed", message: "O timer já começou a ser entregue ou deixou de estar pendente." };
        },
    };
}
