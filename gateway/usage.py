"""用量估算层:usage 为估算非精确对账。"""
import json
from config import PLATFORM_TOKENS, GROWTHF
def est(text):
    t = str(text); cjk = sum(1 for ch in t if '\u4e00' <= ch <= '\u9fff')
    return cjk + (len(t) - cjk) // 4 + 1
def usage(req, content, rounds=2, extra="", profile=None):
    profile = profile or {}
    pt = sum(est(m.get("content", "")) for m in req.get("messages", []))
    pt += est(json.dumps(req.get("tools", []), ensure_ascii=False))
    ct = est(content) + (est(extra) if extra else 0)
    growth = 0
    if profile.get("growth", True):
        try: growth = json.loads(GROWTHF.read_text()).get("tokens", 0)
        except Exception: growth = 0
        GROWTHF.write_text(json.dumps({"tokens": growth + ct + 500}))
    overhead = profile.get("platform_tokens", PLATFORM_TOKENS) + growth
    prompt = pt + overhead + max(0, rounds - 2) * 5000
    return {"prompt_tokens": prompt, "completion_tokens": ct,
            "total_tokens": prompt + ct,
            "prompt_tokens_details": {"cached_tokens": overhead}}
