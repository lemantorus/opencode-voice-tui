// TinyASR runtime manager for the OpenCode TUI plugin.
//
// Uses Node/Bun built-ins (available inside the OpenCode CLI process):
//  - finds or bootstraps a Python 3.12+ interpreter with the `tinyasr` package
//    (prefers a uv-managed venv inside ~/.local/share/opencode-voice-tui),
//  - keeps one persistent Python worker alive with the en-ru-uk model loaded,
//  - sends base64 WAV audio to it and returns transcripts with word timestamps.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { HELPER_SOURCE } from "./helper.ts";

export const MODEL_ID = "en-ru-uk";
const TINYASR_SPEC = "tinyasr>=0.2.0,<0.3.0";

export class VoiceError extends Error {
  code: string;
  constructor(message: string, code = "voice") {
    super(message);
    this.name = "VoiceError";
    this.code = code;
  }
}

export function errorText(error: any): string {
  if (!error) return "Unknown error";
  if (typeof error === "string") return error;
  if (error.message) return String(error.message);
  return String(error);
}

function clip(text: any, max: number): string {
  const s = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

interface RunResult {
  ok: boolean;
  code: number | null;
  signal?: string | null;
  stdout: string;
  stderr: string;
  error?: string;
  timedOut: boolean;
}

export function runProcess(program: string, args: string[], timeoutMs = 30000, extraEnv?: Record<string, string>): Promise<RunResult> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let done = false;
    let timedOut = false;
    let timer: any = null;
    let child: any = null;
    const finish = (result: RunResult) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };
    try {
      child = spawn(program, args, {
        env: { ...process.env, ...(extraEnv || {}) },
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error: any) {
      finish({ ok: false, code: null, stdout, stderr, error: String(error?.message || error), timedOut: false });
      return;
    }
    if (child.stdout) child.stdout.on("data", (d: any) => (stdout += d.toString()));
    if (child.stderr) child.stderr.on("data", (d: any) => (stderr += d.toString()));
    child.on("error", (error: any) => {
      finish({ ok: false, code: null, stdout, stderr, error: String(error?.message || error), timedOut });
    });
    child.on("close", (code: number | null, signal: string | null) => {
      finish({ ok: code === 0 && !timedOut, code, signal, stdout, stderr, timedOut });
    });
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
      }, timeoutMs);
      if (typeof timer.unref === "function") timer.unref();
    }
  });
}

interface ReadyWaiter {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timer: any;
  settled: boolean;
}

