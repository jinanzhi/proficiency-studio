# 音频合成与 MIDI 编曲指南 (`audio_kit`)

当用户需要生成**背景音乐、电子配乐、游戏音效（WAV）**或**多轨编曲工程（MIDI `.mid`）**时，在 `run_python` 中直接 `import audio_kit` 使用（纯 Python 标准库实现，零额外依赖）：

## 1. 合成可直接试听的 `.wav` 音乐与音效 (`AudioMixer`)
```python
from audio_kit import AudioMixer

mix = AudioMixer(bpm=124)

# 1) 铺和弦垫底（支持 maj/min/7/maj7/min7/sus2/sus4/add9）
mix.add_chord("A3", "min7", beat=0, beats=4, wave="pad", vel=0.45)
mix.add_chord("F3", "maj7", beat=4, beats=4, wave="pad", vel=0.45)

# 2) 低音 Bass（wave="bass" 自带次低音 + 锯齿滤波）
for b, n in [(0, "A2"), (2, "A2"), (4, "F2"), (6, "F2")]:
    mix.add_note(n, beat=b, beats=1.5, wave="bass", vel=0.7, cutoff=0.32)

# 3) 主旋律（支持 saw / square / triangle / sine / fm / pluck）
for b, n in [(0, "E5"), (1, "C5"), (2, "B4"), (2.5, "A4"), (4, "C5")]:
    mix.add_note(n, beat=b, beats=0.75, wave="pluck", vel=0.8)

# 4) 鼓组（kick / snare / hihat / openhat / clap / rim / tom）
for b in range(8):
    mix.add_drum("kick", beat=b)
    mix.add_drum("hihat", beat=b + 0.5, vel=0.5)
    if b % 2 == 1:
        mix.add_drum("snare", beat=b, vel=0.75)

mix.render_wav("synthwave_demo.wav")
```

- 游戏常用独立音效：`mix.add_sfx("coin" | "laser" | "explosion" | "powerup" | "hit", beat=0)`。
- 音阶工具：`scale_notes("C4", mode="pentatonic", octaves=2)`（支持 `major` / `minor` / `pentatonic` / `blues` / `dorian` / `japanese`）。

## 2. 导出多轨 `.mid` 编曲文件 (`MidiWriter`)
```python
from audio_kit import MidiWriter

mw = MidiWriter(bpm=120)
piano = mw.add_track("Piano", program=0, channel=0)
bass = mw.add_track("SynthBass", program=38, channel=1)
drums = mw.add_track("Drums", program=0, channel=9)  # channel=9 为标准 GM 鼓组

mw.add_chord(piano, "C4", "maj7", beat=0, beats=4, velocity=80)
mw.add_note(bass, "C2", beat=0, beats=2, velocity=100)
mw.add_note(drums, 36, beat=0, beats=0.5, velocity=110)  # 36=Kick, 38=Snare, 42=Closed Hat
mw.save("arrangement.mid")
```

## 3. 网页 / 小游戏内嵌音效要点
写 ```html 交互游戏时，用 `Web Audio API`（`AudioContext`）即可零依赖发声，但**必须在用户首次点击或按键事件里调用 `audioCtx.resume()`**，否则会被浏览器静音策略拦截。
