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
        self.pending_tool = None; self.tool_event = threading.Event(); self.tool_result = ""
    def tool_call(self, name, args):
        self.pending_tool = {"id": "call_" + uuid.uuid4().hex[:12], "type": "function",
            "function": {"name": name, "arguments": json.dumps(args, ensure_ascii=False)}}
        self.tool_event.clear(); self.tool_event.wait(300)
        return self.tool_result
    def submit(self, req):
        rid = uuid.uuid4().hex[:16]
        msgs = req.get("messages", [])
        if msgs and msgs[-1].get("role") == "tool":
            self.tool_result = str(msgs[-1].get("content", ""))
            self.pending_tool = None; self.tool_event.set()
            self.done[rid] = None  # wait final from running thread via self.final
            return rid
        prompt = "\n".join(str(m.get("content", "")) for m in msgs if m.get("role") == "user")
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
        if self.pending_tool:
            tc, self.pending_tool = self.pending_tool, None
            # keep a copy so tool result submit knows; delivery once
            return {"content": "", "tool_calls": [tc]}
        if getattr(self, "final", None):
            f, self.final = self.final, None; return f
        return None
    def partial(self, rid):
        import time
        now = time.time()
        if now - getattr(self, "_pt", 0) < 0.5: return getattr(self, "_pv", "")
        self._pt = now
        try:
            j = json.loads(urllib.request.build_opener(urllib.request.ProxyHandler({})).open(self.url + "/partial", timeout=2).read())
            self._pv = j.get("text", "")
        except Exception: self._pv = getattr(self, "_pv", "")
        return self._pv
ROUTES = {os.environ.get("AGENTLINE_MODEL", "agentline-1"): QueueOperator()}
if os.environ.get("AGENTLINE_FREEPI_URL"):
    ROUTES[os.environ.get("AGENTLINE_FREEPI_MODEL", "freepi")] = BridgeOperator(os.environ["AGENTLINE_FREEPI_URL"])
def route(model): return ROUTES.get(model) or next(iter(ROUTES.values()))
