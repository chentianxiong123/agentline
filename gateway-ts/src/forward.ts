export async function forward(url:string,body:unknown){
  const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!r.ok)throw new Error('forward '+r.status);
  return r.json();
}
