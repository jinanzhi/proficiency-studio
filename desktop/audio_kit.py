"""
audio_kit.py — Lightweight pure-Python music, SFX, and MIDI synthesis kit for run_python.
Zero third-party dependencies: works with standard library (math, wave, struct, random).
Supports:
  - AudioMixer: multi-track synthesis (sine, square, saw, triangle, fm, pluck, pad, bass)
    + synthesized drums (kick, snare, hihat, openhat, clap, rim, tom)
    + game SFX presets (laser, coin, hit, explosion, powerup)
    + warm low-pass filtering, ADSR envelopes, soft-clipping, peak normalization -> 16-bit WAV
  - MidiWriter: standard SMF Type-1 multi-track .mid exporter for DAWs (FL Studio, Logic, Reaper)
"""

from __future__ import annotations

import math
import os
import random
import struct
import wave
from typing import Iterable, List, Optional, Sequence, Tuple, Union

_NOTE_OFFSETS = {
    "C": 0, "C#": 1, "DB": 1, "D": 2, "D#": 3, "EB": 3,
    "E": 4, "FB": 4, "E#": 5, "F": 5, "F#": 6, "GB": 6,
    "G": 7, "G#": 8, "AB": 8, "A": 9, "A#": 10, "BB": 10,
    "B": 11, "CB": 11, "B#": 0,
}

_CHORD_INTERVALS = {
    "maj": [0, 4, 7],
    "min": [0, 3, 7],
    "m": [0, 3, 7],
    "dim": [0, 3, 6],
    "aug": [0, 4, 8],
    "5": [0, 7],
    "sus2": [0, 2, 7],
    "sus4": [0, 5, 7],
    "7": [0, 4, 7, 10],
    "maj7": [0, 4, 7, 11],
    "min7": [0, 3, 7, 10],
    "m7": [0, 3, 7, 10],
    "add9": [0, 4, 7, 14],
}

_SCALE_INTERVALS = {
    "major": [0, 2, 4, 5, 7, 9, 11],
    "minor": [0, 2, 3, 5, 7, 8, 10],
    "pentatonic": [0, 2, 4, 7, 9],
    "minor_pentatonic": [0, 3, 5, 7, 10],
    "blues": [0, 3, 5, 6, 7, 10],
    "dorian": [0, 2, 3, 5, 7, 9, 10],
    "japanese": [0, 1, 5, 7, 8],
}


def note_to_midi(note: Union[str, int]) -> int:
    if isinstance(note, (int, float)):
        return int(max(0, min(127, round(note))))
    s = str(note).strip().upper()
    if not s:
        raise ValueError("Empty note name")
    # Extract octave from trailing digits (supports negative like C-1)
    idx = len(s)
    while idx > 0 and (s[idx - 1].isdigit() or (s[idx - 1] == "-" and idx == len(s) - 1)):
        idx -= 1
    if idx < len(s) and s[idx - 1] == "-":
        idx -= 1
    pitch = s[:idx]
    octave = int(s[idx:]) if idx < len(s) else 4
    if pitch not in _NOTE_OFFSETS:
        raise ValueError(f"Unknown pitch: {note}")
    return max(0, min(127, (octave + 1) * 12 + _NOTE_OFFSETS[pitch]))


def midi_to_freq(midi: Union[int, float]) -> float:
    return 440.0 * (2.0 ** ((float(midi) - 69.0) / 12.0))


def note_to_freq(note: Union[str, int]) -> float:
    return midi_to_freq(note_to_midi(note))


def chord_notes(root: Union[str, int], quality: str = "maj") -> List[int]:
    base = note_to_midi(root)
    q = str(quality or "maj").strip().lower()
    intervals = _CHORD_INTERVALS.get(q, _CHORD_INTERVALS["maj"])
    return [base + iv for iv in intervals]


def scale_notes(root: Union[str, int], mode: str = "major", octaves: int = 1) -> List[int]:
    base = note_to_midi(root)
    ivs = _SCALE_INTERVALS.get(str(mode or "major").lower(), _SCALE_INTERVALS["major"])
    out: List[int] = []
    for o in range(max(1, int(octaves))):
        for iv in ivs:
            out.append(base + o * 12 + iv)
    return out


def _adsr_gain(t: float, total: float, a: float, d: float, s: float, r: float) -> float:
    rel_start = max(0.0, total - r)
    if t < 0.0:
        return 0.0
    if t >= rel_start:
        base_g = s if t >= a + d else (1.0 - (1.0 - s) * max(0.0, t - a) / max(1e-5, d))
        if t < a:
            base_g = t / max(1e-5, a)
        return max(0.0, base_g * (1.0 - (t - rel_start) / max(1e-5, r)))
    if t < a:
        return t / max(1e-5, a)
    if t < a + d:
        return 1.0 - (1.0 - s) * ((t - a) / max(1e-5, d))
    return s


