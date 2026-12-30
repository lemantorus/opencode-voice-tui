// Voice Input (TinyASR) — TUI plugin for OpenCode.
//
// Press Alt+M (or run /voice, or pick "Voice: Start / stop dictation" in the command
// palette) to record from the microphone; press again to stop. The recording is
// transcribed locally by TinyASR (en-ru-uk) and inserted into the active prompt via
// OpenTUI's paste event. Language selection and language enable/disable are available
// as palette / slash commands. No OpenCode internals are patched.

import { Plugin } from "@opencode/plugin/tui";
import os from "node:os";
import path from "node:path";
import { TinyAsrEngine, MODEL_ID, errorText } from "./engine.ts";
import { MicrophoneRecorder, pcmToWav } from "./recorder.ts";
import { LANGUAGES as CATALOG_LANGUAGES, languageByCode } from "./languages.ts";

const LANGUAGES = CATALOG_LANGUAGES.map((l) => ({
  code: l.code,
  label: l.label,
  short: l.code.toUpperCase(),
  native: l.label,
  pack: l.pack,
}));
const AUTO_LANGUAGE = { code: "auto", label: "Auto (detect)", short: "AUTO", native: "Auto" };
const DEFAULT_ENABLED = ["en", "ru"];
const DEFAULT_SHORTCUT = "alt+m";
const SHORTCUTS = [
  { value: "alt+m", label: "Alt+M" },
  { value: "alt+v", label: "Alt+V" },
  { value: "alt+space", label: "Alt+Space" },
  { value: "ctrl+m", label: "Ctrl+M" },
  { value: "ctrl+shift+m", label: "Ctrl+Shift+M" },
  { value: "ctrl+alt+m", label: "Ctrl+Alt+M" },
];
const MAX_RECORD_MS = 300000;

const MESSAGES: Record<string, Record<string, string>> = {
  en: {
    statusVoice: "voice",
    statusRec: "● REC",
    statusTranscribing: "voice …",
    statusError: "voice !",
    statusPreparing: "voice …",
    recording: "Recording… press {{key}} to stop",
    recordingStopped: "Recorder stopped: {{error}}",
    recorderError: "Microphone error: {{error}}",
    noSpeech: "No speech detected.",
    transcribeError: "Transcription failed: {{error}}",
    insertFailed: "Could not insert text into the prompt.",
    autoLanguage: "Auto (detect)",
    transcriptTitle: "Voice transcription",
    languageSet: "Voice language: {{language}}",
    chooseLanguage: "Voice language",
    active: "active",
    configureTitle: "Voice languages — select to toggle, Esc when done",
    configurePlaceholder: "Toggle a language",
    keepOne: "Keep at least one language enabled.",
    languagesSaved: "Voice languages saved.",
    group: "Voice",
    cmdToggle: "Voice: Start / stop dictation",
    cmdToggleDesc: "Record from the microphone with local TinyASR and insert the text into the prompt",
    cmdLanguage: "Voice: Select language",
    cmdLanguages: "Voice: Configure languages",
    cmdPrepare: "Voice: Prepare TinyASR",
    cmdShortcut: "Voice: Set keyboard shortcut",
    cmdShortcutDesc: "Choose the key combination that starts and stops dictation",
    chooseShortcut: "Voice shortcut — press Enter to bind",
    shortcutSet: "Voice shortcut: {{key}}",
    activeShortcut: "current",
    preparing: "Preparing TinyASR runtime…",
    prepared: "TinyASR is ready.",
    prepareFailed: "TinyASR preparation failed: {{error}}",
    engineError: "TinyASR error: {{error}}",
  },
  ru: {
    statusVoice: "голос",
    statusRec: "● ЗАП",
    statusTranscribing: "голос …",
    statusError: "голос !",
    statusPreparing: "голос …",
    recording: "Запись… нажмите {{key}} для остановки",
    recordingStopped: "Запись остановлена: {{error}}",
    recorderError: "Ошибка микрофона: {{error}}",
    noSpeech: "Речь не распознана.",
    transcribeError: "Ошибка распознавания: {{error}}",
    insertFailed: "Не удалось вставить текст в промпт.",
    autoLanguage: "Авто (EN + RU)",
    transcriptTitle: "Голосовая расшифровка",
    languageSet: "Язык голоса: {{language}}",
    chooseLanguage: "Язык голоса",
    active: "активный",
    configureTitle: "Языки голоса — выберите для переключения, Esc — готово",
    configurePlaceholder: "Переключить язык",
    keepOne: "Оставьте включённым хотя бы один язык.",
    languagesSaved: "Языки голоса сохранены.",
    group: "Голос",
    cmdToggle: "Голос: начать / остановить диктовку",
    cmdToggleDesc: "Записать речь с микрофона через локальный TinyASR и вставить текст в промпт",
    cmdLanguage: "Голос: выбрать язык",
    cmdLanguages: "Голос: настроить языки",
    cmdPrepare: "Голос: подготовить TinyASR",
    cmdShortcut: "Голос: назначить горячую клавишу",
    cmdShortcutDesc: "Выбрать комбинацию для запуска и остановки диктовки",
    chooseShortcut: "Горячая клавиша голоса — нажмите Enter",
    shortcutSet: "Горячая клавиша голоса: {{key}}",
    activeShortcut: "текущая",
    preparing: "Подготовка окружения TinyASR…",
    prepared: "TinyASR готов.",
    prepareFailed: "Не удалось подготовить TinyASR: {{error}}",
    engineError: "Ошибка TinyASR: {{error}}",
  },
};

