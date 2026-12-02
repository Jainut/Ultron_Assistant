import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter, on } from "node:events";
import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";

type Fields = Record<string, unknown>;
type Launch = (executable: string, args: string[], options: {
    cwd: string; env: NodeJS.ProcessEnv; windowsHide: boolean; stdio: "pipe";
}) => ChildProcessWithoutNullStreams;

export class CodexUnavailableError extends Error {}

class CodexLaunchError extends CodexUnavailableError {
    constructor(cause: NodeJS.ErrnoException) {
        const message = cause.code === "EACCES" || cause.code === "EPERM"
            ? "O Windows negou acesso ao executável do Codex."
            : "Não consegui executar o Codex. Confira a instalação ou o caminho em ULTRON_CODEX_PATH.";
        super(message, { cause });
    }
}

function discoverDesktopExecutable(): Promise<string | undefined> {
    if (process.platform !== "win32") return Promise.resolve(undefined);
    const powershell = join(process.env.SystemRoot || "C:\\Windows",
        "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const command = "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); "
        + "Get-AppxPackage -Name OpenAI.Codex -ErrorAction Stop | Sort-Object Version -Descending "
        + "| Select-Object -First 1 -ExpandProperty InstallLocation";
    return new Promise(resolve => {
        execFile(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command],
            { windowsHide: true, timeout: 5_000 }, (error, stdout) => {
                const location = stdout.trim();
                resolve(!error && isAbsolute(location)
                    ? join(location, "app", "resources", "codex.exe")
                    : undefined);
            });
    });
}

export function fields(value: unknown): Fields {
    return value && typeof value === "object" && !Array.isArray(value) ? value as Fields : {};
}

const childEnvironmentKeys = new Set([
    "path", "pathext", "systemroot", "windir", "comspec", "temp", "tmp", "tmpdir",
    "userprofile", "homedrive", "homepath", "home", "appdata", "localappdata", "programdata",
    "programfiles", "programfiles(x86)", "programw6432", "username", "os",
    "lang", "lc_all", "http_proxy", "https_proxy", "no_proxy", "ssl_cert_file",
]);

class Connection {
    readonly closed = new AbortController();
    readonly events = new EventEmitter();
    private sequence = 0;
    private readonly pending = new Map<number, (message: Fields) => void>();

    constructor(private readonly child: ChildProcessWithoutNullStreams) {
        const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
        lines.on("line", line => this.receive(line));
        lines.once("close", () => this.stop());
        child.once("error", error => this.stop(new CodexLaunchError(error)));
        child.once("exit", () => this.stop());
        child.stdin.on("error", () => this.stop());
        child.stderr.resume();
    }

    stop(reason = new CodexUnavailableError("A conexão com o Codex foi encerrada.")): void {
        if (this.closed.signal.aborted) return;
        this.closed.abort(reason);
        this.child.stdin.destroy();
        this.child.kill();
    }

    private receive(line: string): void {
        let message: Fields;
        try { message = fields(JSON.parse(line)); } catch { return; }
        if (typeof message.method === "string") {
            if (typeof message.id === "number" || typeof message.id === "string") {
                this.send({ id: message.id, error: { code: -32601, message: "Ultron does not grant server-side tools or approvals." } });
            } else {
                this.events.emit("notification", message.method, fields(message.params));
            }
        } else if (typeof message.id === "number") {
            this.pending.get(message.id)?.(message);
        }
    }

    send(message: Fields): void {
        if (!this.closed.signal.aborted) this.child.stdin.write(JSON.stringify(message) + "\n");
    }

    request(method: string, params: Fields, signal: AbortSignal): Promise<Fields> {
        const combined = AbortSignal.any([signal, this.closed.signal]);
        combined.throwIfAborted();
        const id = ++this.sequence;
        return new Promise((resolve, reject) => {
            const cleanup = (): void => {
                combined.removeEventListener("abort", abort);
                this.pending.delete(id);
            };
            const abort = (): void => { cleanup(); reject(combined.reason); };
            combined.addEventListener("abort", abort, { once: true });
            this.pending.set(id, message => {
                cleanup();
                if (message.error) reject(new Error(`O Codex recusou a operação ${method}.`));
                else resolve(fields(message.result));
            });
            this.send({ id, method, params });
        });
    }
}

export class CodexAppServer {
    private connection?: Connection;
    private startup?: Promise<Connection>;
    private cwd?: string;
    private desktopExecutable?: string;
    private generation = 0;

    constructor(
        private readonly executable = process.env.ULTRON_CODEX_PATH?.trim() || undefined,
        private readonly launch: Launch = spawn,
        private readonly discoverDesktop = discoverDesktopExecutable,
    ) {}

    private connect(): Promise<Connection> {
        if (this.startup) return this.startup;
        if (this.connection && !this.connection.closed.signal.aborted) return Promise.resolve(this.connection);
        const generation = this.generation;
        const startup = this.start(generation);
        this.startup = startup;
        void startup.finally(() => {
            if (this.startup === startup) this.startup = undefined;
        }).catch(() => undefined);
        return startup;
    }

    private async start(generation: number): Promise<Connection> {
        const cwd = this.cwd ?? await mkdtemp(join(tmpdir(), "ultron-codex-"));
        if (generation !== this.generation) {
            await rmdir(cwd).catch(() => undefined);
            throw new DOMException("Codex encerrado.", "AbortError");
        }
        this.cwd = cwd;
        const defaultExecutable = process.platform === "win32" ? "codex.exe" : "codex";
        const executable = this.executable ?? this.desktopExecutable ?? defaultExecutable;
        try {
            return await this.startProcess(executable, cwd, generation);
        } catch (error) {
            if (this.executable || !(error instanceof CodexLaunchError)) throw error;
            // The desktop app adds its resources directory to its own PATH only.
            // Ask Windows for the current package instead of hardcoding a version.
            const installed = await this.discoverDesktop();
            if (!installed || installed === executable) throw error;
            const connection = await this.startProcess(installed, cwd, generation);
            this.desktopExecutable = installed;
            return connection;
        }
    }