def synth_note(
    freq: float,
    dur: float,
    sr: int = 44100,
    wave_type: str = "saw",
    env: Tuple[float, float, float, float] = (0.01, 0.08, 0.7, 0.12),
    vel: float = 0.8,
    cutoff: float = 0.45,
    detune: float = 0.004,
) -> List[float]:
    n_samples = max(1, int(dur * sr))
    a, d, s, r = env
    wtype = str(wave_type or "saw").lower()
    out = [0.0] * n_samples
    two_pi = 2.0 * math.pi

    if wtype == "pluck":
        # Karplus-Strong plucked string synthesis
        period = max(2, int(sr / max(20.0, freq)))
        ring = [random.uniform(-1.0, 1.0) for _ in range(period)]
        decay = 0.996 if freq < 400 else 0.994
        idx = 0
        for i in range(n_samples):
            nxt = (idx + 1) % period
            val = decay * 0.5 * (ring[idx] + ring[nxt])
            ring[idx] = val
            out[i] = val * vel * _adsr_gain(i / sr, dur, 0.002, 0.02, 0.9, min(0.08, r))
            idx = nxt
        return out

    lp = 0.0
    alpha = max(0.02, min(1.0, float(cutoff)))
    phase1 = 0.0
    phase2 = 0.0
    inc1 = freq / sr
    inc2 = (freq * (1.0 + detune)) / sr

    for i in range(n_samples):
        t = i / sr
        g = _adsr_gain(t, dur, a, d, s, r) * vel
        if wtype == "sine":
            raw = math.sin(two_pi * phase1)
        elif wtype == "triangle":
            raw = 2.0 * abs(2.0 * (phase1 - math.floor(phase1 + 0.5))) - 1.0
        elif wtype == "square":
            raw = 1.0 if (phase1 % 1.0) < 0.5 else -1.0
        elif wtype == "fm":
            mod = math.sin(two_pi * phase1 * 2.0) * (1.8 * math.exp(-t * 4.5))
            raw = math.sin(two_pi * phase1 + mod)
        elif wtype == "pad":
            s1 = 2.0 * (phase1 % 1.0) - 1.0
            s2 = 2.0 * (phase2 % 1.0) - 1.0
            raw = 0.5 * (s1 + s2)
        elif wtype == "bass":
            sub = math.sin(two_pi * phase1)
            saw = 2.0 * (phase1 % 1.0) - 1.0
            raw = 0.55 * sub + 0.45 * saw
        else:  # saw
            raw = 2.0 * (phase1 % 1.0) - 1.0

        lp = lp + alpha * (raw - lp)
        out[i] = lp * g
        phase1 += inc1
        phase2 += inc2
    return out


def synth_drum(kind: str = "kick", sr: int = 44100, vel: float = 0.9) -> List[float]:
    k = str(kind or "kick").lower()
    two_pi = 2.0 * math.pi
    if k == "kick":
        dur = 0.28
        n = int(dur * sr)
        out = [0.0] * n
        phase = 0.0
        for i in range(n):
            t = i / sr
            f = 48.0 + 115.0 * math.exp(-t * 28.0)
            phase += f / sr
            amp = math.exp(-t * 11.5) * vel
            out[i] = math.tanh(1.5 * math.sin(two_pi * phase)) * amp
        return out
    if k == "snare":
        dur = 0.22
        n = int(dur * sr)
        out = [0.0] * n
        phase = 0.0
        for i in range(n):
            t = i / sr
            phase += 185.0 / sr
            tone = math.sin(two_pi * phase) * math.exp(-t * 22.0) * 0.45
            noise = random.uniform(-1.0, 1.0) * math.exp(-t * 16.0) * 0.65
            out[i] = (tone + noise) * vel
        return out
    if k in ("hihat", "openhat"):
        dur = 0.30 if k == "openhat" else 0.08
        decay = 11.0 if k == "openhat" else 48.0
        n = int(dur * sr)
        out = [0.0] * n
        prev = 0.0
        for i in range(n):
            t = i / sr
            nz = random.uniform(-1.0, 1.0)
            hp = nz - 0.88 * prev
            prev = nz
            out[i] = hp * math.exp(-t * decay) * vel * 0.55
        return out
    if k == "clap":
        dur = 0.20
        n = int(dur * sr)
        out = [0.0] * n
        for i in range(n):
            t = i / sr
            burst = 1.0 if (t < 0.012 or 0.018 < t < 0.028 or 0.034 < t < 0.044) else 0.35
            out[i] = random.uniform(-1.0, 1.0) * burst * math.exp(-t * 18.0) * vel * 0.7
        return out
    # tom / rim
    dur = 0.24
    n = int(dur * sr)
    out = [0.0] * n
    base_f = 320.0 if k == "rim" else 110.0
    phase = 0.0
    for i in range(n):
        t = i / sr
        f = base_f * (1.0 + 0.5 * math.exp(-t * 24.0))
        phase += f / sr
        out[i] = math.sin(two_pi * phase) * math.exp(-t * (28.0 if k == "rim" else 12.0)) * vel
    return out


