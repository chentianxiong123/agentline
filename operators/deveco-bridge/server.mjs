// deveco bridge:华为机本地转发 serve(127.0.0.1:4096),对外 8319,token 123456
import http from 'node:http';
const UP=process.env.DEVECO_URL||'http://127.0.0.1:4096';
http.createServer(async(req,res)=>{if(req.url==='/healthz'){res.end(JSON.stringify({ok:true}));return}
if(req.headers.authorization!=='Bearer 123456'){res.writeHead(401);res.end(JSON.stringify({error:{message:'unauthorized'}}));return}
const cs=[];for await(const c of req)cs.push(c);
const r=await fetch(UP+req.url,{method:req.method,headers:{'Content-Type':'application/json'},body:cs.length?Buffer.concat(cs):undefined});
res.writeHead(r.status,{'Content-Type':'application/json'});res.end(await r.text())}).listen(8319,'0.0.0.0');
