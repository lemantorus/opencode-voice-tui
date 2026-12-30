# OpenCode Voice TUI

Local speech-to-text dictation for **OpenCode TUI**, powered by [TinyASR](https://github.com/dkaraush/tinyasr).

Press **Alt+M** (or run `/voice`), speak, press **Alt+M** again — the transcribed text lands directly in the active prompt. No cloud, no API keys, no audio leaves your machine.

- **Local TinyASR** — quantized int4 model, CPU only, ~30× realtime on a laptop CPU.
- **Languages** — English (US), Русский and optionally Українська from the `en-ru-uk` TinyASR model. English and Russian are enabled by default; Ukrainian is off by default and can be turned on with `/voice-languages`.
- **Works in the prompt** — inserts text as a paste at the cursor; works on the home/new-session screen and inside sessions.
- **Survives OpenCode updates** — a normal OpenCode TUI plugin (`./tui` export, `@opencode/plugin/tui` API). No patching of OpenCode.
- **Self-contained runtime** — on first run creates an isolated Python 3.12 environment in `~/.local/share/opencode-voice-tui` and installs `tinyasr` there. No global `pip install`, no files written to your project.
- **Live status** — footer status shows `voice · EN` when ready, `● REC` while recording and `voice …` while transcribing.

## Install

### From GitHub (after publishing this repository)

```sh
opencode plugin add github:<your-user>/opencode-voice-tui
```

A plugin configured in `opencode.json(c)` that exposes a TUI part is loaded automatically by the CLI.

### Or point `cli.json` at the folder

```jsonc
// ~/.config/opencode/cli.json
{
  "plugins": ["/absolute/path/to/opencode-voice-tui"]
}
```

Local clones discovered under `~/.config/opencode/plugins/` work too. If you want plugin options:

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

- OpenCode CLI/TUI `2.5+` (tested on `2.5.1`).
- A working microphone and one of:
  - **Linux:** `parec` (PulseAudio/PipeWire; package `pulseaudio-utils`), `arecord` (ALSA; `alsa-utils`) or `ffmpeg` with PulseAudio input;
  - **macOS:** `ffmpeg` (AVFoundation input `:0`) or `sox`; grant microphone access to your terminal;
  - **Windows:** microphone recording is not implemented in this version (the plugin will show a clear error).
- Network access on first run (downloads `tinyasr` and the ~33 MB `en-ru-uk` model).
- Either [`uv`](https://docs.astral.sh/uv/) (recommended) or Python 3.12+ with `venv`/`pip`. `uv` is searched in `PATH`, `~/.local/bin`, `~/.cargo/bin`, `/opt/homebrew/bin` and `/usr/local/bin`.

First-time preparation usually takes 10–60 seconds; later starts take about a second. The footer changes to `voice · EN` (or `voice · RU`) once TinyASR is ready.

## Use

| Action | How |
|---|---|
| Start / stop dictation | `Alt+M`, `/voice`, or palette command **Voice: Start / stop dictation** |
| Choose active language | `/voice-language` or palette command **Voice: Select language** |
| Enable / disable languages | `/voice-languages` or palette command **Voice: Configure languages** |
| Prepare / retry TinyASR | Palette command **Voice: Prepare TinyASR** |

While recording the footer status shows `● REC` (red) and a short toast reminds you to press `Alt+M` again. While transcribing it shows `voice …`. When done, the text is inserted at the cursor in the prompt. If insertion is unavailable, the transcript opens in an alert dialog.

### Languages

Defaults: `English (US)` and `Русский` enabled, active language chosen from `LANG`/`LC_ALL` (Russian locale → Русский, otherwise English). `Українська` is available but disabled by default. Use `/voice-languages` to toggle languages; at least one must stay enabled. Enabled languages and the active language are persisted through OpenCode's plugin storage and synchronized across TUI instances.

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

- Microphone audio is recorded locally by `parec`/`arecord`/`ffmpeg`/`sox`, converted to a 16 kHz mono WAV, sent as base64 to a local Python child process over stdin, written to a temporary file there, transcribed and deleted immediately. Nothing is uploaded.
- Network is used only to install `tinyasr` dependencies and download the TinyASR model on first run.
- The plugin writes nothing into your project workspace.

## How it works

- **`src/tui.tsx`** — `@opencode/plugin/tui` entry (`./tui` export):
  - `context.keymap.layer` commands (`voice-tui.toggle` bound to `alt+m`, `/voice`, `/voice-language`, `/voice-languages`, prepare),
  - footer slots `prompt.footer.status` and `home.footer.status` with reactive status,
  - prompt insertion via OpenTUI's `renderer.keyInput.processPaste` (emits a normal paste event to the focused editor),
  - settings/state via `context.storage.store` and `context.storage.memory`.
- **`src/engine.ts`** — TinyASR runtime manager: finds/bootstraps Python with `tinyasr`, keeps one worker process alive with the model loaded, sends base64 WAV audio, parses JSON responses.
- **`src/recorder.ts`** — cross-platform microphone recorder wrapper (raw 16 kHz mono PCM → WAV header).
- **`src/helper.ts`** — embedded Python worker source (line-delimited JSON, text + word timestamps).
- **`package.json`** — package with `./tui` export.

Tested on Linux with OpenCode CLI/TUI `2.5.1` (Bun runtime, OpenTUI). macOS capture (`ffmpeg`/`sox`) is implemented but was not tested in this environment; Windows microphone capture is not implemented.

## Development

No build step (the host transpiles TSX). Try it locally:

```sh
opencode plugin add /absolute/path/to/opencode-voice-tui
# or add the absolute path to ~/.config/opencode/cli.json "plugins"
opencode
```

The plugin's own runtime errors are shown as toasts; OpenCode logs live in `~/.local/share/opencode/log/opencode.log` (or `$XDG_DATA_HOME/opencode/log/opencode.log`).

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Microphone error: parec exited right after starting` | No sound server connection. Check PulseAudio/PipeWire is running; try `arecord`/`ffmpeg`, or install `pulseaudio-utils`. |
| `No microphone recorder available` | Install `parec`/`arecord`/`ffmpeg` (Linux) or `ffmpeg`/`sox` (macOS). |
| `Could not prepare TinyASR…` | Install `uv` (`curl -LsSf https://astral.sh/uv/install.sh \| sh`) or Python 3.12+. Run **Voice: Prepare TinyASR** again. |
| `voice !` in footer | TinyASR failed to start; run **Voice: Prepare TinyASR** to retry and watch the toast for details. |
| `Alt+M` does nothing | Some terminals/tmux swallow `Alt`; use `/voice` or the command palette command instead. |
| Language missing | Run `/voice-languages` and enable it. |

## Credits & license

- Plugin: MIT (see [`LICENSE`](LICENSE)).
- [TinyASR](https://github.com/dkaraush/tinyasr) by dkaraush / Telegram Messenger — Apache-2.0.
- `tinyasr` Python bindings by yshalsager — GPL-3.0-or-later (installed separately at runtime, not bundled).
- [OpenCode](https://opencode.ai) plugin API / OpenTUI.
