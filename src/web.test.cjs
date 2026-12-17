// SPDX-License-Identifier: MIT
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {webServer}=require('./web.cjs');
test('local launcher serves the browser assets and mod without editing KD',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kt-web-'));
 const app=path.join(dir,'resources','app');
 fs.mkdirSync(path.join(app,'out'),{recursive:true});
 fs.mkdirSync(path.join(app,'Game'));
 const original='function KDUpdateForcePreload() {\n    if ((!KDGetAPI() && !TestMode)) forcePreload=true; }';
 const html='<head></head><body><script src="./out/main.js"></script></body>';
 for(const [file,value] of Object.entries({'index.html':html,'out/main.js':original,'out/fmod.wasm':'wasm','Game/sfx.pack':'sound','package.json':'private','electron.js':'desktop'}))
  fs.writeFileSync(path.join(app,file),value);
 for(const name of ['KinksTogether.zip','kt-web.js'])fs.writeFileSync(path.join(dir,name),name);
 const server=webServer(dir,dir);
 t.after(()=>{server.close();fs.rmSync(dir,{recursive:true,force:true});});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const request=(name,options)=>fetch('http://127.0.0.1:'+server.address().port+'/'+name,options);
 const body=await (await request('')).text();
 assert.match(body,/kt-web\.js/);
 assert.match(body,/MobileTextures/);
 assert.doesNotMatch(await (await request('out/main.js')).text(),/!KDGetAPI/);
 assert.equal(fs.readFileSync(path.join(app,'out','main.js'),'utf8'),original);
 assert.equal(fs.readFileSync(path.join(app,'index.html'),'utf8'),html);
 assert.equal((await request('out/fmod.wasm')).headers.get('content-type'),'application/wasm');
 assert.equal(await (await request('Game/sfx.pack')).text(),'sound');
 assert.equal(await (await request('KinksTogether.zip')).text(),'KinksTogether.zip');
 assert.equal((await request('kt-web.js')).headers.get('content-type'),'text/javascript');
 assert.equal((await request('package.json')).status,404);
 assert.equal((await request('electron.js')).status,404);
 assert.equal((await request('index.html',{method:'POST'})).status,405);
 assert.equal((await request('index.html',{headers:{origin:'https://example.org'}})).status,403);
});