    private async startProcess(executable: string, cwd: string, generation: number): Promise<Connection> {
        if (generation !== this.generation) throw new DOMException("Codex encerrado.", "AbortError");
        const env = Object.fromEntries(Object.entries(process.env)
            .filter(([key]) => childEnvironmentKeys.has(key.toLowerCase())));
        const connection = new Connection(this.launch(executable, [
            "app-server", "--listen", "stdio://",
            "--disable", "shell_tool", "--disable", "plugins",
            "--disable", "multi_agent", "--disable", "multi_agent_v2",
            "-c", 'web_search="disabled"', "-c", "mcp_servers={}",
        ], { cwd, env, windowsHide: true, stdio: "pipe" }));
        this.connection = connection;
        try {
            await connection.request("initialize", {
                clientInfo: { name: "ultron", title: "Ultron", version: "1.0.0" },
                capabilities: { experimentalApi: true },
            }, AbortSignal.timeout(8_000));
            connection.send({ method: "initialized" });
            return connection;
        } catch (error) {
            connection.stop();
            throw error;
        }
    }

    async healthCheck(signal: AbortSignal): Promise<boolean> {
        signal.throwIfAborted();
        const connection = await this.connect();
        return await this.isAuthenticated(connection, signal);
    }

    private async isAuthenticated(connection: Connection, signal: AbortSignal): Promise<boolean> {
        const result = await connection.request("account/read", { refreshToken: false }, signal);
        return ["chatgpt", "apiKey"].includes(String(fields(result.account).type));
    }

    async *turn(instructions: string, input: string, signal: AbortSignal, outputSchema?: Fields): AsyncGenerator<string> {
        signal.throwIfAborted();
        const deadline = AbortSignal.timeout(48_000);
        const connection = await this.connect();
        const active = AbortSignal.any([signal, deadline, connection.closed.signal]);
        if (!await this.isAuthenticated(connection, active)) {
            throw new CodexUnavailableError("O Codex precisa de login. Entre pelo Codex ou execute codex login.");
        }
        let threadId: string | undefined;
        let turnId: string | undefined;
        let completed = false;
        const notifications = new EventEmitter();
        const forward = (name: string, params: Fields): void => {
            if (threadId && params.threadId === threadId) notifications.emit("event", name, params);
        };
        connection.events.on("notification", forward);
        const events = on(notifications, "event", { signal: active });
        try {
            const thread = fields((await connection.request("thread/start", {
                cwd: this.cwd, approvalPolicy: "never", sandbox: "read-only",
                environments: [], ephemeral: true, modelProvider: "openai",
                ...(process.env.ULTRON_CODEX_MODEL?.trim() ? { model: process.env.ULTRON_CODEX_MODEL.trim() } : {}),
                serviceName: "ultron",
                baseInstructions: instructions,
                developerInstructions: "Use exclusivamente os dados desta requisição. Responda em português brasileiro.",
            }, active)).thread);
            if (typeof thread.id !== "string" || thread.ephemeral !== true) throw new Error("O Codex não abriu uma sessão temporária.");
            threadId = thread.id;
            const turn = fields((await connection.request("turn/start", {
                threadId, input: [{ type: "text", text: input }],
                effort: "low", summary: "none", environments: [],
                ...(outputSchema ? { outputSchema } : {}),
            }, active)).turn);
            if (typeof turn.id !== "string") throw new Error("O Codex não iniciou a resposta.");
            turnId = turn.id;
            const streamed = new Set<string>();
            const commentary = new Set<string>();
            let structured = "";
            for await (const [name, raw] of events) {
                const params = fields(raw);
                const item = fields(params.item);
                if (params.turnId === turnId && item.type === "agentMessage" && typeof item.id === "string") {
                    if (item.phase === "commentary") commentary.add(item.id);
                    else if (name === "item/completed" && typeof item.text === "string") {
                        if (outputSchema) structured = item.text;
                        else if (!streamed.has(item.id)) yield item.text;
                    }
                }
                if (name === "item/agentMessage/delta" && params.turnId === turnId && !outputSchema
                    && typeof params.itemId === "string" && typeof params.delta === "string"
                    && !commentary.has(params.itemId)) {
                    streamed.add(params.itemId);
                    yield params.delta;
                }
                if (name === "turn/completed") {
                    const result = fields(params.turn);
                    if (result.id !== turnId) continue;
                    completed = true;
                    if (result.status !== "completed") throw new CodexUnavailableError("O Codex não concluiu a resposta. Verifique sua conexão ou os limites da conta.");
                    if (outputSchema) yield structured;
                    return;
                }
            }
        } finally {
            connection.events.off("notification", forward);
            await events.return?.();
            if (!threadId || (!turnId && active.aborted)) {
                connection.stop();
            } else if (!connection.closed.signal.aborted) {
                const cleanup = async (): Promise<void> => {
                    if (!completed && turnId) {
                        await connection.request("turn/interrupt", { threadId, turnId }, AbortSignal.timeout(1_500));
                    }
                    await connection.request("thread/unsubscribe", { threadId }, AbortSignal.timeout(1_500));
                };
                void cleanup().catch(() => connection.stop());
            }
        }
    }

    stop(): void {
        this.generation++;
        this.startup = undefined;
        this.connection?.stop();
        this.connection = undefined;
        if (this.cwd) void rmdir(this.cwd).catch(() => undefined);
        this.cwd = undefined;
    }
}
