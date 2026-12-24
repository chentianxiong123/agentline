// deveco bridge: forward serve(127.0.0.1:4096), expose 8319; tool callback routed to requesting gateway
import http from 'node:http';
const UP=process.env.DEVECO_URL||'http://127.0.0.1:4096';
const callbacks=new Map(); let lastCallback='';
function longPost(url,headers,body){return new Promise((resolve,reject)=>{const u=new URL(url);const req=http.request(u,{method:'POST',headers:{...headers,'Content-Length':body?Buffer.byteLength(body):0},timeout:0},res=>{const cs=[];res.on('data',c=>cs.push(c));res.on('end',()=>resolve({status:res.statusCode,text:Buffer.concat(cs).toString()}))});req.on('error',reject);req.end(body)})}

http.createServer(async(req,res)=>{
if(req.url==='/healthz'){res.end(JSON.stringify({ok:true,callbacks:callbacks.size}));return}
if(req.headers.authorization!=='Bearer __TOKEN__'){res.writeHead(401);res.end(JSON.stringify({error:{message:'unauthorized'}}));return}
const cs=[];for await(const c of req)cs.push(c);const body=cs.length?Buffer.concat(cs):undefined;
const cb=req.headers['x-agentline-callback'];if(cb)lastCallback=String(cb);
const m=String(req.url).match(/^\/session\/([^/]+)\//);if(cb&&m)callbacks.set(m[1],String(cb));
try{
if(req.url==='/tool-call'){let sid='';try{sid=JSON.parse(body.toString()).sessionID||''}catch{}
const target=(callbacks.get(sid)||lastCallback||'http://192.168.31.213:8329').replace(/\/$/,'');
const r=await longPost(target+'/tool-call',{'Content-Type':'application/json',authorization:req.headers.authorization},body);
res.writeHead(r.status,{'Content-Type':'application/json'});res.end(r.text);return}
const r=await longPost(UP+req.url,{'Content-Type':'application/json'},body);
const text=r.text;
if(cb&&req.method==='POST'&&req.url==='/session'){try{const id=JSON.parse(text).id;if(id)callbacks.set(id,String(cb))}catch{}}
res.writeHead(r.status,{'Content-Type':'application/json'});res.end(text);
}catch(e){console.error('bridge fetch failed',String(e));if(!res.headersSent)res.writeHead(502,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:String(e),code:'deveco_bridge_error'}}))}
}).listen(8319,'0.0.0.0');