const BRAILLE_BITS = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
];

function waveformText(phase: number, mode: string, cells: number): string {
  const count = Math.max(4, cells || 12);
  const rows = 4;
  const speed = mode === "transcribing" ? 1.55 : 1.0;
  const t = phase * 0.43 * speed;
  const energy = mode === "transcribing" ? 0.62 : 0.5;
  let out = "";
  for (let c = 0; c < count; c++) {
    let mask = 0;
    for (let col = 0; col < 2; col++) {
      const x = (c * 2 + col + 0.5) / (count * 2);
      const env = Math.pow(Math.sin(Math.PI * x), 0.65);
      const w =
        Math.sin(x * 7.4 - t * 2.0) * 1.1 +
        Math.sin(x * 3.1 + t * 1.15 + 0.6) * 0.62 +
        Math.sin(x * 12.5 + t * 0.7) * 0.18;
      const y = 1.5 + env * energy * 2.0 * w;
      const r0 = Math.max(0, Math.min(rows - 1, Math.round(y)));
      mask |= BRAILLE_BITS[r0][col];
      if (env > 0.55 && (mode === "transcribing" || Math.abs(w) > 0.55)) {
        const r1 = Math.max(0, Math.min(rows - 1, r0 + (w >= 0 ? -1 : 1)));
        if (r1 !== r0) mask |= BRAILLE_BITS[r1][col];
      }
    }
    out += String.fromCharCode(0x2800 + mask);
  }
  return out;
}

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(Number(ms || 0) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function languageInfo(code: string) {
  if (code === "auto") return AUTO_LANGUAGE;
  const entry = languageByCode(code) || CATALOG_LANGUAGES[0];
  return { code: entry.code, label: entry.label, short: entry.code.toUpperCase(), native: entry.label, pack: entry.pack };
}

function detectUiLocale(): string {
  const raw = String(process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || "en").toLowerCase();
  return raw.startsWith("ru") ? "ru" : "en";
}

function interpolate(text: string, vars?: Record<string, any>): string {
  if (!vars) return text;
  return text.replace(/\{\{(\w+)\}\}/g, (_m, key) => String(vars[key] ?? ""));
}

function resolveDataDir(): string {
  const xdg = process.env.XDG_DATA_HOME;
  if (xdg) return path.join(xdg, "opencode-voice-tui");
  return path.join(os.homedir(), ".local", "share", "opencode-voice-tui");
}

export default Plugin.define({
  id: "voice-tui",
  async setup(context: any) {
    const uiLocale = detectUiLocale();
    const t = (key: string, vars?: Record<string, any>) => interpolate(MESSAGES[uiLocale]?.[key] || MESSAGES.en[key] || key, vars);
    const platform =
      process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux";
    const preferred = uiLocale === "ru" ? "ru" : "en";

    // Persisted settings (synced across TUI instances).
    const [settings, updateSettings] = context.storage.store("settings", {
      initial: { active: "auto", enabled: [...DEFAULT_ENABLED], shortcut: DEFAULT_SHORTCUT, v: 3 },
    });

    function shortcutBind(): string {
      const value = String((settings as any).shortcut || DEFAULT_SHORTCUT);
      return SHORTCUTS.some((s) => s.value === value) ? value : DEFAULT_SHORTCUT;
    }
    function shortcutLabel(): string {
      const bind = shortcutBind();
      return SHORTCUTS.find((s) => s.value === bind)?.label || bind;
    }

    function enabledCodes(): string[] {
      const raw = Array.isArray(settings.enabled) ? settings.enabled : [];
      return LANGUAGES.map((l) => l.code).filter((code) => raw.includes(code));
    }

    // Normalize loaded settings once; migrate old single-language defaults to Auto.
    {
      const codes = enabledCodes();
      const valid = codes.length ? codes : [...DEFAULT_ENABLED];
      const migrating = !(settings as any).v || Number((settings as any).v) < 2;
      let active = settings.active;
      if (migrating && valid.length > 1) active = "auto";
      else if (active !== "auto" && !valid.includes(active)) active = valid.length > 1 ? "auto" : valid[0];
      else if (active === "auto" && valid.length < 2) active = valid[0];
      const shortcut = SHORTCUTS.some((s) => s.value === (settings as any).shortcut) ? (settings as any).shortcut : DEFAULT_SHORTCUT;
      if (migrating || !codes.length || active !== settings.active || valid.join(",") !== codes.join(",") || (settings as any).shortcut !== shortcut || (settings as any).v !== 3) {
        await updateSettings((draft: any) => {
          draft.enabled = valid;
          draft.active = active;
          draft.shortcut = shortcut;
          draft.v = 3;
        });
      }
    }

    // Ephemeral UI state, reactive through the Solid-backed memory store.
    const [state, setState] = context.storage.memory("state", {
      initial: {
        recording: false,
        transcribing: false,
        engineStage: "checking",
        engineError: "",
        engineDetail: "",
        model: MODEL_ID,
        pythonVersion: "",
        tick: 0,
        recordStartedAt: 0,
      },
    });

    let waveTimer: any = null;
    function ensureWaveTimer() {
      if (waveTimer) return;
      waveTimer = setInterval(() => {
        if (!state.recording && !state.transcribing) {
          clearInterval(waveTimer);
          waveTimer = null;
          return;
        }
        setState((s: any) => {
          s.tick = (Number(s.tick) || 0) + 1;
        });
      }, 90);
      if (waveTimer && typeof waveTimer.unref === "function") waveTimer.unref();
    }
    function stopWaveTimer() {
      if (waveTimer) {
        clearInterval(waveTimer);
        waveTimer = null;
      }
    }

    function showToast(message: string, variant = "info", duration = 3000) {
      try {
        context.ui.toast.show({ title: "Voice", message, variant, duration });
      } catch {
        // ignore toast failures
      }
    }

    const engine = new TinyAsrEngine({
      dataDir: resolveDataDir(),
      options: context.options || {},
      onStatus: (status: any) => {
        setState((s: any) => {
          s.engineStage = status.stage;
          s.engineError = status.error || "";
          s.engineDetail = status.detail || "";
          s.model = status.model || MODEL_ID;
          s.pythonVersion = status.pythonVersion || "";
        });
      },
    });

    let readyNotified = false;
    function prepareEngine(notify = false) {
      if (engine.disposed) return;
      engine
        .prepare()
        .then(() => {
          if (notify) showToast(t("prepared"), "success", 2200);
          else if (!readyNotified) readyNotified = true;
        })
        .catch((error: any) => {
          if (notify) showToast(t("prepareFailed", { error: errorText(error) }), "error", 8000);
        });
    }

    function insertIntoPrompt(text: string): boolean {
      try {
        const keyInput = (context.renderer as any)?.keyInput;
        if (keyInput && typeof keyInput.processPaste === "function") {
          keyInput.processPaste(new TextEncoder().encode(text));
          return true;
        }
      } catch {
        // fall through
      }
      return false;
    }

    function promptEditor(): any {
      try {
        return (context.renderer as any)?.currentFocusedEditor || null;
      } catch {
        return null;
      }
    }

    function readPromptText(): string | null {
      const editor = promptEditor();
      if (editor && typeof editor.plainText === "string") return editor.plainText;
      return null;
    }

    function writePromptText(text: string): boolean {
      const editor = promptEditor();
      if (!editor || typeof editor.setText !== "function") return false;
      try {
        editor.setText(text);
        if (typeof editor.gotoBufferEnd === "function") editor.gotoBufferEnd();
        return true;
      } catch {
        return false;
      }
    }

    function composePrompt(base: string, addition: string): string {
      const clean = String(addition || "").trim();
      if (!clean) return base;
      if (!base) return clean;
      return base.replace(/\s+$/, "") + " " + clean;
    }

    let promptBase: string | null = null;
    let promptDirty = false;
    let promptWritten = "";

    function resetPromptTracking() {
      promptBase = null;
      promptDirty = false;
      promptWritten = "";
    }

    function setPromptLive(text: string) {
      if (promptBase === null) {
        promptBase = readPromptText();
        if (promptBase === null) return;
      }
      const next = composePrompt(promptBase, text);
      if (next === promptWritten) return;
      if (writePromptText(next)) {
        promptWritten = next;
        promptDirty = true;
      }
    }

    function restorePromptBase() {
      if (promptDirty && promptBase !== null) writePromptText(promptBase);
      promptDirty = false;
      promptWritten = "";
    }

    function placeFinalTranscript(text: string): boolean {
      const clean = String(text || "").trim();
      if (!clean) {
        restorePromptBase();
        return true;
      }
      if (promptBase === null) promptBase = readPromptText();
      const base = promptBase;
      if (base === null) {
        if (promptDirty) restorePromptBase();
        return insertIntoPrompt(clean);
      }
      if (writePromptText(composePrompt(base, clean))) {
        promptDirty = false;
        promptWritten = "";
        promptBase = null;
        return true;
      }
      if (promptDirty) restorePromptBase();
      promptBase = null;
      return insertIntoPrompt(clean);
    }

    let autoStopTimer: any = null;
    let streamToken = 0;
    let streamEnabled = false;
    let streamId: number | null = null;
    let streamStartPromise: Promise<number | null> | null = null;
    let streamPending: Buffer[] = [];
    let streamError = false;

    function enabledEntries() {
      return enabledCodes().map((c) => {
        const info = languageByCode(c);
        return { code: c, pack: info ? info.pack : "en-ru-uk" };
      });
    }

    async function startStreaming(token: number, language: string, entries: any[]): Promise<number | null> {
      try {
        await engine.prepare();
        if (streamToken !== token || !streamEnabled) return null;
        const started = await engine.startStream(language, entries, (ev: any) => {
          if (streamToken !== token) return;
          if (ev.event === "error") {
            streamError = true;
            return;
          }
          if (ev.event === "commit") {
            setPromptLive(String(ev.text || ""));
          }
        });
        if (streamToken !== token || !streamEnabled) {
          engine.cancelStream(started.id);
          return null;
        }
        streamId = started.id;
        const queued = streamPending;
        streamPending = [];
        for (const chunk of queued) engine.streamPush(streamId, chunk);
        return streamId;
      } catch {
        streamError = true;
        streamPending = [];
        return null;
      }
    }

    function dropStreaming() {
      streamToken += 1;
      streamEnabled = false;
      streamPending = [];
      streamError = false;
      if (streamId != null) {
        try {
          engine.cancelStream(streamId);
        } catch {
          // ignore
        }
      }
      streamId = null;
      streamStartPromise = null;
    }

    const recorder = new MicrophoneRecorder({
      platform,
      onUnexpectedExit: (message: string) => {
        if (!state.recording) return;
        if (autoStopTimer) {
          clearTimeout(autoStopTimer);
          autoStopTimer = null;
        }
        restorePromptBase();
        resetPromptTracking();
        dropStreaming();
        setState((s: any) => {
          s.recording = false;
        });
        stopWaveTimer();
        showToast(t("recordingStopped", { error: message }), "error", 7000);
      },
      onPCM: (chunk: Buffer) => {
        if (streamId != null) {
          engine.streamPush(streamId, chunk);
        } else if (streamEnabled && !streamError) {
          streamPending.push(chunk);
          let bytes = 0;
          for (const buffered of streamPending) bytes += buffered.length;
          while (bytes > 8 * 1024 * 1024 && streamPending.length > 1) {
            const dropped = streamPending.shift();
            bytes -= dropped ? dropped.length : 0;
          }
        }
      },
    });

    async function stopAndTranscribe() {
      if (!state.recording && !recorder.recording) return;
      if (autoStopTimer) {
        clearTimeout(autoStopTimer);
        autoStopTimer = null;
      }
      setState((s: any) => {
        s.recording = false;
        s.transcribing = true;
      });
      ensureWaveTimer();
      let pcm: Buffer;
      try {
        pcm = await recorder.stopWithFallback();
      } catch (error: any) {
        restorePromptBase();
        resetPromptTracking();
        dropStreaming();
        setState((s: any) => {
          s.transcribing = false;
        });
        stopWaveTimer();
        showToast(t("recorderError", { error: errorText(error) }), "error", 7000);
        return;
      }

      const sid = streamId;
      const pendingStart = streamStartPromise;
      const hadStreamError = streamError;
      streamId = null;
      streamStartPromise = null;
      streamEnabled = false;
      streamPending = [];

      if (!pcm || pcm.length < 1600) {
        if (sid != null) {
          try {
            engine.cancelStream(sid);
          } catch {
            // ignore
          }
        }
        streamToken += 1;
        if (pendingStart) void pendingStart.catch(() => {});
        restorePromptBase();
        resetPromptTracking();
        setState((s: any) => {
          s.transcribing = false;
        });
        stopWaveTimer();
        showToast(t("noSpeech"), "warning", 3000);
        return;
      }

      let result: any = null;
      if (sid != null && !hadStreamError) {
        try {
          result = await engine.finishStream(sid);
        } catch {
          result = null;
        }
      } else {
        streamToken += 1;
        if (pendingStart) void pendingStart.catch(() => {});
      }
      streamError = false;

      try {
        if (!result) {
          const wav = pcmToWav(pcm);
          const audioB64 = wav.toString("base64");
          await engine.prepare();
          const language = settings.active;
          const entries = enabledEntries();
          result = await engine.transcribeBase64(audioB64, language, entries);
        }
        setState((s: any) => {
          s.transcribing = false;
        });
        stopWaveTimer();
        const text = String(result?.text || "").trim();
        if (!text) {
          restorePromptBase();
          resetPromptTracking();
          showToast(t("noSpeech"), "warning", 3000);
          return;
        }
        if (!placeFinalTranscript(text)) {
          resetPromptTracking();
          showToast(t("insertFailed"), "error", 6000);
          try {
            await context.ui.dialog.alert({ title: t("transcriptTitle"), message: text });
          } catch {
            // ignore
          }
        }
      } catch (error: any) {
        restorePromptBase();
        resetPromptTracking();
        setState((s: any) => {
          s.transcribing = false;
        });
        stopWaveTimer();
        showToast(t("transcribeError", { error: errorText(error) }), "error", 9000);
      } finally {
        streamToken += 1;
      }
    }

    async function toggleDictation() {
      if (state.transcribing) return;
      if (state.recording) {
        await stopAndTranscribe();
        return;
      }
      if (state.engineStage === "error") {
        // Retry preparation in the background while recording.
        engine.reset();
        setState((s: any) => {
          s.engineStage = "checking";
          s.engineError = "";
        });
        prepareEngine(false);
      }
      const language = settings.active;
      const entries = enabledEntries();
      const singlePack = entries.length > 0 && new Set(entries.map((e) => e.pack)).size === 1;
      streamToken += 1;
      const token = streamToken;
      streamId = null;
      streamStartPromise = null;
      streamPending = [];
      streamError = false;
      streamEnabled = singlePack;
      resetPromptTracking();
      promptBase = readPromptText();
      try {
        await recorder.start();
        setState((s: any) => {
          s.recording = true;
          s.recordStartedAt = Date.now();
          s.tick = 0;
        });
        ensureWaveTimer();
        showToast(t("recording", { key: shortcutLabel() }), "info", 2200);
        if (singlePack) streamStartPromise = startStreaming(token, language, entries);
        if (autoStopTimer) clearTimeout(autoStopTimer);
        autoStopTimer = setTimeout(() => {
          autoStopTimer = null;
          if (state.recording) stopAndTranscribe().catch(() => {});
        }, MAX_RECORD_MS);
        if (autoStopTimer && typeof autoStopTimer.unref === "function") autoStopTimer.unref();
        if (!engine.isReady() && engine.status.stage !== "error") prepareEngine(false);
      } catch (error: any) {
        streamToken += 1;
        streamEnabled = false;
        streamPending = [];
        streamStartPromise = null;
        resetPromptTracking();
        showToast(t("recorderError", { error: errorText(error) }), "error", 8000);
      }
    }

    async function chooseLanguage() {
      const list = LANGUAGES.filter((l) => enabledCodes().includes(l.code));
      if (!list.length) return;
      const options: any[] = [];
      if (list.length > 1) {
        options.push({
          title: t("autoLanguage"),
          value: "auto",
          description: settings.active === "auto" ? t("active") : undefined,
        });
      }
      for (const l of list) {
        options.push({
          title: l.label,
          value: l.code,
          description: l.code === settings.active ? t("active") : undefined,
        });
      }
      const selected = await context.ui.dialog.select({
        title: t("chooseLanguage"),
        current: settings.active,
        options,
      });
      if (!selected) return;
      const code = String(selected);
      await updateSettings((draft: any) => {
        draft.active = code;
        draft.v = 3;
      });
      showToast(t("languageSet", { language: languageInfo(code).label }), "success", 1800);
    }

    async function configureLanguages() {
      while (true) {
        const enabled = enabledCodes();
        const selected = await context.ui.dialog.select({
          title: t("configureTitle"),
          placeholder: t("configurePlaceholder"),
          search: (query: string, options: any[]) => {
            const q = String(query || "").toLowerCase();
            if (!q) return options;
            return options.filter((o: any) => o.title.toLowerCase().includes(q) || String(o.value).toLowerCase().includes(q));
          },
          options: LANGUAGES.map((l) => ({
            title: `${enabled.includes(l.code) ? "[x]" : "[ ]"} ${l.label}`,
            value: l.code,
            description: `${l.code}${l.code === settings.active ? " · " + t("active") : ""}`,
          })),
        });
        if (!selected) break;
        const code = String(selected);
        const has = settings.enabled.includes(code);
        if (has && settings.enabled.length <= 1) {
          showToast(t("keepOne"), "warning", 3000);
          continue;
        }
        await updateSettings((draft: any) => {
          const current = Array.isArray(draft.enabled) ? draft.enabled : [];
          draft.enabled = LANGUAGES.map((l) => l.code).filter((c) => (c === code ? !has : current.includes(c)));
          if (draft.enabled.length > 1) {
            if (draft.active !== "auto" && !draft.enabled.includes(draft.active)) draft.active = "auto";
          } else {
            draft.active = draft.enabled[0];
          }
          draft.v = 3;
        });
      }
      showToast(t("languagesSaved"), "success", 1800);
    }

    async function chooseShortcut() {
      const current = shortcutBind();
      const selected = await context.ui.dialog.select({
        title: t("chooseShortcut"),
        current,
        options: SHORTCUTS.map((s) => ({
          title: s.label,
          value: s.value,
          description: s.value === current ? t("activeShortcut") : undefined,
        })),
      });
      if (!selected) return;
      const code = String(selected);
      if (!SHORTCUTS.some((s) => s.value === code)) return;
      await updateSettings((draft: any) => {
        draft.shortcut = code;
        draft.v = 3;
      });
      showToast(t("shortcutSet", { key: shortcutLabel() }), "success", 2200);
    }

    function retryEngine() {
      engine.reset();
      setState((s: any) => {
        s.engineStage = "checking";
        s.engineError = "";
      });
      prepareEngine(true);
    }

    function StatusPill() {
      const label = () => {
        if (state.recording) {
          const wave = waveformText(Number(state.tick) || 0, "recording", 10);
          return `${wave} ${formatElapsed(Date.now() - Number(state.recordStartedAt || Date.now()))}`;
        }
        if (state.transcribing) {
          const wave = waveformText(Number(state.tick) || 0, "transcribing", 10);
          return `${wave} ${t("statusTranscribing")}`;
        }
        if (state.engineStage === "error") return t("statusError");
        if (state.engineStage !== "ready") return t("statusPreparing");
        return `🎙 ${languageInfo(settings.active).short}`;
      };
      const color = () => {
        if (state.recording) return "#ef4444";
        if (state.transcribing) return "#eab308";
        if (state.engineStage === "error") return "#ef4444";
        return context.theme?.text?.weak || "#888888";
      };
      return <text fg={color()}>{label()}</text>;
    }

    context.ui.slot({ append: "prompt.footer.status", render: () => <StatusPill /> });

    context.keymap.layer(() => ({
      mode: "global",
      priority: 50,
      commands: [
        {
          id: "voice-tui.toggle",
          title: t("cmdToggle"),
          description: t("cmdToggleDesc"),
          group: t("group"),
          bind: shortcutBind(),
          palette: true,
          slash: { name: "voice" },
          run: async () => {
            await toggleDictation();
          },
        },
        {
          id: "voice-tui.language",
          title: t("cmdLanguage"),
          group: t("group"),
          palette: true,
          slash: { name: "voice-language" },
          run: async () => {
            await chooseLanguage();
          },
        },
        {
          id: "voice-tui.languages",
          title: t("cmdLanguages"),
          group: t("group"),
          palette: true,
          slash: { name: "voice-languages" },
          run: async () => {
            await configureLanguages();
          },
        },
        {
          id: "voice-tui.prepare",
          title: t("cmdPrepare"),
          group: t("group"),
          palette: true,
          run: async () => {
            retryEngine();
          },
        },
        {
          id: "voice-tui.shortcut",
          title: t("cmdShortcut"),
          description: t("cmdShortcutDesc"),
          group: t("group"),
          palette: true,
          slash: { name: "voice-shortcut" },
          run: async () => {
            await chooseShortcut();
          },
        },
      ],
    }));

    prepareEngine(false);

    return () => {
      if (autoStopTimer) {
        clearTimeout(autoStopTimer);
        autoStopTimer = null;
      }
      stopWaveTimer();
      restorePromptBase();
      resetPromptTracking();
      dropStreaming();
      try {
        recorder.cancel();
      } catch {
        // ignore
      }
      engine.dispose();
    };
  },
});
