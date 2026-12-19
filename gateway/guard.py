"""守卫层:防串话。历史命中率低判陌生会话;压缩摘要标记放行。"""
import hashlib, json
from config import SEENF
from log import log
COMPACT_MARK = "The conversation history before this point was compacted"
def _text(c):
    if isinstance(c, list):
        return " ".join(p.get("text", "") or ("[图片:" + str(p.get("image_url", {}).get("url", ""))[:80] + "]" if p.get("type") == "image_url" else "") for p in c if isinstance(p, dict))
    return str(c or "")
def msg_hash(m):
    return hashlib.md5((str(m.get("role")) + _text(m.get("content", ""))).encode()).hexdigest()
def check(msgs):
    """返回 True 放行,False 拒绝。"""
    if len(msgs) <= 4: return True
    seen = set(json.loads(SEENF.read_text())) if SEENF.exists() else set()
    hits = sum(1 for m in msgs if msg_hash(m) in seen)
    compacted = any(str(m.get("content", "")).startswith(COMPACT_MARK) for m in msgs)
    log("cacheguard", msgs=len(msgs), hits=hits, ratio=round(hits / len(msgs), 3), compacted=compacted)
    if hits / len(msgs) < 0.5 and not compacted:
        log("reject", msgs=len(msgs), hits=hits); return False
    return True
