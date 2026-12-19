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
elif cmd == "answer":
    rid = sys.argv[2]
    text = " ".join(sys.argv[3:]) or sys.stdin.read()
    (QUEUE / f"{rid}.resp.json").write_text(json.dumps({"content": text}, ensure_ascii=False))
    print("answered", rid)
