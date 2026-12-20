#!/usr/bin/env python3
"""AgentLine gateway HTTP 层:收 OpenAI 请求,经传输层队列等接线员作答。
分层:config 配置 / log 日志 / media 识图 / guard 守卫 / usage 用量 /
transport 队列传输 / protocol 协议构造 / 本文件只管 HTTP 与 SSE。"""
import json, sys, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from config import QUEUE, TOKEN, MODEL, TIMEOUT, PORT
from log import log
from media import extract_images
from guard import check as guard_check
import transport, protocol, operators

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _json(self, code, obj):
        b = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def _auth(self):
        return not TOKEN or self.headers.get("Authorization", "") == f"Bearer {TOKEN}"
    def do_GET(self):
        if self.path.rstrip("/") in ("/v1/models", "/models"):
            if not self._auth(): return self._json(401, {"error": {"message": "unauthorized"}})
            return self._json(200, {"object": "list", "data": [
                {"id": m, "object": "model", "owned_by": "agentline"} for m in operators.ROUTES]})
        if self.path == "/healthz": return self._json(200, {"ok": True})
        self._json(404, {"error": {"message": "not found"}})
    def do_POST(self):
        if self.path == "/batch-count":
            req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
            for op in operators.ROUTES.values():
                if hasattr(op, "expected"): op.expected = int(req.get("count", 0))
            self._json(200, {"ok": True}); return
        if self.path == "/tool-call":
            req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
            op = [o for o in operators.ROUTES.values() if hasattr(o, "tool_call")][0]
            return self._json(200, {"result": op.tool_call(req.get("name"), req.get("arguments") or {})})
        if self.path.rstrip("/") not in ("/v1/chat/completions", "/chat/completions"):
            return self._json(404, {"error": {"message": "not found"}})
        if not self._auth(): return self._json(401, {"error": {"message": "unauthorized"}})
        req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        extract_images(req)
        transport.cleanup_old()
        op = operators.route(req.get("model"))
        if op.guard and not guard_check(req.get("messages", [])):
            return self._json(409, {"error": {"message": "cache miss: unknown session rejected", "type": "cache_miss", "code": "session_not_cached"}})
        rid = op.submit(req)
        log("req", id=rid, model=req.get("model"), msgs=len(req.get("messages", [])),
            stream=bool(req.get("stream")), bytes=len(json.dumps(req)))
        if req.get("stream"): return self._stream_live(rid, req, op)
        deadline = time.time() + TIMEOUT
        while time.time() < deadline:
            resp = op.poll(rid)
            if resp is not None:
                log("resp", id=rid, wait_s=round(time.time() - (deadline - TIMEOUT), 3), chars=len(resp.get("content", "")))
                return self._json(200, protocol.completion(rid, req, resp, op.profile))
            time.sleep(0.05)
        log("timeout", id=rid)
        self._json(504, {"error": {"message": "agent timeout: request queued, agent not awake"}})
    def _read_resp(self, rid):
        f = transport.resp_path(rid)
        if not f.exists(): return None
        try: return json.loads(f.read_text())
        except Exception: return None
    def _stream_live(self, rid, req, op):
        self.send_response(200); self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache"); self.end_headers()
        def send(obj):
            self.wfile.write(f"data: {json.dumps(obj, ensure_ascii=False)}\n\n".encode()); self.wfile.flush()
        send(protocol.chunk(rid, req, {"role": "assistant", "content": ""}))
        sent = 0; deadline = time.time() + TIMEOUT
        
        while time.time() < deadline:
            txt = op.partial(rid)
            if len(txt) > sent:
                send(protocol.chunk(rid, req, {"content": txt[sent:]})); sent = len(txt)
            resp = op.poll(rid)
            if resp is not None:
                content = resp.get("content", "")
                if len(content) > sent: send(protocol.chunk(rid, req, {"content": content[sent:]}))
                log("resp", id=rid, wait_s=round(time.time() - (deadline - TIMEOUT), 3), chars=len(content), stream=True)
                if resp.get("tool_calls"):
                    send(protocol.chunk(rid, req, {"tool_calls": [{"index": i, **tc} for i, tc in enumerate(resp["tool_calls"] )]}))
                send(protocol.chunk(rid, req, {}, "tool_calls" if resp.get("tool_calls") else "stop"))
                if (req.get("stream_options") or {}).get("include_usage", True):
                    send(protocol.usage_chunk(rid, req, resp, op.profile))
                self.wfile.write(b"data: [DONE]\n\n"); self.wfile.flush(); return
            time.sleep(0.05)
        send(protocol.chunk(rid, req, {}, "stop"))
        self.wfile.write(b"data: [DONE]\n\n"); self.wfile.flush()

if __name__ == "__main__":
    print(f"agentline gateway on 0.0.0.0:{PORT}, queue={QUEUE}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), H).serve_forever()
