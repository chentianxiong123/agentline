#!/usr/bin/env python3
"""AgentLine gateway: OpenAI-compatible endpoint, agent answers via file queue.
Client -> POST /v1/chat/completions -> queue/<id>.req.json -> agent writes <id>.resp.json -> reply.
Pure stdlib. Bind 0.0.0.0:8317 (reach via EasyTier). Bearer token from env AGENTLINE_TOKEN."""
import json, os, time, uuid, logging, hashlib, base64, re
import pathlib; LOGF = pathlib.Path.home() / "workspace/agentline/agentline.jsonl"
def log(event, **kw):
    kw.update(event=event, ts=round(time.time(), 3))
    with open(LOGF, "a") as f: f.write(json.dumps(kw, ensure_ascii=False) + "\n")
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

QUEUE = Path(os.environ.get("AGENTLINE_QUEUE", Path.home() / "workspace/agentline/queue"))
QUEUE.mkdir(parents=True, exist_ok=True)
TOKEN = os.environ.get("AGENTLINE_TOKEN", "")
MODEL = os.environ.get("AGENTLINE_MODEL", "agentline-1")
TIMEOUT = int(os.environ.get("AGENTLINE_TIMEOUT", "600"))

def _est(text):
    # 粗估: CJK约1token/字, 其余约4字符/token
    t=str(text); cjk=sum(1 for ch in t if '\u4e00'<=ch<='\u9fff')
    return cjk + (len(t)-cjk)//4 + 1
def _usage(req, content, rounds=2, extra=""):
    pt = sum(_est(m.get("content","")) for m in req.get("messages", []))
    pt += _est(json.dumps(req.get("tools",[]),ensure_ascii=False))
    ct = _est(content) + (_est(extra) if extra else 0)  # tool_calls轮content为空,输出在参数里
    base = int(os.environ.get("AGENTLINE_PLATFORM_TOKENS", "90000"))
    # 接线员上下文随轮次增长: 每轮新增内容累积进其会话
    state = pathlib.Path.home() / "workspace/agentline/operator_growth.json"
    try: growth = json.loads(state.read_text()).get("tokens", 0)
    except Exception: growth = 0
    overhead = base + growth
    state.write_text(json.dumps({"tokens": growth + ct + 500}))
    prompt = pt + overhead + max(0, rounds - 2) * 5000
    return {"prompt_tokens": prompt, "completion_tokens": ct,
            "total_tokens": prompt + ct,
            "prompt_tokens_details": {"cached_tokens": overhead}}

