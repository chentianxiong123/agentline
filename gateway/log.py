"""日志层:JSONL 事件日志。"""
import json, time
from config import LOGF
def log(event, **kw):
    kw.update(event=event, ts=round(time.time(), 3))
    with open(LOGF, "a") as f: f.write(json.dumps(kw, ensure_ascii=False) + "\n")
