import { open } from "node:fs/promises";

export interface HudSpeechEnvelope {
    readonly startedAt: number;
    readonly frameMs: number;
    readonly levels: readonly number[];
}

const FRAME_MS = 30;
const MAX_FRAMES = 1_200;
const MAX_BYTES = 4 * 1024 * 1024;

/** The HUD only receives amplitude, never the WAV or its path. */
export async function readSpeechEnvelope(path: string, startedAt: number): Promise<HudSpeechEnvelope | null> {
    const file = await open(path, "r");
    try {
        const { size } = await file.stat();
        if (size < 44 || size > MAX_BYTES) return null;
        const data = Buffer.alloc(size);
        const { bytesRead } = await file.read(data, 0, size, 0);
        return speechEnvelopeFromWave(data.subarray(0, bytesRead), startedAt);
    } finally {
        await file.close();
    }
}

export function speechEnvelopeFromWave(wave: Buffer, startedAt: number): HudSpeechEnvelope | null {
    if (wave.length < 44 || wave.toString("ascii", 0, 4) !== "RIFF" || wave.toString("ascii", 8, 12) !== "WAVE") return null;
    let sampleRate = 0;
    let channels = 0;
    let pcm: Buffer | undefined;
    for (let pos = 12; pos + 8 <= wave.length;) {
        const id = wave.toString("ascii", pos, pos + 4);
        const length = wave.readUInt32LE(pos + 4);
        const start = pos + 8;
        if (start + length > wave.length) return null;
        if (id === "fmt " && length >= 16) {
            if (wave.readUInt16LE(start) !== 1 || wave.readUInt16LE(start + 14) !== 16) return null;
            channels = wave.readUInt16LE(start + 2);
            sampleRate = wave.readUInt32LE(start + 4);
        } else if (id === "data") {
            pcm = wave.subarray(start, start + length);
            break;
        }
        pos = start + length + (length & 1);
    }
    if (!pcm || channels < 1 || channels > 2 || sampleRate < 8_000 || sampleRate > 96_000) return null;
    const samplesPerFrame = Math.round(sampleRate * FRAME_MS / 1_000) * channels;
    const levels: number[] = [];
    let peak = 0;
    for (let offset = 0; offset + 1 < pcm.length && levels.length < MAX_FRAMES; offset += samplesPerFrame * 2) {
        const end = Math.min(offset + samplesPerFrame * 2, pcm.length - (pcm.length & 1));
        let squareSum = 0;
        for (let byte = offset; byte < end; byte += 2) squareSum += pcm.readInt16LE(byte) ** 2;
        const rms = Math.sqrt(squareSum / ((end - offset) / 2));
        peak = Math.max(peak, rms);
        levels.push(rms);
    }
    return levels.length ? { startedAt, frameMs: FRAME_MS, levels: levels.map(level => (
        level < 145 ? 0 : Math.round(100 * (level / Math.max(700, peak)) ** .62)
    )) } : null;
}
