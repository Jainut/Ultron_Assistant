import { Ollama } from "ollama";

import { runtimeConfig } from "../config/runtime.ts";
import { AssistantService } from "./assistant.service.ts";

export * from "./assistant.service.ts";

/** Retained for legacy callers and characterization tests. The core uses Codex. */
export class OllamaService extends AssistantService {
    constructor() {
        super({
            name: runtimeConfig.ollamaModel,
            chat: (request, signal) => new Ollama({
                fetch: (resource, init) => fetch(resource, { ...init, signal }),
            }).chat({ ...request, stream: false }),
            async *stream(request, signal) {
                const stream = await new Ollama({
                    fetch: (resource, init) => fetch(resource, { ...init, signal }),
                }).chat({ ...request, stream: true });
                try {
                    for await (const part of stream) yield part.message.content;
                } finally {
                    stream.abort();
                }
            },
        });
    }
}
