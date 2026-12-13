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
  const teardown=install({app,ipcMain});
  t.after(()=>teardown.stop(1));
  const mainFrame={url:pathToFileURL(path.join(__dirname,'index.html')).href};
  const sender={id:1,mainFrame,isDestroyed:()=>false,on(){},once(){},removeListener(){}};
  const event={sender,senderFrame:mainFrame};
  const start=handlers.get('kt:relay:start');
  const relay=await start(event,{port:0,localOnly:true,directJoin:true});
  const host={name:'Host',password:'',token:secret()};
  const room=(await request(relay,'/create',host,{'x-kt-create-key':relay.createToken})).room;
  assert.equal((await request(relay,'/direct')).room,room);
  await handlers.get('kt:relay:stop')(event);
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
  assert.ok(read('KinksTogether.js').startsWith(read('core.js')));
  const tile={x:4,y:8};
  assert.deepEqual(core.prepareInput('pickup',tile),{type:'pickup',data:tile});
  for(const data of [{x:1},{x:1,y:-1},{x:0.2,y:3},{...tile,item:'PotionMana'}])
    assert.throws(()=>core.validateInput({type:'pickup',data}));
  assert.doesNotThrow(()=>core.prepareInput('ktInteract',{op:'carry',targetId:9}));
});
