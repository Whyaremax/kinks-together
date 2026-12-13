'use strict';
const assert=require('node:assert/strict');
const {createHash,randomBytes}=require('node:crypto');
const {test}=require('node:test');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const {createRelay}=require('./relay.cjs');
const {install}=require('./bridge.cjs');
const {VERSION}=require('./core.js');

const secret=()=>randomBytes(32).toString('hex');
const gameVersion='5.5.14';

async function clockRoom(t,options={},settings){
  const relay=await start(t,options),host=secret(),guest=secret();
  const opened=await request(relay,'/create',{name:'Host',password:'',token:host,settings},{'x-kt-create-key':relay.createToken});
  const room=opened.room;
  await request(relay,'/join',{name:'Guest',room,password:'',token:guest});
  const call=(route,data={},who=host,status=200)=>request(relay,route,{room,...data},{authorization:'Bearer '+who},status);
  const poll=()=>call('/poll');
  const {rosterRevision,players}=await poll();
  const publish=round=>call('/snapshot',{purpose:round?'round':'roster',round,rosterRevision,
    snapshot:{characters:{1:{},2:{}},party:players,world:{}}});
  await publish(0);
  const send=(round,sequence,who=host,status=200)=>call('/input',{round,sequence,input:{type:'tick',data:{delta:1}}},who,status);
  return {poll,call,publish,send,guest,host};
}
test('clock advances idle parties, waits for the deadline and buffers exactly one action across publication',async t=>{
  let time=10000;
  const {poll,publish,send,guest,host}=await clockRoom(t,{now:()=>time});
  time+=999;assert.equal((await poll()).batch,null);
  time++;
  const first=(await poll()).batch;
  assert.equal(first.timed,true);
  assert.deepEqual(first.actions.map(a=>a.input.type),['ktIdle','ktIdle']);
  assert.equal((await send(0,1)).round,1);
  await send(0,2,host,409);
  time+=150;await publish(1);
  assert.equal((await send(0,1,guest)).round,1);
  time+=849;assert.equal((await poll()).batch,null);
  time++;
  const second=(await poll()).batch;
  assert.equal(second.round,1);
  assert.deepEqual(second.actions.map(a=>a.input.type),['tick','tick']);
  time+=3000;assert.deepEqual((await poll()).batch,second);
  await publish(2);assert.equal((await poll()).batch,null);
  time+=1000;assert.equal((await poll()).batch.round,2);
});
test('only the host changes speed, with one queued action retained during a rate change',async t=>{
  let time=10000;
  const {poll,send,call,guest,host}=await clockRoom(t,{now:()=>time},{turnMs:2000});
  assert.equal((await poll()).settings.turnMs,2000);
  await send(0,1);time+=1500;assert.equal((await poll()).batch,null);
  await call('/clock',{turnMs:500},guest,403);
  for(const turnMs of [0,499,10001,'1000'])await call('/clock',{turnMs},host,400);
  await call('/clock',{turnMs:500});
  assert.equal((await call('/poll',{},guest)).settings.turnMs,500);
  time+=499;assert.equal((await poll()).batch,null);
  time++;
  assert.deepEqual((await poll()).batch.actions.map(a=>a.input.type),['tick','ktIdle']);
});
test('timed idle advances both players once and the shared floor only once',()=>{
  const source=require('node:fs').readFileSync(path.join(__dirname,'KinksTogether.js'),'utf8');
  const code=source.slice(source.indexOf('    resolve(batch) {'),source.indexOf('    relocateOverlaps() {'));
  const resolve=Function('core','binding','return ({'+code+'}).resolve')(require('./core.js'),()=>null);
  const events=[],noop=()=>{};
  const adapter={setRoster:noop,interactions:{beginRound:noop,syncCarried:noop,tickCarries:noop},
    worlds:{maintenance:new Set(),location:()=>1},personal:{},sameMap:()=>true,
    withPlayer(id,fn){this.active=id;fn();},advance(dt){events.push([this.active,dt,this.suppressWorld]);},
    syncPlayers:noop,refresh:noop,snapshot:noop};
  resolve.call(adapter,{round:0,timed:true,actions:[1,2].map(playerId=>({playerId,input:{type:'ktIdle',data:{}}}))});
  assert.deepEqual(events,[[1,1,true],[2,1,false]]);
});

