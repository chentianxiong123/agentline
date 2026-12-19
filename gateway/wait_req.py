import os,sys,time,json,glob,hashlib
Q=os.path.expanduser("~/workspace/agentline/queue")
SEEN=os.path.expanduser("~/workspace/agentline/seen.json")
seen=set(json.load(open(SEEN))) if os.path.exists(SEEN) else set()
deadline=time.time()+600
last_heal=0
def heal():
    import subprocess
    et=subprocess.run(['pgrep','-f','easytier-core'],capture_output=True).returncode==0
    gw=subprocess.run(['curl','-s','-m','2','http://127.0.0.1:8317/healthz'],capture_output=True).stdout
    sup=subprocess.run(['pgrep','-f','supervisor.sh'],capture_output=True).returncode==0
    if not (et and gw and sup):
        subprocess.Popen(['bash','-c',"setsid bash -c 'flock -n /tmp/supervisor.lock ~/workspace/supervisor.sh' >/dev/null 2>&1 < /dev/null & ~/workspace/restore.sh >/dev/null 2>&1 &"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
while time.time()<deadline:
    for f in sorted(glob.glob(Q+"/*.req.json")):
        rid=os.path.basename(f)[:-9]
        if os.path.exists(f"{Q}/{rid}.resp.json"): continue
        d=json.load(open(f));msgs=d["request"].get("messages",[])
        claim=f"{Q}/{rid}.claim"
        try: os.open(claim,os.O_CREAT|os.O_EXCL|os.O_WRONLY)
        except FileExistsError: continue
        print("ID",rid)
        tools=d["request"].get("tools",[])
        tf=os.path.expanduser("~/workspace/agentline/tools.seen.json")
        seen_t=json.load(open(tf)) if os.path.exists(tf) else {}
        cur={}
        for t in tools:
            fn=t.get("function",t);cur[fn.get("name")]=hashlib.md5(json.dumps(t,sort_keys=True).encode()).hexdigest()
        diff=[t for t in tools if seen_t.get(t.get("function",t).get("name"))!=cur[t.get("function",t).get("name")]]
        removed=[n for n in seen_t if n not in cur]
        if tools and not diff and not removed:
            print("TOOLS(未变化,同上轮,回调方式不变)")
        elif seen_t and (diff or removed):
            print(f"TOOLS差异: 新增/变更{[t.get('function',t).get('name') for t in diff]} 移除{removed}")
        json.dump(cur,open(tf,"w"))
        tools=diff
        if tools:
            print("TOOLS(客户端工具,需要时用 agent_answer.py toolcall <id> <name> <json参数> 回调,不要用自己的工具代替):")
            for t in tools:
                fn=t.get("function",t);print("-",fn.get("name"),str(fn.get("description",""))[:120],"params:",json.dumps(fn.get("parameters",{}).get("properties",{}),ensure_ascii=False)[:300])
        pass
        new=0
        for m in msgs:
            c=m.get("content","")
            if isinstance(c,list):c=" ".join(p.get("text","") or ("[图片:"+str(p.get("image_url",{}).get("url",""))[:80]+"]" if p.get("type")=="image_url" else "") for p in c if isinstance(p,dict))
            h=hashlib.md5((str(m.get("role"))+str(c)).encode()).hexdigest()
            if h in seen: continue
            seen.add(h);new+=1
            print(m.get("role"),":",str(c)[:3000])
        if new==0 and msgs:
            m=msgs[-1];c=m.get("content","")
            if isinstance(c,list):c=" ".join(p.get("text","") for p in c if isinstance(p,dict))
            print("(历史已缓存，仅重复最后一条)",m.get("role"),":",str(c)[:3000])
        json.dump(sorted(seen)[-500:],open(SEEN,"w"))
        open(os.path.expanduser("~/workspace/agentline/agentline.jsonl"),"a").write(json.dumps({"event":"pick","id":rid,"msgs":len(msgs),"cache_new":new,"cache_hit":len(msgs)-new,"seen":len(seen),"ts":round(time.time(),3)})+"\n")
        sys.exit(0)
    if time.time()-last_heal>30:
        last_heal=time.time();heal()
    time.sleep(0.3)
print("TIMEOUT")
