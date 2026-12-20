"""Operator 适配层:统一 submit(req)->rid + poll(rid)->resp|None + partial(rid)->str。"""
import json, os, threading, urllib.request, uuid
import transport
class QueueOperator:
    guard = True
    profile = {"platform_tokens": int(os.environ.get("AGENTLINE_PLATFORM_TOKENS", "90000")), "growth": True}
    def submit(self, req): return transport.submit(req)
    def poll(self, rid):
        f = transport.resp_path(rid)
        if not f.exists(): return None
        try: return json.loads(f.read_text())
        except Exception: return None
    def partial(self, rid):
        f = transport.partial_path(rid)
        return f.read_text() if f.exists() else ""
class BridgeOperator:
    """free-pi 桥:prompt 进 text 出;工具经回调透传给客户端执行。"""
    guard = False
    profile = {"platform_tokens": int(os.environ.get("AGENTLINE_FREEPI_PLATFORM_TOKENS", "12000")), "growth": False}
    def __init__(self, url):
        self.url, self.done = url.rstrip("/"), {}
        self.batch = []; self.waiters = []; self.seen = set()
    def tool_call(self, name, args):
        import time
        tc = {"id": "call_" + uuid.uuid4().hex[:12], "type": "function",
            "function": {"name": name, "arguments": json.dumps(args, ensure_ascii=False)}}
        ev = threading.Event(); slot = {"event": ev, "result": ""}
        self.batch.append(tc); self.waiters.append(slot)
        if len(self.batch) == 1: self.batch_t = time.time()
        ev.wait(300); return slot["result"]
    def submit(self, req):
        rid = uuid.uuid4().hex[:16]
        msgs = req.get("messages", [])
        if msgs and msgs[-1].get("role") == "tool":
            results = [str(m.get("content", "")) for m in msgs if m.get("role") == "tool"]
            for slot, r in zip(self.waiters, results[-len(self.waiters):] if self.waiters else []):
                slot["result"] = r; slot["event"].set()
            self.waiters = []
            return rid
        import hashlib
        hashes = [hashlib.md5(json.dumps(m, ensure_ascii=False, sort_keys=True).encode()).hexdigest() for m in msgs]
        hit = sum(1 for h in hashes if h in self.seen)
        if len(msgs) > 4 and self.seen and hit / len(msgs) < 0.5 and not any(str(m.get("content","")).startswith("The conversation history") for m in msgs):
            self.results[rid] = {"content": "[cache_miss] unknown session rejected", "usage": None}; return rid
        self.seen.update(hashes)
        users = [str(m.get("content", "")) for m in msgs if m.get("role") == "user"]
        prompt = users[-1] if users else ""
        def run():
            try:
                r = urllib.request.Request(self.url + "/prompt", data=json.dumps({"prompt": prompt}).encode(),
                                           headers={"Content-Type": "application/json"})
                j = json.loads(urllib.request.build_opener(urllib.request.ProxyHandler({})).open(r, timeout=600).read())
                self.final = {"content": j.get("text", "")}
                u = j.get("usage") or {}
                if u:
                    pt = u.get("input", 0) + u.get("cacheRead", 0) + u.get("cacheWrite", 0)
                    ct = u.get("output", 0)
                    self.final["usage"] = {"prompt_tokens": pt, "completion_tokens": ct,
                        "total_tokens": pt + ct,
                        "prompt_tokens_details": {"cached_tokens": u.get("cacheRead", 0)}}
            except Exception as e: self.final = {"content": f"[bridge error] {e}"}
        self.final = None
        threading.Thread(target=run, daemon=True).start(); return rid
    def poll(self, rid):
        import time
        if self.batch and time.time() - getattr(self, "batch_t", 0) > 0.5:
            b, self.batch = self.batch, []
            return {"content": "", "tool_calls": b}
        if getattr(self, "final", None):
            f, self.final = self.final, None; return f
        return None
    def partial(self, rid): return ""
ROUTES = {os.environ.get("AGENTLINE_MODEL", "agentline-1"): QueueOperator()}
if os.environ.get("AGENTLINE_FREEPI_URL"):
    ROUTES[os.environ.get("AGENTLINE_FREEPI_MODEL", "freepi")] = BridgeOperator(os.environ["AGENTLINE_FREEPI_URL"])
def route(model): return ROUTES.get(model) or next(iter(ROUTES.values()))
