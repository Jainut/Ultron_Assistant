import numpy as np


def shift_pitch(audio: np.ndarray, steps: float) -> np.ndarray:
    """Shift pitch and preserve the original duration using overlap–add."""
    if not np.isfinite(steps) or not steps or audio.size < 512:
        return audio

    window_size, hop = 1024, 256
    rate = 2 ** (-np.clip(steps, -12, 12) / 12)
    window = np.hanning(window_size).astype(np.float32)
    padded = np.pad(audio, (window_size // 2, window_size // 2 + hop))
    frames = np.lib.stride_tricks.sliding_window_view(padded, window_size)[::hop]
    spectrum = np.fft.rfft(frames * window)
    positions = np.arange(0, spectrum.shape[0] - 1, rate)
    indices = positions.astype(np.intp)
    fraction = (positions - indices)[:, None]
    left, right = spectrum[indices], spectrum[indices + 1]
    magnitude = (1 - fraction) * np.abs(left) + fraction * np.abs(right)
    expected = 2 * np.pi * hop * np.arange(spectrum.shape[1]) / window_size
    residual = np.angle(right) - np.angle(left) - expected
    residual -= 2 * np.pi * np.round(residual / (2 * np.pi))
    phase = np.empty_like(magnitude)
    phase[0] = np.angle(left[0])
    phase[1:] = phase[0] + np.cumsum(expected + residual[:-1], axis=0)
    grain_frames = np.fft.irfft(magnitude * np.exp(1j * phase), n=window_size) * window

    length = (len(grain_frames) - 1) * hop + window_size
    stretched, normalization = np.zeros(length), np.zeros(length)
    window_squared = window ** 2
    for index, grain in enumerate(grain_frames):
        region = slice(index * hop, index * hop + window_size)
        stretched[region] += grain
        normalization[region] += window_squared
    np.divide(stretched, normalization, out=stretched, where=normalization > 1e-5)
    start = window_size // 2
    stretched = stretched[start:start + max(1, round(audio.size / rate))]
    positions = np.linspace(0, stretched.size - 1, audio.size)
    return np.interp(positions, np.arange(stretched.size), stretched).astype(np.float32)


def trim_leading_silence(audio: np.ndarray, sample_rate: int) -> np.ndarray:
    """Drop a short initial silence while keeping 15 ms before the first sound."""
    prefix = audio[:round(0.18 * sample_rate)]
    audible = np.flatnonzero(np.abs(prefix) >= 0.002)
    if not audible.size:
        return audio
    return audio[max(0, int(audible[0]) - round(0.015 * sample_rate)):]


def metallic_voice(audio: np.ndarray, sample_rate: int) -> np.ndarray:
    """Give the dark chest tone a brighter mechanical layer for intelligibility."""
    if not audio.size:
        return audio

    fft_size = 1 << (audio.size - 1).bit_length()
    bins = np.fft.rfftfreq(fft_size, 1 / sample_rate)
    spectrum = np.fft.rfft(audio, n=fft_size)
    chest = np.exp(-0.5 * ((bins - 166) / 115) ** 2)
    resonances = (
        0.61 * np.exp(-0.5 * ((bins - 720) / 250) ** 2)
        + 0.39 * np.exp(-0.5 * ((bins - 1580) / 470) ** 2)
    )
    body = np.fft.irfft(spectrum * (0.92 + 0.37 * chest), n=fft_size)[:audio.size].astype(np.float32)
    steel = np.fft.irfft(spectrum * resonances, n=fft_size)[:audio.size].astype(np.float32)

    # Color the metallic layer without applying the modulation to the dry voice.
    time = np.arange(audio.size, dtype=np.float32) / sample_rate
    body += steel * (0.12 + 0.16 * np.sin(2 * np.pi * 38 * time))
    for delay_ms, gain in ((3.1, 0.24), (7.5, -0.13), (14.0, 0.10)):
        offset = max(1, round(delay_ms * sample_rate / 1000))
        body[offset:] += gain * steel[:-offset]

    body[2:] += 0.07 * (audio[2:] - audio[:-2])
    return body
