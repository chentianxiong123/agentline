// mother-watch:程序检测 queue 新 session 目录,零 token 阻塞,发现新 sid 退出唤醒母接线员。
import fs from 'node:fs';import path from 'node:path';
const q=process.env.AGENTLINE_QUEUE||path.join(process.env.HOME||'','workspace/agentline/queue');
const known=new Set(fs.existsSync(q)?fs.readdirSync(q).filter(f=>fs.statSync(path.join(q,f)).isDirectory()):[]);
setInterval(()=>{for(const f of fs.readdirSync(q)){const p=path.join(q,f);if(fs.statSync(p).isDirectory()&&!known.has(f)){console.log('NEW_SESSION '+f);process.exit(0);}}},2000);