def synth_sfx(kind: str = "coin", sr: int = 44100, vel: float = 0.85) -> List[float]:
    k = str(kind or "coin").lower()
    two_pi = 2.0 * math.pi
    if k == "coin":
        return synth_note(987.77, 0.08, sr, "square", (0.002, 0.02, 0.8, 0.02), vel, 0.65) + \
               synth_note(1318.51, 0.22, sr, "square", (0.002, 0.04, 0.6, 0.12), vel, 0.65)
    if k == "laser":
        dur = 0.24
        n = int(dur * sr)
        out = [0.0] * n
        phase = 0.0
        for i in range(n):
            t = i / sr
            f = 1200.0 * math.exp(-t * 10.0) + 120.0
            phase += f / sr
            out[i] = (2.0 * (phase % 1.0) - 1.0) * math.exp(-t * 9.0) * vel * 0.7
        return out
    if k == "explosion":
        dur = 0.75
        n = int(dur * sr)
        out = [0.0] * n
        lp = 0.0
        for i in range(n):
            t = i / sr
            nz = random.uniform(-1.0, 1.0)
            lp = lp + 0.12 * (nz - lp)
            out[i] = lp * math.exp(-t * 4.5) * vel * 1.1
        return out
    if k == "powerup":
        notes = [523.25, 659.25, 783.99, 1046.50]
        res: List[float] = []
        for f in notes:
            res.extend(synth_note(f, 0.09, sr, "saw", (0.004, 0.02, 0.7, 0.03), vel, 0.6))
        return res
    # hit / default
    return synth_drum("kick", sr, vel)


