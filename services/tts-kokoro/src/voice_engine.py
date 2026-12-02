from pathlib import Path
from time import perf_counter
from collections.abc import Callable
from collections import OrderedDict
import os
import sys

import numpy as np
import soundfile as sf
from kokoro import KPipeline
from voice_profile import metallic_voice, shift_pitch, trim_leading_silence


SAMPLE_RATE = 24000
VOICE = os.getenv("ULTRON_TTS_VOICE", "pm_alex")
VOICE_PROFILE = os.getenv("ULTRON_TTS_PROFILE", "ultron").strip().lower()
SPEED = float(os.getenv("ULTRON_TTS_SPEED", "0.96" if VOICE_PROFILE == "ultron" else "0.85"))
PITCH_STEPS = float(os.getenv("ULTRON_TTS_PITCH_STEPS", "-2.0" if VOICE_PROFILE == "ultron" else "0"))
DEBUG = os.getenv("ULTRON_DEBUG", "0") == "1"

def log(message: str) -> None:
    if not DEBUG:
        return

    print(
        f"[TTS PERF] {message}",
        file=sys.stderr,
        flush=True,
    )

pipeline_started_at = perf_counter()

pipeline = KPipeline(
    lang_code="p",
)

PIPELINE_INITIALIZATION_MS = (
    perf_counter() - pipeline_started_at
) * 1000
_last_warm_up_metrics: dict[str, float] = {}
_short_audio_cache: OrderedDict[tuple[str, str, str, float, float], np.ndarray] = OrderedDict()
CACHE_SIZE = 24
WARM_UP_PHRASE = "Estou aqui, senhor."


def cache_key(text: str) -> tuple[str, str, str, float, float]:
    return text, VOICE, VOICE_PROFILE, SPEED, PITCH_STEPS


def remember_short_audio(text: str, audio: np.ndarray) -> None:
    if len(text) > 52 or audio.size > SAMPLE_RATE * 4:
        return
    key = cache_key(text)
    _short_audio_cache[key] = audio
    _short_audio_cache.move_to_end(key)
    if len(_short_audio_cache) > CACHE_SIZE:
        _short_audio_cache.popitem(last=False)

log(
    f"KPipeline initialization: "
    f"{PIPELINE_INITIALIZATION_MS / 1000:.2f}s"
)


def get_startup_metrics() -> dict[str, float]:
    """Return a snapshot for the optional service-ready telemetry contract."""
    return {
        "pipelineInitializationMs": PIPELINE_INITIALIZATION_MS,
        **_last_warm_up_metrics,
    }

def apply_effects(
    audio: np.ndarray,
) -> np.ndarray:
    started_at = perf_counter()

    audio_array = (
        audio.cpu().numpy()
        if hasattr(audio, "cpu")
        else np.asarray(audio)
    )

    audio_array = audio_array.astype(np.float32, copy=False).reshape(-1)

    conversion_elapsed = (
        perf_counter() - started_at
    )

    pitch_elapsed = 0.0

    if PITCH_STEPS:
        pitch_started_at = perf_counter()

        audio_array = shift_pitch(audio_array, PITCH_STEPS)

        pitch_elapsed = (
            perf_counter() - pitch_started_at
        )

    volume_started_at = perf_counter()

    if VOICE_PROFILE == "ultron":
        audio_array = metallic_voice(audio_array, SAMPLE_RATE)

    audio_array = np.clip(
        audio_array * (1.28 if VOICE_PROFILE == "ultron" else 1.5),
        -1.0,
        1.0,
    )

    volume_elapsed = (
        perf_counter() - volume_started_at
    )

    log(
        "Effects: "
        f"conversion={conversion_elapsed:.3f}s | "
        f"pitch={pitch_elapsed:.3f}s | "
        f"volume={volume_elapsed:.3f}s"
    )

    return audio_array

def save_audio(
    audio_array: np.ndarray,
    output_file: Path,
) -> None:
    started_at = perf_counter()

    sf.write(
        output_file,
        audio_array,
        samplerate=SAMPLE_RATE,
    )

    log(
        f"Disk write: "
        f"{perf_counter() - started_at:.3f}s"
    )