export class TinyAsrEngine {
  status: any;
  onStatus: (status: any) => void;
  dataDir: string;
  platform: string;
  options: Record<string, any>;
  model: string;
  threads: number;
  child: any = null;
  ready = false;
  disposed = false;
  buffer = "";
  stderrTail = "";
  nextId = 1;
  pending: Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer: any }> = new Map();
  streamListeners: Map<number, (event: any) => void> = new Map();
  readyWaiter: ReadyWaiter | null = null;
  starting: Promise<void> | null = null;
  generation = 0;

  constructor(env: { dataDir: string; options?: Record<string, any>; onStatus?: (status: any) => void; platform?: string }) {
    this.dataDir = env.dataDir;
    this.options = env.options || {};
    this.onStatus = typeof env.onStatus === "function" ? env.onStatus : () => {};
    const p = env.platform || (process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux");
    this.platform = p;
    this.model = typeof this.options.model === "string" && this.options.model.trim() ? this.options.model.trim() : MODEL_ID;
    const t = Number(this.options.threads);
    this.threads = Number.isFinite(t) && t > 0 ? Math.max(1, Math.min(16, Math.floor(t))) : 0;
    this.status = {
      stage: "idle",
      error: "",
      detail: "",
      model: this.model,
      languages: [] as string[],
      python: "",
      pythonVersion: "",
      package: "",
      log: "",
    };
  }

  isReady(): boolean {
    return Boolean(this.ready && this.child && this.child.exitCode === null && !this.child.killed);
  }

  _update(patch: Record<string, any>) {
    Object.assign(this.status, patch || {});
    try {
      this.onStatus(this.status);
    } catch {
      // ignore host callback errors
    }
  }

  _shortOut(res: RunResult | null | undefined): string {
    if (!res) return "";
    const bits: string[] = [];
    if (res.error) bits.push(String(res.error));
    if (res.stderr) bits.push(String(res.stderr));
    if (!bits.length && res.stdout) bits.push(String(res.stdout));
    return clip(bits.join(" "), 400);
  }

  _venvPaths(): { dir: string; py: string } {
    const dir = path.join(this.dataDir, "venv");
    const py = this.platform === "windows" ? path.join(dir, "Scripts", "python.exe") : path.join(dir, "bin", "python");
    return { dir, py };
  }

  async _tryInterpreter(program: string, args: string[] = []): Promise<{ ok: boolean; detail?: string }> {
    try {
      const res = await runProcess(program, [...args, "-c", "import tinyasr; print('voice-tinyasr-ok')"], 25000);
      if (res.ok && String(res.stdout || "").includes("voice-tinyasr-ok")) return { ok: true };
      return { ok: false, detail: this._shortOut(res) || "import tinyasr failed" };
    } catch (error: any) {
      return { ok: false, detail: errorText(error) };
    }
  }

  async _findInterpreter(): Promise<any> {
    const venv = this._venvPaths();
    const configured =
      typeof this.options.pythonBinary === "string" && this.options.pythonBinary.trim()
        ? this.options.pythonBinary.trim()
        : "";
    const candidates: { program: string; args: string[] }[] = [];
    if (configured) candidates.push({ program: configured, args: [] });
    candidates.push({ program: venv.py, args: [] });
    if (this.platform === "windows") {
      candidates.push({ program: "python", args: [] });
      candidates.push({ program: "py", args: ["-3"] });
    } else {
      candidates.push({ program: "python3", args: [] });
      candidates.push({ program: "python", args: [] });
    }
    const notes: string[] = [];
    for (const candidate of candidates) {
      const checked = await this._tryInterpreter(candidate.program, candidate.args);
      if (checked.ok) return { ok: true, program: candidate.program, args: candidate.args };
      notes.push(`${candidate.program}: ${checked.detail}`);
    }
    return { ok: false, notes };
  }

  async _runShell(command: string, timeoutMs = 12000): Promise<RunResult> {
    if (this.platform === "windows") {
      return await runProcess("cmd", ["/d", "/s", "/c", command], timeoutMs);
    }
    return await runProcess("bash", ["-lc", command], timeoutMs);
  }

  async _findOnPath(command: string): Promise<string> {
    const probe =
      this.platform === "windows"
        ? `where ${command}`
        : `command -v ${command} || true; for p in "$HOME/.local/bin/${command}" "$HOME/.cargo/bin/${command}" "/opt/homebrew/bin/${command}" "/usr/local/bin/${command}"; do [ -x "$p" ] && echo "$p"; done`;
    let res: RunResult | null = null;
    try {
      res = await this._runShell(probe, 12000);
    } catch {
      return "";
    }
    if (!res || !res.ok) return "";
    const lines = String(res.stdout || "")
      .trim()
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    return lines.length ? lines[lines.length - 1] : "";
  }

  async _bootstrapViaUv(): Promise<any> {
    const uv = await this._findOnPath("uv");
    if (!uv) return { ok: false, detail: "uv not found on PATH" };
    const venv = this._venvPaths();
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      this._update({ stage: "installing", detail: "Creating Python 3.12 environment with uv…" });
      const make = await runProcess(uv, ["venv", "--python", "3.12", venv.dir], 240000);
      if (!make.ok) return { ok: false, detail: `uv venv failed: ${this._shortOut(make) || "unknown error"}` };
      this._update({ stage: "installing", detail: "Installing tinyasr package…" });
      const install = await runProcess(uv, ["pip", "install", "--python", venv.py, "--only-binary=:all:", TINYASR_SPEC], 360000);
      if (!install.ok) return { ok: false, detail: `uv pip install failed: ${this._shortOut(install) || "unknown error"}` };
      const verified = await this._tryInterpreter(venv.py, []);
      if (!verified.ok) return { ok: false, detail: `venv created but import failed: ${verified.detail}` };
      return { ok: true, program: venv.py, args: [] };
    } catch (error: any) {
      return { ok: false, detail: errorText(error) };
    }
  }

  async _findSystemPython(): Promise<any> {
    const names = this.platform === "windows" ? ["python", "py"] : ["python3.12", "python3", "python"];
    const tried: string[] = [];
    for (const name of names) {
      const args = name === "py" ? ["-3", "-c", "import sys; print(sys.version_info[0]); print(sys.version_info[1])"] : ["-c", "import sys; print(sys.version_info[0]); print(sys.version_info[1])"];
      const res = await runProcess(name, args, 12000).catch((error: any) => ({
        ok: false, code: null, stdout: "", stderr: "", error: errorText(error), timedOut: false,
      }) as RunResult);
      if (!res.ok) {
        tried.push(`${name}: ${this._shortOut(res) || "not runnable"}`);
        continue;
      }
      const lines = String(res.stdout || "").trim().split(/\r?\n/).map((v) => v.trim());
      const major = Number(lines[0]);
      const minor = Number(lines[1]);
      if (major === 3 && minor >= 12) return { ok: true, program: name, prefix: name === "py" ? ["-3"] : [] };
      tried.push(`${name}: Python ${lines[0]}.${lines[1]} (need 3.12+)`);
    }
    return { ok: false, detail: tried.join("; ") || "no python found" };
  }

  async _bootstrapViaVenv(): Promise<any> {
    const sys = await this._findSystemPython();
    if (!sys.ok) return { ok: false, detail: `No Python 3.12+ found (${sys.detail})` };
    const venv = this._venvPaths();
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      this._update({ stage: "installing", detail: `Creating Python environment with ${sys.program}…` });
      const make = await runProcess(sys.program, [...(sys.prefix || []), "-m", "venv", "--clear", venv.dir], 180000);
      if (!make.ok) return { ok: false, detail: `venv creation failed: ${this._shortOut(make) || "unknown error"}` };
      this._update({ stage: "installing", detail: "Installing tinyasr package…" });
      const install = await runProcess(venv.py, ["-m", "pip", "install", "--only-binary=:all:", TINYASR_SPEC], 360000);
      if (!install.ok) return { ok: false, detail: `pip install failed: ${this._shortOut(install) || "unknown error"}` };
      const verified = await this._tryInterpreter(venv.py, []);
      if (!verified.ok) return { ok: false, detail: `venv created but import failed: ${verified.detail}` };
      return { ok: true, program: venv.py, args: [] };
    } catch (error: any) {
      return { ok: false, detail: errorText(error) };
    }
  }

  async _prepareInterpreter(): Promise<any> {
    this._update({ stage: "checking", error: "", detail: "Looking for TinyASR runtime…" });
    const found = await this._findInterpreter();
    if (found.ok) return found;
    const failures: string[] = [];
    if (Array.isArray(found.notes) && found.notes.length) failures.push(found.notes.slice(0, 2).join(" | "));
    const uv = await this._bootstrapViaUv();
    if (uv.ok) return uv;
    failures.push(uv.detail);
    const py = await this._bootstrapViaVenv();
    if (py.ok) return py;
    failures.push(py.detail);
    throw new VoiceError(
      "Could not prepare TinyASR. Install uv (https://docs.astral.sh/uv/) or Python 3.12+, or set `pythonBinary` in the plugin options. " +
        failures.filter(Boolean).join(" · "),
      "bootstrap_failed",
    );
  }

  _settleReady(ok: boolean, value: any) {
    const waiter = this.readyWaiter;
    if (!waiter || waiter.settled) return;
    waiter.settled = true;
    this.readyWaiter = null;
    if (waiter.timer) {
      try {
        clearTimeout(waiter.timer);
      } catch {
        // ignore
      }
    }
    if (ok) waiter.resolve(value);
    else waiter.reject(value instanceof Error ? value : new VoiceError(String(value || "TinyASR failed to start")));
  }

  _failAll(error: Error) {
    for (const [, entry] of this.pending) {
      if (entry.timer) {
        try {
          clearTimeout(entry.timer);
        } catch {
          // ignore
        }
      }
      entry.reject(error);
    }
    this.pending.clear();
    this.streamListeners.clear();
  }

  _onStdout(text: string) {
    this.buffer += text;
    const lines = this.buffer.split("\n");
    this.buffer = lines.pop() || "";
    for (const rawLine of lines) {
      const line = rawLine.replace(/\r$/, "").trim();
      if (!line) continue;
      let message: any;
      try {
        message = JSON.parse(line);
      } catch {
        this.stderrTail = (this.stderrTail + line + "\n").slice(-4000);
        continue;
      }
      this._onMessage(message);
    }
  }

  _onStderr(text: string) {
    this.stderrTail = (this.stderrTail + text).slice(-4000);
  }

  _onMessage(message: any) {
    if (!message || typeof message !== "object") return;
    if (message.type === "stream") {
      const id = Number(message.stream);
      const listener = this.streamListeners.get(id);
      if (listener) {
        try {
          listener(message);
        } catch {
          // ignore listener errors
        }
      }
      return;
    }
    if (message.type === "status") {
      if (message.stage === "loading_model") {
        this._update({
          stage: "loading_model",
          detail: `Loading TinyASR model ${message.model || this.model}…`,
          model: message.model || this.model,
        });
      }
      return;
    }
    if (message.type === "ready") {
      this.ready = true;
      this._update({
        stage: "ready",
        error: "",
        detail: "",
        model: message.model || this.model,
        languages: Array.isArray(message.languages) ? message.languages.map(String) : [],
        installedPacks: Array.isArray(message.installed) ? message.installed.map(String) : this.status.installedPacks || [],
        pythonVersion: message.python ? String(message.python) : this.status.pythonVersion,
        package: message.tinyasr_version ? String(message.tinyasr_version) : this.status.package,
      });
      this._settleReady(true, message);
      return;
    }
    if (message.type === "fatal") {
      const error = new VoiceError(String(message.error || "TinyASR failed to start"), "worker_fatal");
      this._update({ stage: "error", error: error.message });
      this._settleReady(false, error);
      return;
    }
    if (message.type === "error") {
      this._update({ log: clip(String(message.error || ""), 300) });
      return;
    }
    if (message.id != null) {
      const entry = this.pending.get(message.id);
      if (!entry) return;
      this.pending.delete(message.id);
      if (entry.timer) {
        try {
          clearTimeout(entry.timer);
        } catch {
          // ignore
        }
      }
      if (message.ok) entry.resolve(message.result || {});
      else entry.reject(new VoiceError(String(message.error || "TinyASR request failed")));
    }
  }

  _onExit(code: number | null, signal: string | null, child: any, spawnError?: string) {
    if (this.child !== child) return;
    this.child = null;
    this.ready = false;
    this.buffer = "";
    const bits: string[] = [];
    if (spawnError) bits.push(spawnError);
    if (typeof code === "number") bits.push(`exit code ${code}`);
    if (signal) bits.push(`signal ${signal}`);
    if (this.stderrTail.trim()) bits.push(clip(this.stderrTail.trim().split(/\r?\n/).slice(-2).join(" "), 260));
    const error = new VoiceError("TinyASR helper stopped" + (bits.length ? `: ${bits.join("; ")}` : ""), "worker_exit");
    this._settleReady(false, error);
    this._failAll(error);
    if (!this.disposed) this._update({ stage: "error", error: error.message });
  }

  async _startWorker(python: any, gen: number) {
    this._update({ stage: "starting", error: "", detail: "Starting TinyASR worker…" });
    const workerEnv: Record<string, string> = {
      ...process.env,
      PYTHONUNBUFFERED: "1",
      PYTHONIOENCODING: "utf-8",
      HF_HUB_DISABLE_TELEMETRY: "1",
      VOICE_TINYASR_MODEL: this.model,
      VOICE_MODEL_DIR: this.dataDir.replace(/[\\/]+$/, "") + "/models",
    };
    if (this.threads > 0) workerEnv.VOICE_TINYASR_THREADS = String(this.threads);
    else delete workerEnv.VOICE_TINYASR_THREADS;
    const child = spawn(python.program, [...(python.args || []), "-u", "-c", HELPER_SOURCE], {
      env: workerEnv,
      stdio: ["pipe", "pipe", "pipe"],
    });
    if (child.stdin) child.stdin.on("error", () => {});
    if (gen !== this.generation || this.disposed) {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
      throw new VoiceError("Preparation was cancelled.", "cancelled");
    }
    this.child = child;
    this.ready = false;
    this.buffer = "";
    this.stderrTail = "";
    this._update({ python: python.program });
    if (child.stdout) child.stdout.on("data", (d: any) => this._onStdout(d.toString()));
    if (child.stderr) child.stderr.on("data", (d: any) => this._onStderr(d.toString()));
    child.on("error", (err: any) => this._onExit(null, null, child, String(err?.message || err)));
    child.on("close", (code: number | null, signal: string | null) => this._onExit(code, signal, child));

    const readyPromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const error = new VoiceError("Timed out while loading TinyASR (model download can take a while).", "startup_timeout");
        this._settleReady(false, error);
        this.stopWorker("TinyASR startup timed out.");
      }, 600000);
      if (typeof timer.unref === "function") timer.unref();
      this.readyWaiter = { resolve, reject, timer, settled: false };
    });
    try {
      await readyPromise;
    } catch (error) {
      if (this.child === child) this.stopWorker("TinyASR failed to start.");
      throw error;
    }
    if (gen !== this.generation || this.disposed) {
      this.stopWorker("Preparation was cancelled.");
      throw new VoiceError("Preparation was cancelled.", "cancelled");
    }
    if (this.child !== child) throw new VoiceError("TinyASR worker exited during startup.", "worker_exit");
  }

  async _prepare(gen: number) {
    const python = await this._prepareInterpreter();
    if (gen !== this.generation || this.disposed) throw new VoiceError("Preparation was cancelled.", "cancelled");
    await this._startWorker(python, gen);
  }

  async prepare(): Promise<void> {
    if (this.disposed) throw new VoiceError("Voice engine is disposed.");
    if (this.isReady()) return;
    if (this.starting) return this.starting;
    const gen = this.generation;
    const run = this._prepare(gen)
      .catch((error: any) => {
        if (gen === this.generation && !this.disposed) {
          this._update({ stage: "error", error: errorText(error) });
        }
        throw error;
      })
      .finally(() => {
        if (this.starting === run) this.starting = null;
      });
    this.starting = run;
    return run;
  }

  stopWorker(reason?: string) {
    const child = this.child;
    this.child = null;
    this.ready = false;
    this.buffer = "";
    this.stderrTail = "";
    const error = new VoiceError(reason || "TinyASR stopped.", "stopped");
    this._settleReady(false, error);
    this._failAll(error);
    if (child) {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
    }
  }

  reset() {
    this.generation += 1;
    this.starting = null;
    this.stopWorker("TinyASR reset.");
    if (!this.disposed) {
      this._update({ stage: "idle", error: "", detail: "", languages: [], python: "", pythonVersion: "" });
    }
  }

  async transcribe(filePath: string, language: string, languages?: string[]) {
    return await this._requestTranscribe({ path: filePath }, language, languages);
  }

  async transcribeBase64(audioBase64: string, language: string, languages?: string[]) {
    return await this._requestTranscribe({ audio_b64: audioBase64 }, language, languages);
  }

  async _requestTranscribe(fields: Record<string, any>, language: string, languages?: string[]): Promise<any> {
    const allowed = Array.isArray(languages) && languages.length ? languages : undefined;
    return await this._request("transcribe", Object.assign({ language, languages: allowed }, fields));
  }

  async _request(op: string, fields: Record<string, any>, timeoutMs = 600000): Promise<any> {
    await this.prepare();
    if (!this.isReady()) throw new VoiceError("TinyASR is not ready.", "not_ready");
    const child = this.child;
    const stdin = child?.stdin;
    if (!stdin || stdin.destroyed) throw new VoiceError("TinyASR helper is not running.", "worker_not_running");
    const id = this.nextId++;
    const payload = JSON.stringify(Object.assign({ id, op }, fields)) + "\n";
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        const error = new VoiceError("TinyASR request timed out.", "timeout");
        this.stopWorker("TinyASR request timed out.");
        reject(error);
      }, timeoutMs);
      if (typeof timer.unref === "function") timer.unref();
      this.pending.set(id, { resolve, reject, timer });
      let written = false;
      try {
        written = stdin.write(payload);
      } catch {
        written = false;
      }
      if (!written) {
        const usable = !stdin.destroyed && !stdin.writableEnded;
        if (!usable) {
          this.pending.delete(id);
          try {
            clearTimeout(timer);
          } catch {
            // ignore
          }
          reject(new VoiceError("Could not send data to the TinyASR helper.", "worker_write"));
        }
      }
    });
  }

  async startStream(language: string, languages: any[], onEvent?: (event: any) => void): Promise<{ id: number; pack: string; languages: string[] }> {
    const result = await this._request("stream_start", { language, languages }, 600000);
    const id = Number(result?.stream);
    if (!Number.isFinite(id)) throw new VoiceError("TinyASR streaming did not start.", "stream_start");
    if (typeof onEvent === "function") this.streamListeners.set(id, onEvent);
    return {
      id,
      pack: String(result?.pack || ""),
      languages: Array.isArray(result?.languages) ? result.languages.map(String) : [],
    };
  }

  streamPush(id: number, pcm: Buffer): boolean {
    const child = this.child;
    const stdin = child?.stdin;
    if (!this.isReady() || !stdin || stdin.destroyed || stdin.writableEnded || !pcm || !pcm.length) return false;
    try {
      stdin.write(JSON.stringify({ op: "stream_push", stream: id, audio_b64: pcm.toString("base64") }) + "\n");
      return true;
    } catch {
      return false;
    }
  }

  async finishStream(id: number): Promise<any> {
    try {
      return await this._request("stream_finish", { stream: id }, 600000);
    } finally {
      this.streamListeners.delete(id);
    }
  }

  cancelStream(id: number) {
    this.streamListeners.delete(id);
    const stdin = this.child?.stdin;
    if (!stdin || stdin.destroyed || stdin.writableEnded) return;
    try {
      stdin.write(JSON.stringify({ op: "stream_cancel", stream: id }) + "\n");
    } catch {
      // ignore
    }
  }

  dispose() {
    this.disposed = true;
    this.generation += 1;
    this.starting = null;
    this.stopWorker("Plugin stopped.");
  }
}
