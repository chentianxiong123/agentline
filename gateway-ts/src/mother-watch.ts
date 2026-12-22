// mother-watch: fs.watch 事件驱动检测 queue 新 session 目录,零 token 阻塞,发现新 sid 退出唤醒母接线员。
import fs from 'node:fs';import path from 'node:path';
const q=process.env.AGENTLINE_QUEUE||path.join(process.env.HOME||'','workspace/agentline/queue');
fs.mkdirSync(q,{recursive:true});
const known=new Set(fs.readdirSync(q).filter(f=>fs.statSync(path.join(q,f)).isDirectory()));
function check(){for(const f of fs.readdirSync(q)){const p=path.join(q,f);try{if(fs.statSync(p).isDirectory()&&!known.has(f)){console.log('NEW_SESSION '+f);process.exit(0);}}catch{}}}
fs.watch(q,()=>check());setInterval(check,60000);
