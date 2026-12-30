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
            language = req.get("language") or (languages[0] if languages else "en")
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
                result = model.transcribe(path, language=language)
                elapsed = time.perf_counter() - started
                words = []
                for word in result.words:
                    words.append({
                        "text": word.text,
                        "start": round(float(word.start), 3),
                        "end": round(float(word.end), 3),
                        "join": bool(getattr(word, "join", False)),
                    })
                emit({
                    "id": rid,
                    "ok": True,
                    "result": {
                        "text": result.text,
                        "words": words,
                        "language": language,
                        "model": MODEL_ID,
                        "elapsed_sec": round(elapsed, 3),
                    },
                })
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

