#!/usr/bin/env python3
"""Agent side: list pending requests / answer one. Usage:
  agent_answer.py list
  agent_answer.py show <id>
  agent_answer.py answer <id> <text...>   (or pipe stdin)"""
import json, sys
from pathlib import Path
QUEUE = Path.home() / "workspace/agentline/queue"
cmd = sys.argv[1] if len(sys.argv) > 1 else "list"
if cmd == "list":
    for f in sorted(QUEUE.glob("*.req.json")):
        rid = f.name.split(".")[0]
        if not (QUEUE / f"{rid}.resp.json").exists():
            r = json.loads(f.read_text())["request"]
            last = (r.get("messages") or [{}])[-1]
            print(rid, r.get("model"), str(last.get("content"))[:80])
elif cmd == "show":
    print((QUEUE / f"{sys.argv[2]}.req.json").read_text())
elif cmd == "partial":
    rid = sys.argv[2]
    text = " ".join(sys.argv[3:]) or sys.stdin.read()
    (QUEUE / f"{rid}.partial.txt").write_text(text)
    print("partial", rid)
elif cmd == "toolcalls":
    # 并行多工具: stdin 传 JSON 数组 [{"name":..,"arguments":{..}},...]
    rid=sys.argv[2]
    items=json.loads(sys.stdin.read())
    tc=[{"id":f"call_{rid[:6]}{i}","type":"function","function":{"name":it["name"],"arguments":json.dumps(it.get("arguments",{}),ensure_ascii=False)}} for i,it in enumerate(items)]
    (QUEUE / f"{rid}.resp.json").write_text(json.dumps({"content":"","tool_calls":tc},ensure_ascii=False))
    print("toolcalls",rid,len(tc))
elif cmd == "toolcall":
    rid,name=sys.argv[2],sys.argv[3]
    args=" ".join(sys.argv[4:]) or "{}"
    tc=[{"id":"call_"+rid[:8],"type":"function","function":{"name":name,"arguments":args}}]
    (QUEUE / f"{rid}.resp.json").write_text(json.dumps({"content":"","tool_calls":tc},ensure_ascii=False))
    print("toolcall",rid,name)
elif cmd == "answer":
    rid = sys.argv[2]
    text = " ".join(sys.argv[3:]) or sys.stdin.read()
    import os
    rounds=int(os.environ.get("AGENTLINE_ROUNDS","2"))
    (QUEUE / f"{rid}.resp.json").write_text(json.dumps({"content": text, "rounds": rounds}, ensure_ascii=False))
    print("answered", rid)
