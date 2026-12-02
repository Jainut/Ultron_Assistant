import type { ToolDefinition } from "../../src/tools/tool.ts";
import { textFiles, type TextLocation } from "../../src/filesystem/text-files.ts";

type TextInput = TextLocation & { content: string; path: string; revision: string };
const location = { directory: { type: "string" }, name: { type: "string" } };
const base = {
    category: "filesystem",
    executionMode: "sync",
    serializeKey: () => "filesystem",
    responsePolicy: { deterministic: true },
} as const;

export const textFileTools = [
    {
        ...base, name: "create_text_file",
        description: "Cria um novo arquivo. name é nome com extensão, directory é a pasta (por exemplo documentos); content é o texto completo, sem cercas Markdown para código.",
        inputSchema: {
            type: "object", additionalProperties: false,
            properties: { ...location, content: { type: "string" } },
            required: ["name", "content"],
        },
        capabilities: ["filesystem.write"],
        confirmationLevel: "none",
        execute: (input, context) => textFiles.save(input, input.content, context.signal),
    },
    {
        ...base, name: "inspect_text_file",
        description: "Lê somente o arquivo de texto indicado pelo usuário como alvo de edição. Use nome exato com extensão; não adivinhe qual arquivo existente editar.",
        inputSchema: { type: "object", properties: location, required: ["name"], additionalProperties: false },
        capabilities: ["filesystem.read"],
        confirmationLevel: "none",
        execute: async (input, context) => ({
            success: true, status: "confirmed", message: "Arquivo localizado.",
            data: await textFiles.inspect(input, context.signal),
        }),
    },
    {
        ...base, name: "edit_text_file",
        description: "Propõe atualizar o arquivo lido com o texto inteiro, mantendo as alterações solicitadas. Exige a confirmação do usuário.",
        inputSchema: {
            type: "object", additionalProperties: false,
            properties: { ...location, content: { type: "string" }, revision: { type: "string" }, path: { type: "string" } },
            required: ["name", "content", "path", "revision"],
        },
        capabilities: ["filesystem.write"],
        confirmationLevel: "dangerous",
        execute: (input, context) => textFiles.save(input, input.content, context.signal, input),
    },
] satisfies ToolDefinition<TextInput>[];

export const textFileToolNames = new Set(textFileTools.map(tool => tool.name));
