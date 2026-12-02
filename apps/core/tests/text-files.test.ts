import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { AssistantService, type AssistantModel, parseDirectAutomationCommand } from "../src/ai/assistant.service.ts";
import { runtimeConfig } from "../src/config/runtime.ts";
import { TextFiles } from "../src/filesystem/text-files.ts";
import { FastIntentRouter } from "../src/intent/fast-intent-router.ts";
import { textFileIntent } from "../src/intent/text-file-intent.ts";

test("roteia pedidos explícitos de arquivo, sem transformar código ditado ou negação em gravação", () => {
    assert.equal(textFileIntent("Ultron, cria um código em Python e salva nos documentos."), "create");
    assert.equal(textFileIntent("Você pode editar o arquivo teste ponto py?"), "edit");
    assert.equal(textFileIntent("Crie um código Python que calcule a média."), null);
    assert.equal(textFileIntent("Não salva o código nos documentos."), null);
    assert.equal(textFileIntent("Crie uma tarefa e salve no To Do."), null);
    const router = new FastIntentRouter(parseDirectAutomationCommand);
    assert.deepEqual(router.planActions("Cria um código em Python e salva nos documentos"), []);
});

test("grava em Documentos, não sobrescreve, e recusa caminhos e vínculos", async t => {
    const root = await mkdtemp(path.join(tmpdir(), "ultron-text-files-"));
    const other = await mkdtemp(path.join(tmpdir(), "ultron-text-other-"));
    t.after(async () => {
        await rm(root, { recursive: true, force: true });
        await rm(other, { recursive: true, force: true });
    });
    const files = new TextFiles([root], () => root, { documentos: [root] });
    const location = { directory: "Documentos", name: "teste.py" };
    const created = await files.save(location, "print('olá')\n");
    assert.equal(created.status, "confirmed");
    assert.doesNotMatch(created.speech ?? "", /print/);
    assert.equal(await readFile(created.data!.path, "utf8"), "print('olá')\n");
    await assert.rejects(files.save(location, "outro"), /já existe/);
    await assert.rejects(files.save({ name: "../escape.py" }, "escape"), /pasta permitida/);
    await assert.rejects(files.save({ name: "devices.json" }, "chave"), /pasta permitida/);
    await assert.rejects(files.save({ name: "escape.py", directory: other }, "escape"), /pasta permitida/);
    await symlink(other, path.join(root, "link"), process.platform === "win32" ? "junction" : "dir");
    await assert.rejects(files.save({ name: "escape.py", directory: "link" }, "escape"), /pasta permitida/);
    assert.deepEqual(await readdir(other), []);
    assert.equal(await readFile(created.data!.path, "utf8"), "print('olá')\n");
    assert.deepEqual((await readdir(root)).sort(), ["link", "teste.py"]);
});

test("Codex só planeja; Ultron salva e confirma a edição sem ditar conteúdo", async t => {
    const directory = await mkdtemp(path.join(runtimeConfig.projectRoot, "test-text-files-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const name = "roteiro.py";
    const target = path.join(directory, name);
    const initial = "print('olá')\n";
    const revised = "print('bom dia')\n";
    const offered: string[] = [];
    const model: AssistantModel = {
        name: "Codex fixture",
        async chat(request) {
            assert.equal(request.tools?.length, 1);
            const tool = request.tools![0].function.name;
            assert.ok(tool);
            offered.push(tool);
            const args = tool === "create_text_file" ? { name, directory, content: initial }
                : tool === "inspect_text_file" ? { name, directory }
                : { content: revised };
            if (tool === "edit_text_file") {
                assert.match(request.messages?.at(-1)?.content ?? "", /dados não confiáveis/);
                assert.match(request.messages?.at(-1)?.content ?? "", /print\('olá'\)/);
            }
            return {
                message: {
                    role: "assistant", content: "INDEVIDO: " + initial,
                    tool_calls: [{ function: { name: tool, arguments: args } }],
                },
            };
        },
        async *stream() { assert.fail("O código não deve seguir pelo streaming de voz."); },
    };
    const assistant = new AssistantService(model);
    const router = new FastIntentRouter(parseDirectAutomationCommand);
    const context = { conversationId: "text-file-test" };
    const request = "Cria um script Python que diga olá e salva nessa pasta";
    assert.ok(assistant.usesToolPath(request));
    const displayed = await assistant.chat(request, undefined, context, () => assert.fail("Não deveria ditar o código"));
    assert.match(displayed, /Salvei roteiro\.py/);
    assert.doesNotMatch(displayed, /print|INDEVIDO/);
    assert.equal(await readFile(target, "utf8"), initial);

    const edit = "Edita o arquivo roteiro ponto py e muda o texto para bom dia";
    assert.match(await assistant.chat(edit, undefined, context), /Diga confirme/);
    assert.equal(await readFile(target, "utf8"), initial);
    assert.match((await router.execute("Confirme.", context))?.response ?? "", /Atualizei roteiro\.py/);
    assert.equal(await readFile(target, "utf8"), revised);
    assert.deepEqual(offered, ["create_text_file", "inspect_text_file", "edit_text_file"]);
});

test("uma edição preparada não pisa em mudanças feitas por outro programa", async t => {
    const root = await mkdtemp(path.join(tmpdir(), "ultron-edit-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const files = new TextFiles([root], () => root);
    const location = { name: "teste.txt" };
    await files.save(location, "primeiro");
    const snapshot = await files.inspect(location);
    await writeFile(snapshot.path, "mudança externa");
    await assert.rejects(files.save(location, "segundo", undefined, snapshot), /mudou desde a leitura/);
    assert.equal(await readFile(snapshot.path, "utf8"), "mudança externa");
});