function modClient(context={}){
  const src=require('node:fs').readFileSync(path.join(__dirname,'KinksTogether.js'),'utf8');
  const code=src.slice(src.indexOf('  const modChunk='),src.indexOf('  async function connectCore'));
  const filter=src.slice(src.indexOf('    filterGuestItems('),src.indexOf('    fromWire(wire)'));
  const env={ensure:assert.ok,crypto:require('node:crypto').webcrypto,...context};
  return Function(...Object.keys(env),code+'\nreturn {localMods,differences,downloadMod,checkMods,shareMod,'+filter+'};')(...Object.values(env));
}
test('missing definitions stay out of the guest HUD without changing the host inventory',()=>{
  const host=new Map([['consumable',new Map([['keep',{name:'known'}],['hide',{name:'modPotion'}]])]]);
  const guest=structuredClone(host);
  const defs={known:{rarity:3}};
  const client=modClient({binding:()=>({get:()=>item=>defs[item.name]})});
  client.filterGuestItems(guest);
  assert.deepEqual([...guest.get('consumable').values()].map(i=>defs[i.name].rarity),[3]);
  assert.equal(host.get('consumable').size,2);
  defs.modPotion={rarity:2};
  const refreshed=structuredClone(host);client.filterGuestItems(refreshed);
  assert.equal(refreshed.get('consumable').size,2);
});
test('mismatch compares content and order and never accepts paths or a bad digest',async()=>{
  const client=modClient({request:async()=>({chunk:'UEsDBA=='})});
  const mod={name:'test.zip',size:4,hash:secret()},other={...mod,hash:secret()};
  assert.equal(client.differences([mod],[mod]).changed,false);
  assert.equal(client.differences([mod],[other]).missing.length,1);
  assert.equal(client.differences([mod,other],[other,mod]).changed,true);
  assert.throws(()=>client.differences([{...mod,name:'../bad.zip'}],[]));
  await assert.rejects(client.downloadMod(mod,{},'',()=>{}),/checksum/);
});
test('mismatch prompt offers all three paths and only accept joins',async()=>{
  const clicks=[],screens=[];
  const document={body:{append(){}},createElement:tag=>({
    tag,children:[],style:{},append(x){this.children.push(x);},close(){},remove(){},addEventListener(){},querySelector(){return null;},
    showModal(){
      const buttons=this.children.filter(x=>x.tag==='button');
      screens.push(buttons.map(x=>x.textContent));
      const button=buttons[clicks.shift()];assert.ok(button&&!button.disabled);queueMicrotask(()=>button.onclick());
    }
  })};
  const client=modClient({document,root:{KinksTogetherMenu:{isolateControls(){}}},read:()=>[],write(){}});
  const mods=[{name:'host.zip',size:15,hash:secret()}];
  await client.checkMods({},'',[]);assert.equal(screens.length,0);
  clicks.push(0);await assert.rejects(client.checkMods({},'',mods),/Left before/);
  assert.deepEqual(screens[0],['Leave immediately','Download mod from host','Accept missing assets and join']);
  clicks.push(1,0,2);await client.checkMods({},'',mods);
  assert.match(screens[2][1],/host\.zip/);assert.equal(clicks.length,0);
});
test('password protected ZIP transfer before joining with a real relay and host approval',async t=>{
  const relay=await start(t,{});
  const bytes=Buffer.concat([Buffer.from([80,75,3,4]),randomBytes(2097160)]);
  const file=new Blob([bytes]);file.name='Example.zip';
  const {mods,files}=await modClient({read:()=>[{mod:file}]}).localMods();
  const token=secret(),password='testing-only',auth={authorization:'Bearer '+token};
  const {room}=await request(relay,'/create',{name:'Host',token,password,mods},{'x-kt-create-key':relay.createToken});
  assert.deepEqual((await request(relay,'/campaign',{room,password})).mods,mods);
  await request(relay,'/campaign',{room,password:'wrong',modHash:mods[0].hash,offset:0},{},401);
  await request(relay,'/campaign',{room,password,modHash:secret(),offset:0},{},400);
  const session={permissions:new Map(),archives:files};
  const host=modClient({session,request:(url,data)=>request(relay,url,{...data,room},auth)});
  const client=modClient({request:async(url,data)=>{
    const response=request(relay,url,{...data,room});
    for(let i=0;i<60;i++){
      const poll=await request(relay,'/poll',{room},auth);
      assert.equal(poll.players.length,1);
      if(poll.modRequest){await host.shareMod(session,poll.modRequest);return response;}
      await new Promise(resolve=>setTimeout(resolve,30));
    }
    throw Error('Host did not receive request');
  }});
  session.permissions.set(mods[0].hash,false);
  await assert.rejects(client.downloadMod(mods[0],{},password,()=>{}),/declined/);
  session.permissions.set(mods[0].hash,true);
  const saved=await client.downloadMod(mods[0],{},password,()=>{});
  assert.ok(bytes.equals(Buffer.from(await saved.arrayBuffer())));
});

