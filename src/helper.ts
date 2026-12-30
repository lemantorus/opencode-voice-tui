// Python worker embedded as source (shared design with opencode-voice-desktop).
// Protocol: one JSON object per line over stdin/stdout (ready / progress / result).

export const HELPER_SOURCE = String.raw`import base64
import gzip
import json
import os
import sys
import tempfile
import time
import urllib.request
from collections import OrderedDict

MODEL_ID = os.environ.get("VOICE_TINYASR_MODEL", "en-ru-uk") or "en-ru-uk"
MODEL_DIR = os.environ.get("VOICE_MODEL_DIR", "") or os.path.join(os.path.expanduser("~"), ".local", "share", "opencode-voice-models")
HF_BASE = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/"
MODEL_END = ".tzf.gz"
MAX_LOADED = 4

CYRILLIC_LANGS = ("ru", "uk", "be", "bg", "sr", "mk", "kk", "ky", "mn", "tg", "tt", "ba")
INDIC = {
    "hi": "devanagari", "mr": "devanagari",
    "bn": "bengali", "as": "bengali",
    "pa": "gurmukhi", "gu": "gujarati", "or": "oriya",
    "ta": "tamil", "te": "telugu", "kn": "kannada", "ml": "malayalam", "si": "sinhala",
}
OTHER_SCRIPT = {
    "zh": "cjk", "yue": "cjk", "ja": "cjk",
    "ko": "hangul",
    "ar": "arabic", "fa": "arabic", "ur": "arabic",
    "he": "hebrew",
    "th": "thai", "lo": "lao", "km": "khmer", "my": "myanmar",
    "am": "ethiopic", "el": "greek", "hy": "armenian", "ka": "georgian",
}

loaded = OrderedDict()
installed_cache = {}
_assets = None
_cache_dir = None


def emit(obj):
    try:
        sys.stdout.write(json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n")
        sys.stdout.flush()
    except Exception:
        pass


def _tinyasr_assets():
    global _assets
    if _assets is None:
        try:
            from tinyasr import _models
            _assets = dict(getattr(_models, "ASSETS", {}) or {})
        except Exception:
            _assets = {}
    return _assets


def _tinyasr_cache_dir():
    global _cache_dir
    if _cache_dir is None:
        try:
            from platformdirs import user_cache_path
            _cache_dir = user_cache_path("tinyasr")
        except Exception:
            _cache_dir = os.path.join(os.path.expanduser("~"), ".cache", "tinyasr")
    return _cache_dir


def official_cached_path(pack):
    asset = _tinyasr_assets().get(pack)
    if not asset:
        return None
    path = _tinyasr_cache_dir() / (asset["sha256"] + ".gz")
    try:
        if path.is_file() and path.stat().st_size == asset["size"]:
            return path
    except Exception:
        pass
    return None


def our_model_path(pack):
    return os.path.join(MODEL_DIR, pack + MODEL_END)


def pack_installed(pack):
    if pack in installed_cache:
        return installed_cache[pack]
    ok = official_cached_path(pack) is not None
    if not ok:
        p = our_model_path(pack)
        try:
            ok = os.path.isfile(p) and os.path.getsize(p) > 1024 * 1024
        except Exception:
            ok = False
    installed_cache[pack] = ok
    return ok


def installed_packs():
    packs = list(_tinyasr_assets().keys())
    packs = [p for p in packs if p not in ("silero_vad",)]
    for name in list(_tinyasr_assets().keys()):
        if name != "silero_vad" and name not in packs:
            packs.append(name)
    try:
        if os.path.isdir(MODEL_DIR):
            for name in os.listdir(MODEL_DIR):
                if name.endswith(MODEL_END):
                    p = name[: -len(MODEL_END)]
                    if p not in packs:
                        packs.append(p)
    except Exception:
        pass
    return sorted({p for p in packs if pack_installed(p)})


def download_pack(pack, progress=None):
    if pack_installed(pack):
        return official_cached_path(pack) or our_model_path(pack)
    os.makedirs(MODEL_DIR, exist_ok=True)
    final = our_model_path(pack)
    tmp = final + ".part"
    url = HF_BASE + pack + MODEL_END
    asset = _tinyasr_assets().get(pack) or {}
    expected = int(asset.get("size") or 0)
    req = urllib.request.Request(url, headers={"User-Agent": "opencode-voice/0.4"})
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            total = int(resp.headers.get("Content-Length") or expected or 0)
            done = 0
            with open(tmp, "wb") as f:
                while True:
                    chunk = resp.read(262144)
                    if not chunk:
                        break
                    f.write(chunk)
                    done += len(chunk)
                    if progress:
                        progress(pack, done, total)
        with open(tmp, "rb") as f:
            magic = f.read(2)
        if magic != b"\x1f\x8b":
            raise OSError("downloaded file is not gzip")
        if os.path.getsize(tmp) < 1024 * 1024:
            raise OSError("downloaded file is too small")
        os.replace(tmp, final)
    except Exception:
        try:
            if os.path.exists(tmp):
                os.remove(tmp)
        except Exception:
            pass
        raise
    installed_cache[pack] = True
    return final


def ensure_model(pack):
    if pack in loaded:
        loaded.move_to_end(pack)
        return loaded[pack]
    import tinyasr
    path = official_cached_path(pack)
    if path is None:
        path = our_model_path(pack)
        if not (os.path.isfile(path) and os.path.getsize(path) > 1024 * 1024):
            path = download_pack(pack)
    try:
        threads = int(os.environ.get("VOICE_TINYASR_THREADS", "") or "0")
    except Exception:
        threads = 0
    if threads <= 0:
        threads = max(1, min(4, os.cpu_count() or 4))
    threads = max(1, min(threads, 16))
    model = tinyasr.Model(str(path), threads=threads)
    loaded[pack] = model
    while len(loaded) > MAX_LOADED:
        loaded.popitem(last=False)
    return model


def resolve_lang(model, code):
    try:
        langs = list(getattr(model, "languages", ()) or ())
    except Exception:
        langs = []
    if not langs:
        return code
    low = str(code).lower().replace("_", "-")
    for l in langs:
        if str(l).lower().replace("_", "-") == low:
            return l
    base = low.split("-")[0]
    for l in langs:
        if str(l).lower().replace("_", "-").split("-")[0] == base:
            return l
    for l in langs:
        if low.startswith(str(l).lower().split("-")[0]):
            return l
    return langs[0]


def script_of_lang(lang):
    base = str(lang).lower().replace("_", "-").split("-")[0]
    if base in CYRILLIC_LANGS:
        return "cyrillic"
    if base in INDIC:
        return INDIC[base]
    if base in OTHER_SCRIPT:
        return OTHER_SCRIPT[base]
    return "latin"


def char_script(ch):
    o = ord(ch)
    if (0x41 <= o <= 0x5A) or (0x61 <= o <= 0x7A) or (0x00C0 <= o <= 0x024F) or (0x1E00 <= o <= 0x1EFF):
        return "latin"
    if 0x0400 <= o <= 0x052F:
        return "cyrillic"
    if (0x4E00 <= o <= 0x9FFF) or (0x3400 <= o <= 0x4DBF) or (0x3040 <= o <= 0x30FF) or (0x31F0 <= o <= 0x31FF):
        return "cjk"
    if 0xAC00 <= o <= 0xD7AF or 0x1100 <= o <= 0x11FF:
        return "hangul"
    if 0x0600 <= o <= 0x06FF or 0x0750 <= o <= 0x077F or 0xFB50 <= o <= 0xFDFF or 0xFE70 <= o <= 0xFEFF:
        return "arabic"
    if 0x0590 <= o <= 0x05FF:
        return "hebrew"
    if 0x0900 <= o <= 0x097F:
        return "devanagari"
    if 0x0980 <= o <= 0x09FF:
        return "bengali"
    if 0x0A00 <= o <= 0x0A7F:
        return "gurmukhi"
    if 0x0A80 <= o <= 0x0AFF:
        return "gujarati"
    if 0x0B00 <= o <= 0x0B7F:
        return "oriya"
    if 0x0B80 <= o <= 0x0BFF:
        return "tamil"
    if 0x0C00 <= o <= 0x0C7F:
        return "telugu"
    if 0x0C80 <= o <= 0x0CFF:
        return "kannada"
    if 0x0D00 <= o <= 0x0D7F:
        return "malayalam"
    if 0x0D80 <= o <= 0x0DFF:
        return "sinhala"
    if 0x0E00 <= o <= 0x0E7F:
        return "thai"
    if 0x0E80 <= o <= 0x0EFF:
        return "lao"
    if 0x1000 <= o <= 0x109F:
        return "myanmar"
    if 0x1200 <= o <= 0x137F:
        return "ethiopic"
    if 0x0370 <= o <= 0x03FF:
        return "greek"
    if 0x0530 <= o <= 0x058F:
        return "armenian"
    if 0x10A0 <= o <= 0x10FF:
        return "georgian"
    if 0x1780 <= o <= 0x17FF:
        return "khmer"
    if 0x0700 <= o <= 0x074F:
        return "syriac"
    return None


def script_counts(text):
    counts = {}
    for ch in text or "":
        s = char_script(ch)
        if s:
            counts[s] = counts.get(s, 0) + 1
    return counts


def transcript_score(text, lang):
    counts = script_counts(text)
    total = sum(counts.values())
    if total == 0:
        return -1.0
    expected = script_of_lang(lang)
    ratio = counts.get(expected, 0) / total
    words = len((text or "").split())
    return (total ** 0.8) * (0.22 + 0.78 * ratio) + words * 0.45


def word_is_native(word, lang):
    counts = script_counts(word.text)
    if not counts:
        return False
    expected = script_of_lang(lang)
    total = sum(counts.values())
    return counts.get(expected, 0) > 0 and counts.get(expected, 0) >= total * 0.5


def _word_dict(word):
    return {
        "text": word.text,
        "start": round(float(word.start), 3),
        "end": round(float(word.end), 3),
        "join": bool(getattr(word, "join", False)),
    }


def _result_payload(result, language, extra=None):
    payload = {
        "text": result.text,
        "words": [_word_dict(w) for w in result.words],
        "language": language,
        "model": MODEL_ID,
    }
    if extra:
        payload.update(extra)
    return payload


def auto_transcribe(model, path, targets):
    candidates = []
    errors = []
    for target in targets:
        code = target["code"]
        pack = target["pack"]
        try:
            model = ensure_model(pack)
            lang = resolve_lang(model, code)
            res = model.transcribe(path, language=lang)
            score = transcript_score(res.text, code)
            candidates.append({"code": code, "pack": pack, "lang": lang, "result": res, "score": score, "script": script_of_lang(code)})
        except Exception as exc:
            errors.append("%s: %s" % (code, exc))
    if not candidates:
        raise RuntimeError("all languages failed: " + "; ".join(errors))
    alternatives = [{"language": c["code"], "score": round(c["score"], 3), "text": c["result"].text} for c in candidates]
    by_script = {}
    for c in candidates:
        prev = by_script.get(c["script"])
        if prev is None or c["score"] > prev["score"]:
            by_script[c["script"]] = c
    groups = []
    for script, cand in by_script.items():
        words = [_word_dict(w) for w in cand["result"].words if word_is_native(w, cand["lang"])]
        if words:
            groups.append((script, cand, words))
    if not groups:
        best = max(candidates, key=lambda c: c["score"])
        return _result_payload(best["result"], best["code"], {"languages": [], "alternatives": alternatives})
    if len(groups) == 1:
        script, cand, words = groups[0]
        return _result_payload(cand["result"], cand["code"], {"languages": [cand["code"]], "alternatives": alternatives})
    # Prefer non-Latin scripts first, Latin last; Latin words overlapping another script are dropped.
    order = sorted(groups, key=lambda g: (1 if g[0] == "latin" else 0, -g[1]["score"]))
    spans = []
    merged = []
    used_langs = []
    for script, cand, words in order:
        kept_any = False
        for w in words:
            if script == "latin":
                margin = 0.14
                overlap = any(w["start"] < b + margin and w["end"] > a - margin for a, b in spans)
                if overlap:
                    continue
            else:
                spans.append((w["start"], w["end"]))
            merged.append(w)
            kept_any = True
            if cand["code"] not in used_langs:
                used_langs.append(cand["code"])
        if kept_any and len(used_langs) > 0:
            pass
    if not merged:
        best = max(candidates, key=lambda c: c["score"])
        return _result_payload(best["result"], best["code"], {"languages": [best["code"]], "alternatives": alternatives})
    merged.sort(key=lambda w: (w["start"], w["end"]))
    text = "".join((" " if i and not w["join"] else "") + w["text"] for i, w in enumerate(merged))
    if len(used_langs) <= 1:
        code = used_langs[0] if used_langs else mixed_code(candidates)
        cand = next((c for c in candidates if c["code"] == code), candidates[0])
        return _result_payload(cand["result"], code, {"languages": [code], "alternatives": alternatives})
    return {
        "text": text,
        "words": merged,
        "language": "mixed",
        "languages": used_langs,
        "model": MODEL_ID,
        "alternatives": alternatives,
    }


def mixed_code(candidates):
    return candidates[0]["code"]


STREAM_CTX = None
STREAM_CHUNK_BYTES = 16000  # 0.5 s of 16 kHz mono s16le


def _stream_join(words):
    return "".join((" " if i and not w.get("join") else "") + str(w.get("text", "")) for i, w in enumerate(words))


def _stream_emit(ctx, payload):
    msg = {"type": "stream", "stream": ctx["id"]}
    msg.update(payload)
    emit(msg)


def _stream_handle_events(ctx, events):
    import tinyasr
    for ev in events:
        if isinstance(ev, tinyasr.Language):
            code = str(ev.code)
            if code not in ctx["detected"]:
                ctx["detected"].append(code)
            _stream_emit(ctx, {"event": "language", "language": code})
        elif isinstance(ev, tinyasr.Partial):
            ctx["draft"] = list(ev.open) + list(ev.tail)
        elif isinstance(ev, tinyasr.Commit):
            ctx["commits"].extend(_word_dict(w) for w in ev.words)
            ctx["draft"] = []
            words = list(ctx["commits"])
            _stream_emit(ctx, {"event": "commit", "text": _stream_join(words), "words": words})


def _stream_push_buffer(ctx, final=False):
    buf = ctx["buf"]
    while len(buf) >= STREAM_CHUNK_BYTES:
        chunk = buf[:STREAM_CHUNK_BYTES]
        buf = buf[STREAM_CHUNK_BYTES:]
        _stream_handle_events(ctx, ctx["stream"].push(chunk))
    if final and buf:
        if len(buf) % 2:
            buf = buf[:-1]
        if buf:
            _stream_handle_events(ctx, ctx["stream"].push(buf))
            buf = b""
    ctx["buf"] = buf


def _stream_close(ctx):
    if not ctx:
        return
    try:
        ctx["stream"].close()
    except Exception:
        pass


def _stream_finish_ctx(ctx):
    _stream_push_buffer(ctx, final=True)
    _stream_handle_events(ctx, ctx["stream"].finish())
    try:
        ctx["stream"].close()
    except Exception:
        pass
    words = list(ctx["commits"])
    if ctx.get("draft"):
        words.extend(_word_dict(w) for w in ctx["draft"])
    text = _stream_join(words)
    detected = ctx.get("detected") or []
    requested = ctx.get("requested") or "auto"
    if requested == "auto":
        language = "mixed" if len(detected) > 1 else (detected[0] if detected else (ctx.get("languages") or ["en"])[0])
    else:
        language = requested
    return {
        "text": text,
        "words": words,
        "language": language,
        "languages": detected,
        "model": MODEL_ID,
        "streamed": True,
        "requested": requested,
        "elapsed_sec": round(time.perf_counter() - ctx["started"], 3),
    }


def main():
    global STREAM_CTX
    try:
        import tinyasr
    except Exception as exc:
        emit({"type": "fatal", "error": "Cannot import tinyasr: %s: %s" % (type(exc).__name__, exc)})
        return
    try:
        if pack_installed(MODEL_ID):
            ensure_model(MODEL_ID)
    except Exception:
        pass
    try:
        emit({"type": "ready", "model": "multi", "languages": [], "python": "%d.%d.%d" % (sys.version_info[0], sys.version_info[1], sys.version_info[2]), "installed": installed_packs()})
    except Exception as exc:
        emit({"type": "fatal", "error": "Cannot start TinyASR helper: %s: %s" % (type(exc).__name__, exc)})
        return

    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception as exc:
            emit({"type": "error", "error": "bad request: %s" % exc})
            continue
        rid = req.get("id")
        op = req.get("op")
        if op == "stream_push":
            ctx = STREAM_CTX
            if not ctx or ctx.get("id") != req.get("stream"):
                emit({"type": "stream", "stream": req.get("stream"), "event": "error", "error": "no active stream"})
                continue
            try:
                raw = base64.b64decode(req.get("audio_b64") or "")
                ctx["buf"] += raw
                _stream_push_buffer(ctx, False)
            except Exception as exc:
                _stream_emit(ctx, {"event": "error", "error": "%s: %s" % (type(exc).__name__, exc)})
                _stream_close(ctx)
                STREAM_CTX = None
            continue
        if op == "stream_start":
            try:
                if STREAM_CTX:
                    _stream_close(STREAM_CTX)
                    STREAM_CTX = None
                requested = req.get("language") or "auto"
                targets = req.get("languages") or []
                targets = [{"code": str(t.get("code")), "pack": str(t.get("pack"))} for t in targets if isinstance(t, dict) and t.get("code") and t.get("pack")]
                if not targets:
                    targets = [{"code": requested if requested != "auto" else "en", "pack": req.get("pack") or MODEL_ID}]
                if requested == "auto":
                    chosen_targets = targets
                else:
                    pin = [t for t in targets if t["code"] == requested]
                    if not pin:
                        pin = [{"code": requested, "pack": targets[0]["pack"]}]
                    chosen_targets = pin
                packs = []
                for t in chosen_targets:
                    if t["pack"] not in packs:
                        packs.append(t["pack"])
                if len(packs) != 1:
                    raise ValueError("streaming supports one model pack at a time")
                pack = packs[0]
                model = ensure_model(pack)
                codes = []
                for t in chosen_targets:
                    code = resolve_lang(model, t["code"])
                    if code not in codes:
                        codes.append(code)
                if not codes:
                    raise ValueError("no languages for stream")
                stream = model.stream(language=codes)
                STREAM_CTX = {
                    "id": rid,
                    "stream": stream,
                    "pack": pack,
                    "languages": codes,
                    "requested": requested,
                    "commits": [],
                    "draft": [],
                    "buf": b"",
                    "detected": [],
                    "started": time.perf_counter(),
                }
                emit({"id": rid, "ok": True, "result": {"stream": rid, "pack": pack, "languages": codes}})
            except Exception as exc:
                emit({"id": rid, "ok": False, "error": "%s: %s" % (type(exc).__name__, exc)})
            continue
        if op == "stream_finish":
            ctx = STREAM_CTX
            if not ctx or ctx.get("id") != req.get("stream"):
                emit({"id": rid, "ok": False, "error": "no active stream"})
                continue
            STREAM_CTX = None
            try:
                payload = _stream_finish_ctx(ctx)
                emit({"id": rid, "ok": True, "result": payload})
            except Exception as exc:
                _stream_close(ctx)
                emit({"id": rid, "ok": False, "error": "%s: %s" % (type(exc).__name__, exc)})
            continue
        if op == "stream_cancel":
            ctx = STREAM_CTX
            if ctx and ctx.get("id") == req.get("stream"):
                STREAM_CTX = None
                _stream_close(ctx)
            if rid is not None:
                emit({"id": rid, "ok": True, "result": {"cancelled": True}})
            continue
        if op == "ping":
            emit({"id": rid, "ok": True, "result": {"pong": True, "installed": installed_packs()}})
            continue
        if op == "shutdown":
            emit({"id": rid, "ok": True, "result": {"bye": True}})
            break
        if op == "download":
            packs = [str(p) for p in (req.get("packs") or []) if p]
            try:
                total_packs = len(packs)
                for idx, pack in enumerate(packs):
                    def progress(p, done, total, _idx=idx):
                        pct = (100.0 * done / total) if total else 0.0
                        emit({"type": "progress", "id": rid, "pack": p, "bytes": done, "total": total, "percent": round(pct, 2), "index": _idx + 1, "total_packs": total_packs})
                    download_pack(pack, progress)
                    emit({"type": "progress", "id": rid, "pack": pack, "bytes": 1, "total": 1, "percent": 100.0, "index": idx + 1, "total_packs": total_packs})
                emit({"id": rid, "ok": True, "result": {"installed": installed_packs(), "packs": packs}})
            except Exception as exc:
                emit({"id": rid, "ok": False, "error": "%s: %s" % (type(exc).__name__, exc)})
            continue
        if op == "transcribe":
            requested = req.get("language") or "auto"
            targets = req.get("languages") or []
            targets = [{"code": str(t.get("code")), "pack": str(t.get("pack"))} for t in targets if isinstance(t, dict) and t.get("code") and t.get("pack")]
            path = req.get("path")
            tmp_path = None
            started = time.perf_counter()
            try:
                audio_b64 = req.get("audio_b64")
                if audio_b64 is not None:
                    raw = base64.b64decode(audio_b64)
                    fd, tmp_path = tempfile.mkstemp(prefix="opencode-voice-", suffix=".wav")
                    with os.fdopen(fd, "wb") as handle:
                        handle.write(raw)
                    path = tmp_path
                if not path:
                    raise ValueError("missing audio (path or audio_b64)")
                if not targets:
                    targets = [{"code": requested if requested != "auto" else "en", "pack": req.get("pack") or MODEL_ID}]
                if requested == "auto":
                    if not targets:
                        raise ValueError("no languages enabled")
                    chosen_targets = targets
                else:
                    pin = [t for t in targets if t["code"] == requested]
                    if not pin:
                        pin = [{"code": requested, "pack": targets[0]["pack"]}]
                    chosen_targets = pin
                for t in chosen_targets:
                    ensure_progress = None
                    ensure_model(t["pack"])
                if requested == "auto":
                    payload = auto_transcribe(None, path, chosen_targets)
                else:
                    t = chosen_targets[0]
                    model = ensure_model(t["pack"])
                    lang = resolve_lang(model, t["code"])
                    result = model.transcribe(path, language=lang)
                    payload = _result_payload(result, t["code"])
                payload["requested"] = requested
                payload["elapsed_sec"] = round(time.perf_counter() - started, 3)
                emit({"id": rid, "ok": True, "result": payload})
            except Exception as exc:
                emit({"id": rid, "ok": False, "error": "%s: %s" % (type(exc).__name__, exc)})
            finally:
                if tmp_path:
                    try:
                        os.unlink(tmp_path)
                    except Exception:
                        pass
            continue
        emit({"id": rid, "ok": False, "error": "unknown op: %r" % (op,)})


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except BrokenPipeError:
        pass
`;
