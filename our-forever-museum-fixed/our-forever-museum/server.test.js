const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let child, base, adminKey, tempDir;
function request(method, route, headers={}) {
  return new Promise((resolve,reject)=>{
    const req=http.request(base+route,{method,headers},res=>{
      let data='';res.on('data',d=>data+=d);res.on('end',()=>resolve({status:res.statusCode,body:data,headers:res.headers}));
    });req.on('error',reject);req.end();
  });
}
before(async()=>{
  tempDir=fs.mkdtempSync(path.join(os.tmpdir(),'museum-test-'));
  adminKey='test-admin-'+Date.now();
  const srv=path.join(__dirname,'server.js');
  const net=require('node:net');
  const port=await new Promise(resolve=>{const s=net.createServer();s.listen(0,()=>{const p=s.address().port;s.close(()=>resolve(p));});});
  child=spawn(process.execPath,[srv],{cwd:__dirname,env:{...process.env,PORT:String(port),ADMIN_KEY:adminKey,ROOMS_FILE:path.join(tempDir,'rooms.json'),INVITE_DAYS:'1'},stdio:'ignore'});
  base='http://127.0.0.1:'+port;
  for(let i=0;i<50;i++){try{const r=await request('GET','/admin');if(r.status===200)return;}catch{}await new Promise(r=>setTimeout(r,100));}
  throw new Error('server did not become ready');
});
after(async()=>{if(child){child.kill();}if(tempDir)fs.rmSync(tempDir,{recursive:true,force:true});});
test('admin endpoint requires the admin key',async()=>{
  assert.equal((await request('POST','/rooms')).status,401);
});
test('admin creates distinct male and female invitation links',async()=>{
  const r=await request('POST','/rooms',{'x-admin-key':adminKey});
  assert.equal(r.status,200);
  const d=JSON.parse(r.body);
  assert.ok(d.roomId);
  assert.match(d.male,/^\/museum\/invite\/male\//);
  assert.match(d.female,/^\/museum\/invite\/female\//);
  assert.notEqual(d.male,d.female);
});
test('legacy/raw token is not written to the room persistence file',async()=>{
  const r=await request('POST','/rooms',{'x-admin-key':adminKey});
  const d=JSON.parse(r.body);
  const token=d.male.split('/').pop();
  await new Promise(r=>setTimeout(r,650));
  const saved=fs.readFileSync(path.join(tempDir,'rooms.json'),'utf8');
  assert.ok(saved.includes('tokenHashes'));
  assert.ok(!saved.includes(token));
});