async function start(t, options) {
  const relay=createRelay(options);
  await new Promise((resolve,reject)=>{
    relay.server.once('error',reject);
    relay.server.listen(0,'127.0.0.1',resolve);
  });
  t.after(()=>new Promise(resolve=>{
    relay.server.close(resolve);
    relay.server.closeAllConnections();
  }));
  return {url:'http://127.0.0.1:'+relay.server.address().port,createToken:relay.createToken};
}
async function request(relay,method,data={},headers={},status=200) {
  const response=await fetch(relay.url+method,{
    method:'POST',headers:{'content-type':'application/json',...headers},
    body:JSON.stringify({version:VERSION,gameVersion,...data}),
  });
  const body=await response.json();
  assert.equal(response.status,status,JSON.stringify(body));
  assert.equal(body.ok,status===200);
  return body;
}

test('direct host discovery, same identity reconnect, and saved character restore',async t=>{
  const relay=await start(t,{directJoin:true,limits:{maxRooms:1}});
  const createKey={'x-kt-create-key':relay.createToken};
  const host={name:'Host',password:'',token:secret(),profileId:secret(),campaignId:secret()};
  const guest={name:'Guest',password:'',token:secret(),profileId:secret()};
  await request(relay,'/direct',{}, {},404);
  await request(relay,'/create',host,{},403);
  await request(relay,'/create',{...host,password:'a-private-password'},createKey,400);
  const opened=await request(relay,'/create',host,createKey);
  const invite=await request(relay,'/direct');
  assert.deepEqual(invite,{ok:true,room:opened.room,campaignId:host.campaignId});
  await request(relay,'/direct',{version:VERSION+1},{},400);
  await request(relay,'/direct',{gameVersion:'5.4.92'},{},400);
  const joined=await request(relay,'/join',{...guest,room:invite.room});
  assert.equal(joined.playerId,2);
  await request(relay,'/leave',{room:invite.room},{authorization:'Bearer '+guest.token});
  assert.equal((await request(relay,'/join',{...guest,room:invite.room})).playerId,2);
  await request(relay,'/join',{...guest,token:secret(),room:invite.room},{},401);
  await request(relay,'/leave',{room:invite.room},{authorization:'Bearer '+host.token});
  await request(relay,'/direct',{}, {},404);
  const hash=createHash('sha256').update(guest.token).digest('hex');
  const resumed=await request(relay,'/create',{...host,identities:[{id:2,name:guest.name,profileId:guest.profileId,hash}]},createKey);
  const restored=await request(relay,'/direct');
  assert.equal(restored.room,resumed.room);
  assert.notEqual(restored.room,invite.room);
  assert.equal(restored.campaignId,invite.campaignId);
  assert.equal((await request(relay,'/join',{...guest,room:restored.room})).playerId,2);
});
test('private relay keeps password-based discovery and join',async t=>{
  const relay=await start(t,{requirePassword:true,limits:{maxRooms:1}});
  const password='a-private-password';
  const host={name:'Host',password,token:secret(),profileId:secret(),campaignId:secret()};
  const createKey={'x-kt-create-key':relay.createToken};
  await request(relay,'/create',{...host,password:''},createKey,400);
  const room=(await request(relay,'/create',host,createKey)).room;
  await request(relay,'/direct',{}, {},404);
  await request(relay,'/campaign',{room,password:''}, {},401);
  assert.equal((await request(relay,'/campaign',{room,password})).campaignId,host.campaignId);
  const guest={name:'Guest',token:secret(),profileId:secret(),room};
  await request(relay,'/join',{...guest,password:''}, {},401);
  assert.equal((await request(relay,'/join',{...guest,password})).playerId,2);
});
test('desktop bridge passes the selected connection mode to each relay',async t=>{
  const handlers=new Map();
  const app={getAppPath:()=>__dirname,on(){}};
  const ipcMain={handle:(route,callback)=>handlers.set(route,callback)};
  const teardown=install({app,ipcMain,dialog:{showMessageBox:async()=>({response:0})}});
  t.after(()=>teardown.stop(1));
  const mainFrame={url:pathToFileURL(path.join(__dirname,'index.html')).href};
  let throttled=true;
  const sender={id:1,mainFrame,isDestroyed:()=>false,on(){},once(){},removeListener(){},
    getBackgroundThrottling:()=>throttled,setBackgroundThrottling:value=>{throttled=value;}};
  const event={sender,senderFrame:mainFrame};
  const start=handlers.get('kt:relay:start');
  await assert.rejects(start(event,{port:0,localOnly:false,directJoin:true}),/Hosting cancelled/);
  assert.equal(await handlers.get('kt:relay:status')(event),null);
  const relay=await start(event,{port:0,localOnly:true,directJoin:true});
  assert.equal(throttled,false);
  const host={name:'Host',password:'',token:secret()};
  const room=(await request(relay,'/create',host,{'x-kt-create-key':relay.createToken})).room;
  assert.equal((await request(relay,'/direct')).room,room);
  await handlers.get('kt:relay:stop')(event);
  assert.equal(throttled,true);
  assert.equal(await handlers.get('kt:relay:status')(event),null);
});

