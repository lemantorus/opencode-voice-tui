// Cross-platform microphone recording for the OpenCode TUI plugin.
//
// The OpenCode TUI has no built-in microphone API, so the plugin spawns a small OS recorder
// that streams raw 16 kHz mono signed 16-bit PCM to stdout:
//   Linux:  parec (PulseAudio/PipeWire) -> arecord (ALSA) -> ffmpeg (PulseAudio)
//   macOS:  ffmpeg (avfoundation :0) -> sox
// The helper wraps the PCM in a WAV header before sending it to TinyASR.

import { spawn } from "node:child_process";
import { runProcess, VoiceError } from "./engine.ts";

export interface RecorderSpec {
  program: string;
  args: string[];
  label: string;
}

async function commandExists(program: string, platform: string): Promise<boolean> {
  try {
    if (platform === "windows") {
      const res = await runProcess("where", [program], 8000);
      return Boolean(res.ok && String(res.stdout || "").trim());
    }
    const res = await runProcess("bash", ["-lc", `command -v ${program} || true`], 8000);
    return Boolean(res.ok && String(res.stdout || "").trim());
  } catch {
    return false;
  }
}

export async function findRecorder(platform: string): Promise<RecorderSpec | null> {
  const candidates: RecorderSpec[] =
    platform === "linux"
      ? [
          { program: "parec", args: ["--format=s16le", "--rate=16000", "--channels=1", "--latency-msec=100"], label: "parec" },
          { program: "arecord", args: ["-q", "-t", "raw", "-f", "S16_LE", "-r", "16000", "-c", "1"], label: "arecord" },
          {
            program: "ffmpeg",
            args: ["-hide_banner", "-loglevel", "error", "-f", "pulse", "-i", "default", "-ar", "16000", "-ac", "1", "-f", "s16le", "-"],
            label: "ffmpeg(pulse)",
          },
        ]
      : platform === "macos"
        ? [
            {
              program: "ffmpeg",
              args: ["-hide_banner", "-loglevel", "error", "-f", "avfoundation", "-i", ":0", "-ar", "16000", "-ac", "1", "-f", "s16le", "-"],
              label: "ffmpeg(avfoundation)",
            },
            { program: "sox", args: ["-q", "-d", "-r", "16000", "-c", "1", "-t", "raw", "-"], label: "sox" },
          ]
        : [];
  for (const candidate of candidates) {
    if (await commandExists(candidate.program, platform)) return candidate;
  }
  return null;
}

export class MicrophoneRecorder {
  platform: string;
  onUnexpectedExit?: (message: string) => void;
  onPCM?: (chunk: Buffer) => void;
  child: any = null;
  spec: RecorderSpec | null = null;
  chunks: Buffer[] = [];
  stderrTail = "";
  stopping = false;
  cancelled = false;
  stopResolve: ((pcm: Buffer) => void) | null = null;

  constructor(options: { platform: string; onUnexpectedExit?: (message: string) => void; onPCM?: (chunk: Buffer) => void }) {
    this.platform = options.platform;
    this.onUnexpectedExit = options.onUnexpectedExit;
    this.onPCM = options.onPCM;
  }

  get recording(): boolean {
    return Boolean(this.child);
  }

