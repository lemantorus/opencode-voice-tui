# OpenCode Voice TUI

[![GitHub](https://img.shields.io/github/license/lemantorus/opencode-voice-tui)](LICENSE)
[![OpenCode TUI](https://img.shields.io/badge/OpenCode%20TUI-2.5%2B-blue)](https://opencode.ai)

Local speech-to-text dictation for **OpenCode TUI**, powered by [TinyASR](https://github.com/dkaraush/tinyasr).

Press **Alt+M** (or run `/voice`), speak, press **Alt+M** again — the transcribed text lands directly in the active prompt. The shortcut is configurable via `/voice-shortcut` (Alt+M, Alt+V, Alt+Space, Ctrl+M, Ctrl+Shift+M, Ctrl+Alt+M). A compact `🎙 AUTO` status pill sits in the prompt footer; while recording it turns into a live animated dotted waveform with an elapsed timer. No cloud, no API keys, no audio leaves your machine.

![OpenCode TUI with voice status in the prompt footer](docs/screenshots/tui-idle.png)

![OpenCode TUI recording with animated waveform and timer](docs/screenshots/tui-recording.png)

![Transcribed text inserted into the prompt](docs/screenshots/tui-transcript.png)

## Features

- **Toggle dictation** — `Alt+M` by default, `/voice`, or palette command **Voice: Start / stop dictation**. Use `/voice-shortcut` (palette **Voice: Set keyboard shortcut**) to pick another key combination; the choice is persisted in plugin storage and rebinds the global layer.
- **Streaming into the prompt** — while recording, PCM chunks are streamed to the TinyASR helper (`Model.stream()`). Committed phrases appear directly in the prompt input as you speak (draft hypotheses are not painted, so words/languages do not flicker); on stop the final transcript replaces the live preview, preserving any prefix text already in the prompt. Multiple enabled packs fall back to batch transcription after stop. The helper is capped at 4 CPU threads by default to keep the TUI responsive.
- **Live animated waveform** — the prompt footer status switches from `🎙 EN` to an animated braille dotted waveform with elapsed timer while recording, then an animated wave while transcribing.
- **Insert at cursor** — transcribed text is delivered to the focused prompt as a paste event, on the home/new-session screen and inside sessions.
- **Local TinyASR** — quantized int4 `en-ru-uk` model, CPU only, ~30× realtime on a laptop CPU. No GPU required.
- **73 languages & mixed speech** — all 38 TinyASR model packs are selectable; add/remove languages via `/voice-languages` (with search), active language via `/voice-language`. English and Russian are enabled by default. The default active mode is **Auto (detect)**: each recording is transcribed in every enabled language and Russian + English words are merged by timestamps, so mixed Russian/English speech works in one clip. You can pin one language if you prefer.
  - `/voice-language` — pick Auto (detect), English, Русский or another enabled language.
  - `/voice-languages` — toggle which languages are enabled.
  - `/voice-shortcut` — choose a different keyboard shortcut for start/stop.
  - `/voice` — start/stop recording.
- **Self-contained runtime** — first run creates an isolated Python 3.12 environment in `~/.local/share/opencode-voice-tui`, installs `tinyasr` there and downloads the ~33 MB model. No global `pip install`, no files written to your project.
- **Survives OpenCode updates** — a normal OpenCode TUI plugin (`./tui` export, `@opencode/plugin/tui`, OpenTUI `renderer.keyInput.processPaste`). No patching of OpenCode.

> Desktop note: the [OpenCode Voice Desktop](https://github.com/lemantorus/opencode-voice-desktop) plugin puts a minimalist mic icon in the composer toolbar with both **hold-to-talk** and **click-to-toggle** modes plus the mobile-style recording bar. A terminal has no pointer press/release, so this TUI plugin uses toggle mode via `Alt+M` / `/voice`.

## Install

### From GitHub

```sh
opencode plugin add github:lemantorus/opencode-voice-tui
```

A plugin configured in `opencode.json(c)` that exposes a TUI part is loaded automatically by the CLI.

### Or add the folder to `cli.json`

```jsonc
// ~/.config/opencode/cli.json
{
  "plugins": ["/absolute/path/to/opencode-voice-tui"]
}
```

With options:

```jsonc
// ~/.config/opencode/cli.json
{
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-voice-tui",
      "options": {
        "threads": 4,
        "pythonBinary": "/path/to/python"
      }
    }
  ]
}
```

### Requirements

- OpenCode CLI/TUI `2.5+` (tested on `2.5.1`; latest is `2.7.0`).
- A working microphone and one recorder:
  - **Linux:** `parec` (PulseAudio/PipeWire; package `pulseaudio-utils`), `arecord` (ALSA; `alsa-utils`) or `ffmpeg` with PulseAudio input;
  - **macOS:** `ffmpeg` (AVFoundation input `:0`) or `sox`; grant microphone access to your terminal;
  - **Windows:** microphone recording is not implemented in this version (the plugin shows a clear error).
- Network access on first run (downloads `tinyasr` and the `en-ru-uk` model, ~33 MB).
- Either [`uv`](https://docs.astral.sh/uv/) (recommended) or Python 3.12+ with `venv`/`pip`. `uv` is searched in `PATH`, `~/.local/bin`, `~/.cargo/bin`, `/opt/homebrew/bin` and `/usr/local/bin`.

First-time preparation takes 10–60 seconds; later starts take about a second. The footer switches from `🎙 …` to `🎙 AUTO` (or `🎙 EN` / `🎙 RU` when a single language is pinned) once TinyASR is ready.

## Use

| Action | How |
|---|---|
| Start / stop dictation | `Alt+M` (configurable), `/voice`, or palette **Voice: Start / stop dictation** |
| Change shortcut | `/voice-shortcut` or palette **Voice: Set keyboard shortcut** |
| Choose active language | `/voice-language` or palette **Voice: Select language** |
| Enable / disable languages | `/voice-languages` or palette **Voice: Configure languages** |
| Prepare / retry TinyASR | Palette **Voice: Prepare TinyASR** |

While recording the footer shows an animated braille waveform in red with an elapsed timer and a toast reminds you to press `Alt+M` again. While transcribing it shows an animated wave in yellow. When done, the text is inserted at the cursor in the prompt. If insertion is unavailable, the transcript opens in an alert dialog.

### Languages

Defaults: `English (US)` and `Русский` enabled; active language **Auto (detect)** when more than one language is enabled (existing single-language settings are migrated to Auto). Any of the other 73 catalog languages can be added with `/voice-languages`; missing model packs download on first use. In Auto mode every enabled language is tried and native-script words are merged by timestamp, so Russian and English can be mixed inside one recording; pure Russian or pure English clips return the clean result from that language. Use `/voice-languages` to toggle languages; at least one must stay enabled. Enabled languages and the active language are persisted through OpenCode's plugin storage and synchronised across TUI instances.

## Configuration (optional)

| Option | Default | Meaning |
|---|---|---|
| `threads` | `4` | TinyASR CPU threads (1–16). |
| `pythonBinary` | auto | Explicit Python 3.12+ interpreter that already has `tinyasr` installed. Falls back to the managed environment if it fails. |
| `model` | `en-ru-uk` | TinyASR model pack. The UI language list is built for `en-ru-uk` (`en`, `ru`, `uk`). |

Managed files:

```text
~/.local/share/opencode-voice-tui/venv/    # isolated Python + tinyasr
~/.cache/tinyasr/                           # TinyASR model cache
```

## Privacy

- Microphone audio is recorded locally by `parec`/`arecord`/`ffmpeg`/`sox`, converted to 16 kHz mono WAV in memory, sent as base64 to a local Python child process over stdin, written to a temporary file there, transcribed and deleted immediately. Nothing is uploaded.
- Network is used only to install `tinyasr` dependencies and download the TinyASR model on first run.
- The plugin writes nothing into your project workspace.

## How it works

- **`src/tui.tsx`** — `@opencode/plugin/tui` entry (`./tui` export):
  - `context.keymap.layer` with `voice-tui.toggle` (bound to the configurable shortcut, default `alt+m`, `/voice`), `voice-tui.language`, `voice-tui.languages`, `voice-tui.shortcut`, `voice-tui.prepare`,
  - `prompt.footer.status` slot rendering a reactive status component with the animated braille waveform and timer,
  - prompt insertion via OpenTUI's `renderer.keyInput.processPaste` (emits a normal paste event to the focused editor),
  - settings/state via `context.storage.store` and `context.storage.memory`.
- **`src/engine.ts`** — TinyASR runtime manager: finds or bootstraps Python with `tinyasr`, keeps one worker process alive with the model loaded, sends base64 WAV audio, parses JSON responses.
- **`src/recorder.ts`** — recorder wrapper (raw 16 kHz mono PCM → WAV header).
- **`src/helper.ts`** — embedded Python worker source (line-delimited JSON, text + word timestamps; Auto mode merges Russian/English native-script words by timestamp).
- **`docs/screenshots/`** — real terminal screenshots captured from OpenCode TUI with the plugin.

Tested on Linux with OpenCode CLI/TUI `2.5.1` (Bun runtime, OpenTUI). macOS capture (`ffmpeg`/`sox`) is implemented but was not tested in this environment; Windows microphone capture is not implemented.

## Development

No build step (the host transpiles TSX). Try it locally:

```sh
opencode plugin add /absolute/path/to/opencode-voice-tui
# or add the absolute path to ~/.config/opencode/cli.json "plugins"
opencode
```

Plugin runtime errors are shown as toasts; OpenCode logs live in `~/.local/share/opencode/log/opencode.log` (or `$XDG_DATA_HOME/opencode/log/opencode.log`).

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Microphone error: parec exited right after starting` | No sound server connection. Check PulseAudio/PipeWire is running; try `arecord`/`ffmpeg`, or install `pulseaudio-utils`. |
| `No microphone recorder available` | Install `parec`/`arecord`/`ffmpeg` (Linux) or `ffmpeg`/`sox` (macOS). |
| `Could not prepare TinyASR…` | Install `uv` (`curl -LsSf https://astral.sh/uv/install.sh \| sh`) or Python 3.12+. Run **Voice: Prepare TinyASR** again. |
| `🎙 !` in footer / no ready status | TinyASR failed to start; run **Voice: Prepare TinyASR** and watch the toast for details. |
| `Alt+M` does nothing | Some terminals/tmux swallow `Alt`; run `/voice-shortcut` to pick another binding, or use `/voice` / the command palette. |
| Language missing | Run `/voice-languages` and enable it. |

## Credits & license

- Plugin: MIT (see [`LICENSE`](LICENSE)).
- [TinyASR](https://github.com/dkaraush/tinyasr) by dkaraush / Telegram Messenger — Apache-2.0.
- `tinyasr` Python bindings by yshalsager — GPL-3.0-or-later (installed separately at runtime, not bundled).
- [OpenCode](https://opencode.ai) plugin API / OpenTUI.