test('online seats free up while saved identities stay distinct',async t=>{
  const relay=await start(t,{directJoin:true,limits:{maxRooms:1}});
  const key={'x-kt-create-key':relay.createToken};
  const identity=name=>({name,password:'',token:secret(),profileId:secret()});
  const host={...identity('Host'),campaignId:secret()};
  let {room}=await request(relay,'/create',host,key);
  const guests=Array.from({length:9},(_,i)=>identity('Guest'+i));
  const join=(g,status)=>request(relay,'/join',{room,...g},{},status);
  const leave=g=>request(relay,'/leave',{room},{authorization:'Bearer '+g.token});
  for(let i=0;i<7;i++){
    assert.equal((await join(guests[i])).playerId,i+2);
    await leave(guests[i]);
  }
  assert.equal((await join(guests[7])).playerId,9);
  for(let i=0;i<6;i++)assert.equal((await join(guests[i])).playerId,i+2);
  assert.equal((await join(guests[6],400)).error,'Party is full');
  assert.equal((await join(guests[8],400)).error,'Party is full');
  await leave(guests[0]);
  assert.equal((await join(guests[6])).playerId,8);
  const {identities}=await request(relay,'/poll',{room},{authorization:'Bearer '+host.token});
  assert.equal(identities.length,9);
  await leave(host);
  room=(await request(relay,'/create',{...host,identities},key)).room;
  assert.equal((await join(guests[7])).playerId,9);
  assert.equal((await join(guests[0])).playerId,2);
  assert.equal((await join(guests[8])).playerId,10);
});

test('pickup accepts only a tile and the embedded client uses the shipping core',()=>{
  const fs=require('node:fs'),core=require('./core.js');
  const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8').replaceAll('\r\n','\n');
  assert.ok(read('KinksTogether.js').startsWith(read('core.js').split('  if (typeof module')[0]));
  const tile={x:4,y:8};
  assert.deepEqual(core.prepareInput('pickup',tile),{type:'pickup',data:tile});
  for(const data of [{x:1},{x:1,y:-1},{x:0.2,y:3},{...tile,item:'PotionMana'}])
    assert.throws(()=>core.validateInput({type:'pickup',data}));
  assert.doesNotThrow(()=>core.prepareInput('ktInteract',{op:'carry',targetId:9}));
});
