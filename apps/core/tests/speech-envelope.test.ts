import assert from "node:assert/strict";
import test from "node:test";

import { speechEnvelopeFromWave } from "../src/interface/speech-envelope.ts";

test("o envelope do WAV abre a boca durante a fala e fecha nas pausas", () => {
    const samples = 240;
    const wave = Buffer.alloc(44 + samples * 3 * 2);
    wave.write("RIFF", 0);
    wave.writeUInt32LE(wave.length - 8, 4);
    wave.write("WAVEfmt ", 8);
    wave.writeUInt32LE(16, 16);
    wave.writeUInt16LE(1, 20);
    wave.writeUInt16LE(1, 22);
    wave.writeUInt32LE(8000, 24);
    wave.writeUInt16LE(16, 34);
    wave.write("data", 36);
    wave.writeUInt32LE(wave.length - 44, 40);
    for (let sample = 0; sample < samples; sample++) {
        wave.writeInt16LE(12000, 44 + sample * 2);
        wave.writeInt16LE(4000, 44 + (sample + samples * 2) * 2);
    }
    const result = speechEnvelopeFromWave(wave, 1000);
    assert.equal(result?.startedAt, 1000);
    assert.equal(result?.frameMs, 30);
    assert.equal(result?.levels[0], 100);
    assert.equal(result?.levels[1], 0);
    assert.ok(result!.levels[2] > 0 && result!.levels[2] < 100);
    assert.equal(speechEnvelopeFromWave(wave.subarray(0, -1), 1000), null);
});