class AudioMixer:
    """Multi-track sequencer that renders directly to a 16-bit WAV file."""

    def __init__(self, bpm: float = 120.0, sr: int = 44100):
        self.bpm = max(20.0, float(bpm))
        self.sr = int(sr)
        self.events: List[Tuple[int, List[float]]] = []

    def _beat_to_sample(self, beat: float) -> int:
        return max(0, int(round((float(beat) * 60.0 / self.bpm) * self.sr)))

    def _beats_to_sec(self, beats: float) -> float:
        return max(0.02, float(beats) * 60.0 / self.bpm)

    def add_note(
        self,
        note: Union[str, int],
        beat: float,
        beats: float = 1.0,
        wave: str = "saw",
        vel: float = 0.75,
        env: Tuple[float, float, float, float] = (0.01, 0.08, 0.7, 0.12),
        cutoff: float = 0.45,
        detune: float = 0.004,
    ) -> None:
        freq = note_to_freq(note)
        dur = self._beats_to_sec(beats)
        samples = synth_note(freq, dur, self.sr, wave, env, vel, cutoff, detune)
        self.events.append((self._beat_to_sample(beat), samples))

    def add_chord(
        self,
        root: Union[str, int],
        quality: str = "maj",
        beat: float = 0.0,
        beats: float = 2.0,
        wave: str = "pad",
        vel: float = 0.45,
        env: Tuple[float, float, float, float] = (0.05, 0.15, 0.75, 0.25),
        cutoff: float = 0.35,
    ) -> None:
        notes = chord_notes(root, quality)
        per_vel = vel / max(1.0, math.sqrt(len(notes)))
        for m in notes:
            self.add_note(m, beat, beats, wave=wave, vel=per_vel, env=env, cutoff=cutoff)

    def add_drum(self, kind: str, beat: float, vel: float = 0.85) -> None:
        samples = synth_drum(kind, self.sr, vel)
        self.events.append((self._beat_to_sample(beat), samples))

    def add_sfx(self, kind: str, beat: float = 0.0, vel: float = 0.85) -> None:
        samples = synth_sfx(kind, self.sr, vel)
        self.events.append((self._beat_to_sample(beat), samples))

    def render_wav(self, out_path: str) -> str:
        if not self.events:
            total = self.sr
            buf = [0.0] * total
        else:
            total = max(start + len(s) for start, s in self.events) + int(0.1 * self.sr)
            buf = [0.0] * total
            for start, samples in self.events:
                for i, v in enumerate(samples):
                    buf[start + i] += v

        peak = max((abs(x) for x in buf), default=1.0)
        scale = 0.88 / max(1e-6, peak) if peak > 0 else 1.0
        pcm = bytearray(len(buf) * 2)
        for i, v in enumerate(buf):
            # Soft saturation + 16-bit signed PCM
            clipped = math.tanh(v * scale * 1.15) * 32760.0
            struct.pack_into("<h", pcm, i * 2, int(max(-32767, min(32767, clipped))))

        parent = os.path.dirname(os.path.abspath(out_path))
        if parent:
            os.makedirs(parent, exist_ok=True)
        with wave.open(out_path, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(self.sr)
            wf.writeframes(bytes(pcm))

        dur_sec = len(buf) / self.sr
        print(f"[audio_kit] Rendered WAV: {out_path} ({dur_sec:.2f}s, {self.sr}Hz, {len(self.events)} events)")
        return out_path


def _vlq(n: int) -> bytes:
    """Encode an integer as MIDI Variable-Length Quantity."""
    n = max(0, int(n))
    out = [n & 0x7F]
    n >>= 7
    while n:
        out.append((n & 0x7F) | 0x80)
        n >>= 7
    return bytes(reversed(out))


class MidiWriter:
    """Pure-Python standard SMF Type-1 MIDI file exporter."""

    def __init__(self, bpm: float = 120.0, ticks_per_beat: int = 480):
        self.bpm = max(20.0, float(bpm))
        self.tpb = int(ticks_per_beat)
        self.tracks: List[dict] = []

    def add_track(self, name: str = "Track", program: int = 0, channel: int = 0) -> int:
        idx = len(self.tracks)
        self.tracks.append({
            "name": str(name),
            "program": max(0, min(127, int(program))),
            "channel": max(0, min(15, int(channel))),
            "events": [],
        })
        return idx

    def add_note(
        self,
        track_idx: int,
        note: Union[str, int],
        beat: float,
        beats: float = 1.0,
        velocity: int = 96,
    ) -> None:
        tr = self.tracks[track_idx]
        ch = tr["channel"]
        midi_num = note_to_midi(note)
        vel = max(1, min(127, int(velocity)))
        t_on = max(0, int(round(float(beat) * self.tpb)))
        t_off = max(t_on + 1, int(round((float(beat) + float(beats)) * self.tpb)))
        tr["events"].append((t_on, 1, bytes([0x90 | ch, midi_num, vel])))
        tr["events"].append((t_off, 0, bytes([0x80 | ch, midi_num, 0])))

    def add_chord(
        self,
        track_idx: int,
        root: Union[str, int],
        quality: str = "maj",
        beat: float = 0.0,
        beats: float = 2.0,
        velocity: int = 84,
    ) -> None:
        for m in chord_notes(root, quality):
            self.add_note(track_idx, m, beat, beats, velocity)

    def save(self, out_path: str) -> str:
        tempo_us = max(1, int(round(60_000_000 / self.bpm)))
        chunks: List[bytes] = []

        # Track 0: tempo meta track
        t0 = bytearray()
        t0 += _vlq(0) + b"\xFF\x51\x03" + tempo_us.to_bytes(3, "big")
        t0 += _vlq(0) + b"\xFF\x2F\x00"
        chunks.append(b"MTrk" + struct.pack(">I", len(t0)) + bytes(t0))

        for tr in self.tracks:
            body = bytearray()
            name_bytes = tr["name"].encode("utf-8", "ignore")[:60]
            body += _vlq(0) + b"\xFF\x03" + _vlq(len(name_bytes)) + name_bytes
            if tr["channel"] != 9:
                body += _vlq(0) + bytes([0xC0 | tr["channel"], tr["program"]])
            evs = sorted(tr["events"], key=lambda x: (x[0], x[1]))
            prev_t = 0
            for t, _, msg in evs:
                body += _vlq(t - prev_t) + msg
                prev_t = t
            body += _vlq(0) + b"\xFF\x2F\x00"
            chunks.append(b"MTrk" + struct.pack(">I", len(body)) + bytes(body))

        header = b"MThd" + struct.pack(">IHHH", 6, 1, len(chunks), self.tpb)
        parent = os.path.dirname(os.path.abspath(out_path))
        if parent:
            os.makedirs(parent, exist_ok=True)
        with open(out_path, "wb") as f:
            f.write(header + b"".join(chunks))

        print(f"[audio_kit] Saved MIDI: {out_path} ({len(self.tracks)} tracks, {self.bpm} BPM)")
        return out_path