  async start(): Promise<void> {
    if (this.child) return;
    const spec = await findRecorder(this.platform);
    if (!spec) {
      const hint =
        this.platform === "linux"
          ? "Install pulseaudio-utils (parec), alsa-utils (arecord) or ffmpeg."
          : this.platform === "macos"
            ? "Install ffmpeg or sox and allow microphone access for Terminal/OpenCode."
            : "Automatic microphone recording is supported on Linux and macOS in this version.";
      throw new VoiceError(`No microphone recorder available. ${hint}`, "no_recorder");
    }
    this.spec = spec;
    this.chunks = [];
    this.stderrTail = "";
    this.stopping = false;
    this.cancelled = false;

    const child = spawn(spec.program, spec.args, { env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    this.child = child;
    if (child.stdout) {
      child.stdout.on("data", (chunk: any) => {
        if (this.child !== child) return;
        const buf = Buffer.from(chunk);
        this.chunks.push(buf);
        if (this.onPCM) {
          try {
            this.onPCM(buf);
          } catch {
            // ignore listener errors
          }
        }
      });
    }
    if (child.stderr) {
      child.stderr.on("data", (chunk: any) => {
        this.stderrTail = (this.stderrTail + chunk.toString()).slice(-2000);
      });
    }
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new VoiceError(`Recorder ${spec.program} did not start.`, "recorder_start"));
      }, 2000);
      if (typeof timer.unref === "function") timer.unref();
      child.once("spawn", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      });
      child.once("error", (error: any) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.child === child) this.child = null;
        reject(new VoiceError(`Could not start ${spec.program}: ${error?.message || error}`, "recorder_spawn"));
      });
      child.once("exit", (code: number | null, signal: string | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const detail = this.stderrTail.trim().split(/\r?\n/).slice(-2).join(" ").slice(0, 240);
        reject(
          new VoiceError(
            `${spec.program} exited immediately (${code != null ? `code ${code}` : signal || "unknown"})${detail ? `: ${detail}` : ""}`,
            "recorder_exit",
          ),
        );
      });
    });

    // Catch recorders that start and immediately fail (e.g. no sound server).
    await new Promise((r) => setTimeout(r, 140));
    if (this.child === child && child.exitCode !== null) {
      const detail = this.stderrTail.trim().split(/\r?\n/).slice(-2).join(" ").slice(0, 240);
      this.child = null;
      throw new VoiceError(`${spec.program} exited right after starting${detail ? `: ${detail}` : ""}`, "recorder_exit");
    }

    child.on("close", (code: number | null, signal: string | null) => {
      if (this.child !== child) {
        // After stop()/cancel() detached it; nothing more to do.
        return;
      }
      this.child = null;
      const pcm = Buffer.concat(this.chunks);
      this.chunks = [];
      const stopping = this.stopping;
      this.stopping = false;
      if (stopping && this.stopResolve) {
        const resolve = this.stopResolve;
        this.stopResolve = null;
        resolve(pcm);
        return;
      }
      if (!this.cancelled) {
        const detail = this.stderrTail.trim().split(/\r?\n/).slice(-2).join(" ").slice(0, 240);
        this.onUnexpectedExit?.(
          `${this.spec?.label || "Recorder"} stopped (${code != null ? `code ${code}` : signal || "unknown"})${detail ? `: ${detail}` : ""}`,
        );
      }
    });
  }

  async stop(): Promise<Buffer> {
    const child = this.child;
    if (!child) return Buffer.alloc(0);
    this.stopping = true;
    return await new Promise<Buffer>((resolve) => {
      let finished = false;
      const finish = (pcm: Buffer) => {
        if (finished) return;
        finished = true;
        clearTimeout(forceTimer);
        clearTimeout(hardTimer);
        this.stopResolve = null;
        if (this.child === child) this.child = null;
        resolve(pcm);
      };
      const hardTimer = setTimeout(() => {
        if (finished) return;
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
        const pcm = Buffer.concat(this.chunks);
        this.chunks = [];
        finish(pcm);
      }, 2600);
      const forceTimer = setTimeout(() => {
        try {
          if (child.exitCode === null) child.kill("SIGKILL");
        } catch {
          // ignore
        }
      }, 1100);
      this.stopResolve = (pcm: Buffer) => finish(pcm);
      try {
        child.kill("SIGINT");
      } catch {
        try {
          child.kill("SIGTERM");
        } catch {
          // ignore
        }
      }
    });
  }

  async stopWithFallback(): Promise<Buffer> {
    try {
      return await this.stop();
    } catch {
      const pcm = Buffer.concat(this.chunks);
      this.chunks = [];
      return pcm;
    }
  }

  cancel() {
    const child = this.child;
    this.child = null;
    this.cancelled = true;
    this.stopping = false;
    this.chunks = [];
    if (child) {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
    }
  }
}

export function pcmToWav(pcm: Buffer, sampleRate = 16000, channels = 1): Buffer {
  const bitsPerSample = 16;
  const blockAlign = (channels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
