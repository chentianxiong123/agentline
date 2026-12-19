"""传输层:文件队列。将来可换 Redis/HTTP,只改这里。"""
import json, time, uuid
from config import QUEUE
QUEUE.mkdir(parents=True, exist_ok=True)
def submit(req):
    rid = uuid.uuid4().hex[:16]
    (QUEUE / f"{rid}.req.json").write_text(json.dumps({"id": rid, "ts": time.time(), "request": req}, ensure_ascii=False))
    return rid
def resp_path(rid): return QUEUE / f"{rid}.resp.json"
def partial_path(rid): return QUEUE / f"{rid}.partial.txt"
def cleanup_old(max_age=3600):
    for old in QUEUE.glob("*.req.json"):
        if time.time() - old.stat().st_mtime > max_age:
            for suf in (".req.json", ".resp.json", ".partial.txt"):
                (QUEUE / (old.name.split(".")[0] + suf)).unlink(missing_ok=True)
