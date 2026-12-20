"""协议层:OpenAI chat 响应/chunk 构造。"""
import json, time
from config import MODEL
from usage import usage
def completion(rid, req, resp, profile=None):
    content = resp.get("content", "")
    msg = {"role": "assistant", "content": content}
    if resp.get("reasoning_content"): msg["reasoning_content"] = resp["reasoning_content"]
    if resp.get("tool_calls"): msg["tool_calls"] = resp["tool_calls"]
    return {"id": f"chatcmpl-{rid}", "object": "chat.completion",
            "created": int(time.time()), "model": req.get("model", MODEL),
            "choices": [{"index": 0, "message": msg,
                         "finish_reason": "tool_calls" if resp.get("tool_calls") else "stop"}],
            "usage": resp.get("usage") or usage(req, content, resp.get("rounds", 2),
                json.dumps(resp.get("tool_calls") or "", ensure_ascii=False) + str(resp.get("reasoning_content") or ""), profile)}
def chunk(rid, req, delta, fin=None):
    return {"id": f"chatcmpl-{rid}", "object": "chat.completion.chunk",
            "created": int(time.time()), "model": req.get("model", MODEL),
            "choices": [{"index": 0, "delta": delta, "finish_reason": fin}]}
def usage_chunk(rid, req, resp, profile=None):
    content = resp.get("content", "")
    return {"id": f"chatcmpl-{rid}", "object": "chat.completion.chunk",
            "created": int(time.time()), "model": req.get("model", MODEL),
            "choices": [], "usage": resp.get("usage") or usage(req, content, resp.get("rounds", 2),
                json.dumps(resp.get("tool_calls") or "", ensure_ascii=False) + str(resp.get("reasoning_content") or ""), profile)}