def generate_audio(
    text: str,
    output_file: Path,
    should_cancel: Callable[[], bool] | None = None,
) -> Path:
    cancelled = should_cancel or (lambda: False)
    if cancelled():
        raise InterruptedError("Síntese cancelada.")

    key = cache_key(text)
    cached = _short_audio_cache.get(key)
    if cached is not None:
        _short_audio_cache.move_to_end(key)
        output_file.parent.mkdir(parents=True, exist_ok=True)
        save_audio(cached, output_file)
        if cancelled():
            output_file.unlink(missing_ok=True)
            raise InterruptedError("Síntese cancelada.")
        log("Reused short waveform.")
        return output_file

    total_started_at = perf_counter()

    generator_started_at = perf_counter()

    generator = pipeline(
        text,
        voice=VOICE,
        speed=SPEED,
    )

    log(
        f"Generator creation: "
        f"{perf_counter() - generator_started_at:.3f}s"
    )

    generated_chunks: list[np.ndarray] = []

    kokoro_started_at = perf_counter()

    for _, _, audio in generator:
        if cancelled():
            raise InterruptedError("Síntese cancelada.")

        audio_array = (
            audio.cpu().numpy()
            if hasattr(audio, "cpu")
            else np.asarray(audio)
        )

        generated_chunks.append(
            np.squeeze(audio_array).astype(
                np.float32
            )
        )

    kokoro_elapsed = (
        perf_counter() - kokoro_started_at
    )

    log(
        f"Kokoro generation: "
        f"{kokoro_elapsed:.3f}s"
    )

    if not generated_chunks:
        raise RuntimeError(
            "Kokoro não conseguiu gerar "
            "um trecho de áudio"
        )

    if cancelled():
        raise InterruptedError("Síntese cancelada.")

    concat_started_at = perf_counter()

    complete_audio = np.concatenate(
        generated_chunks
    )

    log(
        f"Concatenate: "
        f"{perf_counter() - concat_started_at:.3f}s"
    )

    processed_audio = trim_leading_silence(apply_effects(complete_audio), SAMPLE_RATE)

    if cancelled():
        raise InterruptedError("Síntese cancelada.")

    output_file.parent.mkdir(
        parents=True,
        exist_ok=True,
    )

    save_audio(
        processed_audio,
        output_file,
    )

    if cancelled():
        output_file.unlink(missing_ok=True)
        raise InterruptedError("Síntese cancelada.")
    remember_short_audio(text, processed_audio)

    log(
        f"TOTAL: "
        f"{perf_counter() - total_started_at:.3f}s"
    )

    return output_file

def warm_up() -> None:
    global _last_warm_up_metrics

    started_at = perf_counter()

    log("Starting warm-up...")

    kokoro_started_at = perf_counter()

    generator = pipeline(
        WARM_UP_PHRASE,
        voice=VOICE,
        speed=SPEED,
    )

    generated_chunks: list[np.ndarray] = []

    for _, _, audio in generator:
        audio_array = (
            audio.cpu().numpy()
            if hasattr(audio, "cpu")
            else np.asarray(audio)
        )

        generated_chunks.append(
            np.squeeze(audio_array).astype(
                np.float32
            )
        )

    kokoro_warm_up_ms = (
        perf_counter() - kokoro_started_at
    ) * 1000

    log(
        f"Kokoro warm-up: "
        f"{kokoro_warm_up_ms / 1000:.3f}s"
    )

    effects_warm_up_ms = 0.0

    if generated_chunks:
        effects_started_at = perf_counter()
        processed = trim_leading_silence(apply_effects(np.concatenate(generated_chunks)), SAMPLE_RATE)
        remember_short_audio(WARM_UP_PHRASE, processed)

        effects_warm_up_ms = (
            perf_counter() - effects_started_at
        ) * 1000

        log(
            f"Effects warm-up: "
            f"{effects_warm_up_ms / 1000:.3f}s"
        )

    warm_up_total_ms = (
        perf_counter() - started_at
    ) * 1000
    _last_warm_up_metrics = {
        "kokoroWarmUpMs": kokoro_warm_up_ms,
        "effectsWarmUpMs": effects_warm_up_ms,
        "warmUpTotalMs": warm_up_total_ms,
    }

    log(
        f"Warm-up completed: "
        f"{warm_up_total_ms / 1000:.3f}s"
    )
