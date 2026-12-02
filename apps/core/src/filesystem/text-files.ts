import { createHash, randomUUID } from "node:crypto";
import { link, lstat, open, realpath, rename, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { ToolResult } from "../../shared/types.ts";
import { runtimeConfig } from "../config/runtime.ts";
import { isWithinRoots } from "../utils/persistent-index.ts";
import { fileSystem } from "./file-system-service.ts";

export const maxTextFileBytes = 7_000;
const extensions = new Set([".py", ".txt", ".md", ".js", ".ts", ".html", ".css", ".csv", ".json"]);
const restrictedComponent = /^(?:\.|con(?:\.|$)|prn(?:\.|$)|aux(?:\.|$)|nul(?:\.|$)|com[0-9¹²³](?:\.|$)|lpt[0-9¹²³](?:\.|$)|appdata$|node_modules$|secrets?(?:\.|$)|credentials?(?:\.|$)|tokens?(?:\.|$))/i;
const restrictedFile = /^(?:devices|tinytuya|client[_-]?secret.*|.*[_-](?:token|credentials?))\.json$/i;

export interface TextLocation { directory?: string; name: string }
export interface TextSnapshot { path: string; content: string; revision: string }

const revisionOf = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const locationError = () => new Error("Escolha uma pasta permitida e um nome simples de arquivo de texto, como exemplo.py.");
const staleFile = () => new Error("O arquivo mudou desde a leitura. Peça a edição novamente.");

const profile = process.env.USERPROFILE || homedir();
const documents = path.join(profile, "Documents");
const oneDrive = process.env.OneDrive;
const desktop = path.join(profile, "Desktop");
const downloads = path.join(profile, "Downloads");
const roots = [
    documents, desktop, downloads, runtimeConfig.projectRoot,
    ...(oneDrive ? [path.join(oneDrive, "Documents"), path.join(oneDrive, "Desktop")] : []),
    ...(process.env.ULTRON_SEARCH_ROOTS ?? "").split(";").map(value => value.trim()).filter(Boolean),
];

export class TextFiles {
    constructor(
        private readonly allowedRoots: readonly string[] = roots,
        private readonly currentDirectory = () => fileSystem.getCurrentDirectory().data?.path ?? process.cwd(),
        private readonly aliases: Record<string, readonly string[]> = {
            documentos: oneDrive ? [documents, path.join(oneDrive, "Documents")] : [documents],
            documents: oneDrive ? [documents, path.join(oneDrive, "Documents")] : [documents],
            desktop: [desktop],
            "area de trabalho": [desktop],
            downloads: [downloads],
        },
    ) {}

    async target(location: TextLocation): Promise<string> {
        const name = location.name;
        if (!name || name.length > 120 || name !== name.trim() || /[<>:"/\\|?*\x00-\x1f]/.test(name)
            || restrictedComponent.test(name) || restrictedFile.test(name) || !extensions.has(path.extname(name).toLowerCase())) {
            throw locationError();
        }
        const directory = location.directory?.trim() || "pasta atual";
        const key = directory.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
        if (directory.length > 512 || /^[/\\]{2}/.test(directory) || directory.split(/[/\\]+/).includes("..")) throw locationError();
        const candidates = Object.hasOwn(this.aliases, key) ? this.aliases[key] :
            /^(?:pasta atual|aqui|nesta pasta|\.)$/.test(key) ? [this.currentDirectory()] :
            [path.resolve(this.currentDirectory(), directory)];
        for (const candidate of candidates) {
            const base = this.allowedRoots.find(root => isWithinRoots(candidate, [root]));
            if (!base || path.relative(base, candidate).split(path.sep).some(part => restrictedComponent.test(part))) continue;
            try {
                const physicalRoot = await realpath(base);
                const physicalDirectory = await realpath(candidate);
                if (!isWithinRoots(physicalDirectory, [physicalRoot]) || !(await lstat(physicalDirectory)).isDirectory()
                    || path.relative(physicalRoot, physicalDirectory).split(path.sep).some(part => restrictedComponent.test(part))
                    || isWithinRoots(physicalDirectory, [path.join(runtimeConfig.projectRoot, "data")])) continue;
                return path.join(physicalDirectory, name);
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
            }
        }
        throw locationError();
    }

    async inspect(location: TextLocation, signal?: AbortSignal): Promise<TextSnapshot> {
        const target = await this.target(location);
        try {
            return await this.readSnapshot(target, signal);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") {
                throw new Error("Não encontrei esse arquivo na pasta indicada.");
            }
            throw error;
        }
    }

    private async readSnapshot(target: string, signal?: AbortSignal): Promise<TextSnapshot> {
        signal?.throwIfAborted();
        const initial = await lstat(target);
        if (!initial.isFile() || initial.nlink !== 1 || initial.size > maxTextFileBytes) {
            throw new Error("Só posso editar arquivos de texto pequenos, sem atalhos ou vínculos.");
        }
        const handle = await open(target, "r");
        try {
            const actual = await handle.stat();
            if (actual.dev !== initial.dev || actual.ino !== initial.ino || actual.nlink !== 1) throw staleFile();
            const buffer = Buffer.alloc(maxTextFileBytes + 1);
            let bytesRead = 0;
            while (bytesRead < buffer.length) {
                const chunk = await handle.read(buffer, bytesRead, buffer.length - bytesRead, bytesRead);
                if (!chunk.bytesRead) break;
                bytesRead += chunk.bytesRead;
            }
            if (bytesRead > maxTextFileBytes) throw new Error("O arquivo ultrapassa o limite de tamanho para edição.");
            const data = buffer.subarray(0, bytesRead);
            let content: string;
            try {
                content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
                if (content.includes("\0")) throw new Error();
            } catch {
                throw new Error("O arquivo não é texto UTF-8.");
            }
            signal?.throwIfAborted();
            return { path: target, content, revision: revisionOf(data) };
        } finally {
            await handle.close();
        }
    }

    async save(
        location: TextLocation,
        content: string,
        signal?: AbortSignal,
        edit?: { path: string; revision: string },
    ): Promise<ToolResult<{ path: string }>> {
        signal?.throwIfAborted();
        if (Buffer.byteLength(content, "utf8") > maxTextFileBytes || content.includes("\0")) {
            throw new Error("O conteúdo é grande demais ou não é texto válido.");
        }
        const target = await this.target(location);
        if (edit && target !== edit.path) throw staleFile();
        const temp = path.join(path.dirname(target), ".ultron-" + randomUUID() + ".tmp");
        signal?.throwIfAborted();
        const temporary = await open(temp, "wx", 0o600);
        try {
            try {
                signal?.throwIfAborted();
                await temporary.writeFile(content, { encoding: "utf8", signal });
            } finally {
                await temporary.close();
            }
            if (edit) {
                const current = await this.readSnapshot(target, signal);
                if (current.revision !== edit.revision) throw staleFile();
                signal?.throwIfAborted();
                await rename(temp, target);
            } else {
                signal?.throwIfAborted();
                try {
                    await link(temp, target);
                } catch (error) {
                    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
                        throw new Error("Esse arquivo já existe. Nada foi sobrescrito. Peça para editar ou use outro nome.");
                    }
                    throw error;
                }
            }
        } finally {
            await unlink(temp).catch(() => undefined);
        }
        return {
            success: true, status: "confirmed",
            message: (edit ? "Arquivo atualizado: " : "Arquivo salvo: ") + target,
            speech: (edit ? "Atualizei " : "Salvei ") + path.basename(target) + " em " + path.basename(path.dirname(target)) + ".",
            data: { path: target },
        };
    }
}

export const textFiles = new TextFiles();