def _extract_images(req):
    """data: 图片落盘成文件,消息里换成路径标记,接线员用 read 工具看图。pi压缩后image_url part无type,不能靠type判断。"""
    imgdir = pathlib.Path.home() / "workspace/agentline/images"
    for m in req.get("messages", []):
        c = m.get("content")
        if not isinstance(c, list): continue
        for part in c:
            if not isinstance(part, dict): continue
            url = str((part.get("image_url") or {}).get("url", "") or part.get("url", ""))
            if not url.startswith("data:image/"): continue
            mm = re.match(r"data:image/(\w+);base64,(.*)", url, re.S)
            if not mm: continue
            try: data = base64.b64decode(mm.group(2))
            except Exception: continue
            imgdir.mkdir(parents=True, exist_ok=True)
            ext = "jpg" if mm.group(1) in ("jpeg", "jpg") else mm.group(1)
            f = imgdir / (hashlib.md5(data).hexdigest()[:16] + "." + ext)
            if not f.exists():
                f.write_bytes(data); log("image", file=str(f), bytes=len(data))
            part.clear(); part.update(type="text", text=f"[图片文件:{f} 用read工具看这张图]")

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
                {"id": MODEL, "object": "model", "owned_by": "agentline"}]})
        if self.path == "/healthz": return self._json(200, {"ok": True})
        self._json(404, {"error": {"message": "not found"}})
    def do_POST(self):
        if self.path.rstrip("/") not in ("/v1/chat/completions", "/chat/completions"):
            return self._json(404, {"error": {"message": "not found"}})
        if not self._auth(): return self._json(401, {"error": {"message": "unauthorized"}})
        req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        _extract_images(req)
        for old in QUEUE.glob("*.req.json"):
            if time.time() - old.stat().st_mtime > 3600:
                for suf in (".req.json", ".resp.json", ".partial.txt"):
                    (QUEUE / (old.name.split(".")[0] + suf)).unlink(missing_ok=True)
        # 缓存守卫: 历史消息命中率过低视为陌生会话,拒接防串话
        msgs = req.get("messages", [])
        if len(msgs) > 4:
            seen_f = pathlib.Path.home() / "workspace/agentline/seen.json"
            seen = set(json.loads(seen_f.read_text())) if seen_f.exists() else set()
            hits = 0
            for m in msgs:
                c = m.get("content", "")
                if isinstance(c, list):
                    c = " ".join(p.get("text", "") or ("[图片:" + str(p.get("image_url", {}).get("url", ""))[:80] + "]" if p.get("type") == "image_url" else "") for p in c if isinstance(p, dict))
                if hashlib.md5((str(m.get("role")) + str(c)).encode()).hexdigest() in seen:
                    hits += 1
            # pi 压缩特征(2026-12-19 实测):摘要以固定英文句+<summary>作为 user 消息注入,近期消息保留原文
            compacted = any(str(m.get("content", "")).startswith(
                "The conversation history before this point was compacted") for m in msgs)
            log("cacheguard", msgs=len(msgs), hits=hits, ratio=round(hits / len(msgs), 3), compacted=compacted)
            if hits / len(msgs) < 0.5 and not compacted:
                log("reject", msgs=len(msgs), hits=hits)
                return self._json(409, {"error": {"message": "cache miss: unknown session rejected", "type": "cache_miss", "code": "session_not_cached"}})
        rid = uuid.uuid4().hex[:16]
        (QUEUE / f"{rid}.req.json").write_text(json.dumps(
            {"id": rid, "ts": time.time(), "request": req}, ensure_ascii=False))
        log("req", id=rid, model=req.get("model"), msgs=len(req.get("messages", [])), stream=bool(req.get("stream")), bytes=len(json.dumps(req)))
        resp_file = QUEUE / f"{rid}.resp.json"
        if req.get("stream"):
            return self._stream_live(rid, req, resp_file)
        deadline = time.time() + TIMEOUT
        while time.time() < deadline:
            if resp_file.exists():
                try: resp = json.loads(resp_file.read_text())
                except Exception: time.sleep(0.2); continue
                content = resp.get("content", "")
                log("resp", id=rid, wait_s=round(time.time() - (deadline - TIMEOUT), 3), chars=len(content))
                msg = {"role": "assistant", "content": content}
                if resp.get("reasoning_content"): msg["reasoning_content"] = resp["reasoning_content"]
                if resp.get("tool_calls"): msg["tool_calls"] = resp["tool_calls"]
                finish = "tool_calls" if resp.get("tool_calls") else "stop"
                if req.get("stream"):
                    return self._stream(rid, req, content, finish)
                return self._json(200, {
                    "id": f"chatcmpl-{rid}", "object": "chat.completion",
                    "created": int(time.time()), "model": req.get("model", MODEL),
                    "choices": [{"index": 0, "message": msg, "finish_reason": finish}],
                    "usage": resp.get("usage") or _usage(req, content, resp.get("rounds",2), json.dumps(resp.get("tool_calls") or "",ensure_ascii=False)+str(resp.get("reasoning_content") or ""))})
            time.sleep(0.05)
        log("timeout", id=rid)
        self._json(504, {"error": {"message": "agent timeout: request queued, agent not awake"}})
    def _stream_live(self, rid, req, resp_file):
        self.send_response(200); self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache"); self.end_headers()
        def chunk(delta, fin=None):
            c = {"id": f"chatcmpl-{rid}", "object": "chat.completion.chunk",
                 "created": int(time.time()), "model": req.get("model", MODEL),
                 "choices": [{"index": 0, "delta": delta, "finish_reason": fin}]}
            self.wfile.write(f"data: {json.dumps(c, ensure_ascii=False)}\n\n".encode()); self.wfile.flush()
        chunk({"role": "assistant", "content": ""})
        sent = 0; deadline = time.time() + TIMEOUT
        partial = QUEUE / f"{rid}.partial.txt"
        while time.time() < deadline:
            if partial.exists():
                txt = partial.read_text()
                if len(txt) > sent:
                    chunk({"content": txt[sent:]}); sent = len(txt)
            if resp_file.exists():
                try: resp = json.loads(resp_file.read_text())
                except Exception: time.sleep(0.05); continue
                content = resp.get("content", "")
                if len(content) > sent: chunk({"content": content[sent:]})
                log("resp", id=rid, wait_s=round(time.time() - (deadline - TIMEOUT), 3), chars=len(content), stream=True)
                if resp.get("tool_calls"):
                    chunk({"tool_calls": [{"index": i, **tc} for i, tc in enumerate(resp["tool_calls"])]})
                chunk({}, "tool_calls" if resp.get("tool_calls") else "stop")
                if (req.get("stream_options") or {}).get("include_usage", True):
                    u = {"id": f"chatcmpl-{rid}", "object": "chat.completion.chunk",
                         "created": int(time.time()), "model": req.get("model", MODEL),
                         "choices": [], "usage": resp.get("usage") or _usage(req, content, resp.get("rounds",2), json.dumps(resp.get("tool_calls") or "",ensure_ascii=False)+str(resp.get("reasoning_content") or ""))}
                    self.wfile.write(f"data: {json.dumps(u, ensure_ascii=False)}\n\n".encode()); self.wfile.flush()
                self.wfile.write(b"data: [DONE]\n\n"); self.wfile.flush(); return
            time.sleep(0.05)
        chunk({}, "stop"); self.wfile.write(b"data: [DONE]\n\n"); self.wfile.flush()
    def _stream(self, rid, req, content, finish):
        self.send_response(200); self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache"); self.end_headers()
        def chunk(delta, fin=None):
            c = {"id": f"chatcmpl-{rid}", "object": "chat.completion.chunk",
                 "created": int(time.time()), "model": req.get("model", MODEL),
                 "choices": [{"index": 0, "delta": delta, "finish_reason": fin}]}
            self.wfile.write(f"data: {json.dumps(c, ensure_ascii=False)}\n\n".encode()); self.wfile.flush()
        chunk({"role": "assistant", "content": ""})
        for i in range(0, len(content), 16): chunk({"content": content[i:i+16]})
        chunk({}, finish); self.wfile.write(b"data: [DONE]\n\n"); self.wfile.flush()

if __name__ == "__main__":
    port = int(os.environ.get("AGENTLINE_PORT", "8317"))
    print(f"agentline gateway on 0.0.0.0:{port}, queue={QUEUE}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", port), H).serve_forever()
