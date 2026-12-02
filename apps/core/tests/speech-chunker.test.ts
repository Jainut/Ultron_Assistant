import assert from "node:assert/strict";
import test from "node:test";

import { SpeechChunker, createResponsiveSpeechChunker } from "../src/speech/speech_chunker.ts";

test("libera a primeira frase cedo e preserva o restante", () => {
    const chunker = new SpeechChunker(10, 40);

    assert.deepEqual(chunker.push("Esta é a primeira frase. A segunda"), [
        "Esta é a primeira frase.",
    ]);
    assert.deepEqual(chunker.flush(), ["A segunda"]);
});

test("voz responsiva libera confirmação curta e preserva uma medida decimal", () => {
    const speech = createResponsiveSpeechChunker();
    assert.deepEqual(speech.push("Certo."), ["Certo."]);
    const decimal = createResponsiveSpeechChunker();
    assert.deepEqual(decimal.push("Está em 2."), []);
    assert.deepEqual(decimal.push("5 segundos."), ["Está em 2.5 segundos."]);
});

test("pode sintetizar a primeira frase antes do fim da resposta", () => {
    const chunker = new SpeechChunker(35, 160, { min: 18, max: 85 });
    assert.deepEqual(chunker.push("Tenho dois compromissos."), ["Tenho dois compromissos."]);
    assert.deepEqual(chunker.push(" O primeiro é às nove"), []);
    assert.deepEqual(chunker.flush(), ["O primeiro é às nove"]);
});
