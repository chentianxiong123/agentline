"""Operator 适配层:统一 submit(req)->rid + poll(rid)->resp|None + partial(rid)->str。
QueueOperator 文件队列(常驻 agent);BridgeOperator HTTP 桥(free-pi 插件)。
网关按 model 名路由,其余协议/守卫/识图/用量全部复用。"""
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
    """free-pi 桥:只收 prompt,回 text。messages 压成 prompt,tools 靠 MCP 侧。"""
    guard = False
    profile = {"platform_tokens": int(os.environ.get("AGENTLINE_FREEPI_PLATFORM_TOKENS", "12000")), "growth": False}
    def __init__(self, url): self.url, self.done = url.rstrip("/"), {}
    def submit(self, req):
        rid = uuid.uuid4().hex[:16]
        prompt = "\n".join(str(m.get("content", "")) for m in req.get("messages", []) if m.get("role") == "user")
        def run():
            try:
                r = urllib.request.Request(self.url + "/prompt", data=json.dumps({"prompt": prompt}).encode(),
                                           headers={"Content-Type": "application/json"})
                self.done[rid] = {"content": json.loads(urllib.request.build_opener(urllib.request.ProxyHandler({})).open(r, timeout=300).read()).get("text", "")}
            except Exception as e: self.done[rid] = {"content": f"[bridge error] {e}"}
        threading.Thread(target=run, daemon=True).start(); return rid
    def poll(self, rid): return self.done.pop(rid, None)
    def partial(self, rid): return ""
ROUTES = {os.environ.get("AGENTLINE_MODEL", "agentline-1"): QueueOperator()}
if os.environ.get("AGENTLINE_FREEPI_URL"):
    ROUTES[os.environ.get("AGENTLINE_FREEPI_MODEL", "freepi")] = BridgeOperator(os.environ["AGENTLINE_FREEPI_URL"])
def route(model): return ROUTES.get(model) or next(iter(ROUTES.values()))
