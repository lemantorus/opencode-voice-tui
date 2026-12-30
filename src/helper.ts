// Python worker embedded as source. TinyASR runs in a Python child process started with
// `python -u -c <source>` by the Node/Bun side of the TUI plugin.
//
// Protocol: one JSON object per line over stdin/stdout.
//   worker -> host: {"type":"status","stage":"loading_model","model":"en-ru-uk"}
//                   {"type":"ready","model":"en-ru-uk","languages":["en","ru","uk"]}
//                   {"type":"fatal","error":"..."}
//   host -> worker: {"id":1,"op":"ping"}
//                   {"id":2,"op":"transcribe","path":"/abs/audio.wav","language":"en"}
//                   {"id":3,"op":"shutdown"}
//   worker -> host: {"id":2,"ok":true,"result":{"text":"...","words":[...],...}}
//                   {"id":2,"ok":false,"error":"..."}

export const HELPER_SOURCE = String.raw`import base64
import json
import os
import sys
import tempfile
import time


MODEL_ID = os.environ.get("VOICE_TINYASR_MODEL", "en-ru-uk") or "en-ru-uk"


def emit(obj):
    try:
        sys.stdout.write(json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n")
        sys.stdout.flush()
    except Exception:
        pass


def transcript_score(text, lang):
    text = text or ""
    cyr = sum(1 for ch in text if "\u0400" <= ch <= "\u04FF")
    lat = sum(1 for ch in text if ("a" <= ch <= "z") or ("A" <= ch <= "Z"))
    total = cyr + lat
    if total == 0:
        return -1.0
    expected_cyr = lang.lower().split("-")[0] in ("ru", "uk", "be", "bg", "sr", "mk", "kk", "ky", "mn", "tg", "tt", "ba")
    ratio = (cyr / total) if expected_cyr else (lat / total)
    words = len(text.split())
    return (total ** 0.8) * (0.22 + 0.78 * ratio) + words * 0.45


CYRILLIC_LANGS = ("ru", "uk", "be", "bg", "sr", "mk", "kk", "ky", "mn", "tg", "tt", "ba")


def _is_cyrillic_lang(lang):
    return str(lang).lower().split("-")[0] in CYRILLIC_LANGS


def _script_counts(text):
    cyr = sum(1 for ch in text if "\u0400" <= ch <= "\u04FF")
    lat = sum(1 for ch in text if ("a" <= ch <= "z") or ("A" <= ch <= "Z"))
    return cyr, lat


def _word_dict(word):
    return {
        "text": word.text,
        "start": round(float(word.start), 3),
        "end": round(float(word.end), 3),
        "join": bool(getattr(word, "join", False)),
    }


def _native_word(word, lang):
    cyr, lat = _script_counts(word.text)
    if cyr + lat == 0:
        return False
    return (cyr >= lat and cyr > 0) if _is_cyrillic_lang(lang) else (lat > cyr)


def _result_payload(result, language, extra=None):
    words = [_word_dict(w) for w in result.words]
    payload = {
        "text": result.text,
        "words": words,
        "language": language,
        "model": MODEL_ID,
    }
    if extra:
        payload.update(extra)
    return payload


def auto_transcribe(model, path, allowed):
    candidates = []
    errors = []
    for lang in allowed:
        try:
            res = model.transcribe(path, language=lang)
            score = transcript_score(res.text, lang)
            candidates.append((lang, res, score))
        except Exception as exc:
            errors.append("%s: %s" % (lang, exc))
    if not candidates:
        raise RuntimeError("all languages failed: " + "; ".join(errors))

    alternatives = [{"language": c[0], "score": round(c[2], 3), "text": c[1].text} for c in candidates]
    cyr_candidates = [c for c in candidates if _is_cyrillic_lang(c[0])]
    lat_candidates = [c for c in candidates if not _is_cyrillic_lang(c[0])]

    def native_words(candidate):
        lang, res, _score = candidate
        return [_word_dict(w) for w in res.words if _native_word(w, lang)]

    best_cyr = max(cyr_candidates, key=lambda c: c[2]) if cyr_candidates else None
    best_lat = max(lat_candidates, key=lambda c: c[2]) if lat_candidates else None
    cyr_words = native_words(best_cyr) if best_cyr else []
    lat_words = native_words(best_lat) if best_lat else []

    if cyr_words and lat_words:
        margin = 0.14
        cyr_spans = [(w["start"] - margin, w["end"] + margin) for w in cyr_words]
        kept_lat = []
        for w in lat_words:
            overlap = any(w["start"] < b and w["end"] > a for a, b in cyr_spans)
            if not overlap:
                kept_lat.append(w)
        if kept_lat:
            merged = [(w, best_cyr[0]) for w in cyr_words] + [(w, best_lat[0]) for w in kept_lat]
            merged.sort(key=lambda item: (item[0]["start"], item[0]["end"]))
            text = "".join((" " if i and not w["join"] else "") + w["text"] for i, (w, _lang) in enumerate(merged))
            lats = []
            for _w, lang in merged:
                if lang not in lats:
                    lats.append(lang)
            return {
                "text": text,
                "words": [w for w, _lang in merged],
                "language": "mixed",
                "languages": lats,
                "alternatives": alternatives,
            }
        return _result_payload(best_cyr[1], best_cyr[0], {"languages": [best_cyr[0]], "alternatives": alternatives})

    if cyr_words:
        return _result_payload(best_cyr[1], best_cyr[0], {"languages": [best_cyr[0]], "alternatives": alternatives})
    if lat_words:
        return _result_payload(best_lat[1], best_lat[0], {"languages": [best_lat[0]], "alternatives": alternatives})
    best = max(candidates, key=lambda c: c[2])
    return _result_payload(best[1], best[0], {"languages": [], "alternatives": alternatives})


def main():
    try:
        import tinyasr
    except Exception as exc:
        emit({"type": "fatal", "error": "Cannot import tinyasr: %s: %s" % (type(exc).__name__, exc)})
        return

    try:
        threads = int(os.environ.get("VOICE_TINYASR_THREADS", "4") or "4")
    except Exception:
        threads = 4
    threads = max(1, min(threads, 16))

    try:
        emit({"type": "status", "stage": "loading_model", "model": MODEL_ID, "threads": threads})
        model = tinyasr.Model(MODEL_ID, threads=threads)
        languages = list(getattr(model, "languages", ()) or ())
        emit({"type": "ready", "model": MODEL_ID, "languages": languages,
              "python": "%d.%d.%d" % (sys.version_info[0], sys.version_info[1], sys.version_info[2]),
              "tinyasr_version": str(getattr(tinyasr, "__version__", ""))})
    except Exception as exc:
        emit({"type": "fatal", "error": "Cannot load TinyASR model %s: %s: %s" % (MODEL_ID, type(exc).__name__, exc)})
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

        if op == "ping":
            emit({"id": rid, "ok": True, "result": {"pong": True, "model": MODEL_ID, "languages": languages}})
            continue

        if op == "shutdown":
            emit({"id": rid, "ok": True, "result": {"bye": True}})
            break

        if op == "transcribe":
            requested = req.get("language") or "auto"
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
                if requested == "auto":
                    allowed = [str(x) for x in (req.get("languages") or languages) if str(x) in languages]
                    if not allowed:
                        allowed = list(languages) or ["en"]
                    payload = auto_transcribe(model, path, allowed)
                else:
                    result = model.transcribe(path, language=requested)
                    payload = _result_payload(result, requested)
                elapsed = time.perf_counter() - started
                payload["requested"] = requested
                payload["elapsed_sec"] = round(elapsed, 3)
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

