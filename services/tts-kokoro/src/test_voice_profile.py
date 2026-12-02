import unittest

import numpy as np

from voice_profile import metallic_voice, shift_pitch, trim_leading_silence


class VoiceProfileTest(unittest.TestCase):
    def test_lower_pitch_preserves_duration(self) -> None:
        hz = 24000
        t = np.arange(hz, dtype=np.float32) / hz
        original = 0.2 * np.sin(2 * np.pi * 220 * t)
        pitched = shift_pitch(original, -2.0)
        self.assertEqual(pitched.shape, original.shape)
        self.assertTrue(np.isfinite(pitched).all())
        peak = np.argmax(np.abs(np.fft.rfft(pitched * np.hanning(hz))))
        self.assertAlmostEqual(peak, 220 * 2 ** (-2 / 12), delta=2)

    def test_metallic_voice_keeps_length_and_adds_resonance(self) -> None:
        t = np.arange(2400, dtype=np.float32) / 24000
        dry = 0.2 * np.sin(2 * np.pi * 166 * t)
        wet = metallic_voice(dry, 24000)
        self.assertEqual(wet.shape, dry.shape)
        self.assertTrue(np.isfinite(wet).all())
        self.assertGreater(np.sqrt(np.mean(wet ** 2)), np.sqrt(np.mean(dry ** 2)))

    def test_trim_leaves_silence_before_quiet_onset(self) -> None:
        wav = np.zeros(600, dtype=np.float32)
        wav[90:120] = 0.003
        wav[120:] = 0.4
        trimmed = trim_leading_silence(wav, 1000)
        np.testing.assert_array_equal(trimmed, wav[75:])

    def test_preserves_long_intro_if_no_onset_in_search_window(self) -> None:
        wav = np.zeros(600, dtype=np.float32)
        wav[250:] = 0.4
        np.testing.assert_array_equal(trim_leading_silence(wav, 1000), wav)
