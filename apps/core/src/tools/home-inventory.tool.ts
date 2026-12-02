import { readDeviceInventory, type DiscoveredDevice } from "../automation/device-discovery.ts";
import type { ToolDefinition } from "./tool.ts";

export function homeInventoryTool(
    read: () => Promise<DiscoveredDevice[]> = readDeviceInventory,
): ToolDefinition<Record<string, never>, { total: number; verified: number }> {
    return {
        name: "list_home_devices",
        description: "Mostra quantos aparelhos a descoberta residencial encontrou e quais tiveram controle verificado historicamente.",
        category: "smart-home",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        capabilities: ["device.read"],
        confirmationLevel: "none",
        executionMode: "async",
        successStatus: "confirmed",
        responsePolicy: { deterministic: true },
        async execute(_input, context) {
            context.signal?.throwIfAborted();
            const devices = (await read()).filter(device => device.kind !== "unknown" && !device.addressConflict);
            context.signal?.throwIfAborted();
            const verified = devices.filter(device => device.controllable).length;
            const total = devices.length;
            if (!total) return {
                success: true, status: "confirmed", data: { total, verified },
                message: "Meu inventário ainda não tem aparelhos identificados. Deixe os aparelhos ligados na mesma rede do computador.",
            };
            const kinds = [
                ["television", "TV"], ["light", "luz"], ["switch", "tomada ou interruptor"],
                ["media_player", "player de mídia"],
            ] as const;
            const counts = kinds.map(([kind, label]) => {
                const count = devices.filter(device => device.kind === kind).length;
                return count > 0 ? `${label}: ${count}` : "";
            }).filter(Boolean);
            return {
                success: true, status: "confirmed", data: { total, verified },
                message: `Meu inventário residencial tem ${total} aparelho(s) identificado(s). ${counts.join(", ")}. ${verified} já responderam a comandos de controle.`,
            };
        },
    };
}
