/* Kinks Together. SPDX-License-Identifier: MIT */
const http=require('node:http'),https=require('node:https');
const {randomBytes,createHash,timingSafeEqual,scrypt}=require('node:crypto');
const {inflateSync}=require('node:zlib');const core=require('./core.js');
const { ensure, plain, validateInput, VERSION, MAX_ACTIVE, MAX_CHARACTERS } = core;
const secretHash = text => createHash('sha256').update(text).digest('hex');
const validToken = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const validName = value => typeof value === 'string' && /^[\p{L}\p{N} _-]{1,24}$/u.test(value) && value.trim() === value;
const MAX_BODY = 16 * 1024 * 1024;
const paths=new Set(['/create','/direct','/campaign','/join','/poll','/map/reset','/map','/asset','/asset/reset','/asset/get','/appearance','/appearance/restore','/input','/snapshot','/leave']);

paths.add('/clock');
function turnInterval(ms){
  requireRequest(Number.isInteger(ms)&&ms>=500&&ms<=10000,'Use 0.5 to 10 seconds per turn');
  return ms;
}

const bodyLimit=path=>['/map','/snapshot'].includes(path)?MAX_BODY:['/asset','/appearance'].includes(path)?400*1024:64*1024;
function modManifest(list){
  requireRequest(Array.isArray(list)&&list.length<=256,'Invalid mod list');
  return list.map(m=>{
    requireRequest(plain(m)&&typeof m.name==='string'&&m.name.length<=200&&/^[^\\/:*?"<>|\x00-\x1f]+\.zip$/i.test(m.name)&&validToken(m.hash)&&Number.isSafeInteger(m.size)&&m.size>0,'Invalid mod entry');
    return {name:m.name,hash:m.hash,size:m.size};
  });
}
// One bounded, transient request per room. No filesystem access or archive cache.
function pngDimensions(bytes) {
  const crc=buffer=>{let c=0xffffffff;for(const b of buffer){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;};
  requireRequest(bytes.length>=45&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),'Expected PNG image');
  let offset=8,width,height,ended=false;const compressed=[];
  while(offset+12<=bytes.length){
    const length=bytes.readUInt32BE(offset),end=offset+12+length;requireRequest(end<=bytes.length,'Truncated PNG');
    const type=bytes.toString('ascii',offset+4,offset+8),chunk=bytes.subarray(offset+4,offset+8+length);
    requireRequest(crc(chunk)===bytes.readUInt32BE(end-4),'Invalid PNG checksum');
    if(offset===8){requireRequest(type==='IHDR'&&length===13,'Invalid PNG header');width=bytes.readUInt32BE(offset+8);height=bytes.readUInt32BE(offset+12);requireRequest(width>0&&height>0&&width<=512&&height<=512&&bytes[offset+16]===8&&[0,2,3,4,6].includes(bytes[offset+17])&&bytes[offset+18]===0&&bytes[offset+19]===0&&bytes[offset+20]===0,'Unsupported PNG dimensions or format');}
    if(type==='IDAT')compressed.push(bytes.subarray(offset+8,end-4));
    offset=end;if(type==='IEND'){requireRequest(length===0&&offset===bytes.length,'Invalid PNG ending');ended=true;break;}
  }
  requireRequest(ended&&compressed.length,'Incomplete PNG');
  try{inflateSync(Buffer.concat(compressed),{maxOutputLength:3*1024*1024});}catch{throw new RequestError('Invalid PNG pixels');}
  return {width,height};
}
class RequestError extends Error { constructor(message, status = 400, code) { super(message); this.status = status; this.code = code; } }
function requireRequest(ok, message, status) { if (!ok) throw new RequestError(message, status); }

function createRelay({ transportKey, roundMs = 1000, idleMs = 30000, now = Date.now, certificate, key, requirePassword = false,directJoin = false,createToken=randomBytes(32).toString('hex'),limits:configuredLimits={} } = {}) {
  ensure(roundMs >= 50 && roundMs <= 60000 && idleMs >= 1000, 'Invalid relay timing');
  ensure(validToken(createToken),'Invalid room creation key');
  const limits={maxRooms:8,cacheBytes:128*1024*1024,bodyBytes:32*1024*1024,concurrentRequests:32,admissionBurst:32,admissionPerSecond:2,...configuredLimits};
  ensure(Object.values(limits).every(v=>Number.isFinite(v)&&v>0),'Invalid relay limits');
  ensure(!directJoin || (limits.maxRooms === 1 && !requirePassword), 'Direct join requires a single passwordless relay room');
  let cachedBytes=0,bodyBytes=0,inFlight=0,admissions=0,passwordWorkers=0,nextCleanup=0,closed=false;
  const buckets=new Map(),actorBuckets=new Map(),actorRequests=new Map(),passwordQueue=[];
  function limited(id,capacity,perSecond){
    const table=id.startsWith('actor:')?actorBuckets:buckets;
    let b=table.get(id);if(!b){requireRequest(table.size<2048,'Too many request sources',429);b={tokens:capacity,time:now()};table.set(id,b);}
    b.tokens=Math.min(capacity,b.tokens+Math.max(0,now()-b.time)*perSecond/1000);b.time=now();requireRequest(b.tokens>=1,'Too many requests; retry shortly',429);b.tokens--;
  }
  async function passwordHash(password,salt){
    if(passwordWorkers<4)passwordWorkers++;else{requireRequest(passwordQueue.length<16,'Password service busy; retry shortly',429);await new Promise(resolve=>passwordQueue.push(resolve));}
    try{return await new Promise((resolve,reject)=>scrypt(password,salt,32,(error,value)=>error?reject(error):resolve(value)));}
    finally{if(passwordQueue.length)passwordQueue.shift()();else passwordWorkers--;}
  }
  const rooms = new Map();
  function discardRoom(room){cachedBytes-=room.mapBytes+room.assetBytes+room.snapshotBytes;rooms.delete(room.id);}
  function discardMap(room,hash){const map=room.maps.get(hash);if(map){room.mapBytes-=map.bytes;cachedBytes-=map.bytes;room.maps.delete(hash);}}
  const peers = room => [...room.players.values()].filter(p => p.connected);
  function roster(room) { return [...room.players.values()].map(({ id, name, connected }) => ({ id, name, connected })); }
  function collectAssets(room) {
    const used=new Set([...Object.values(room.appearances).flatMap(a=>[a.sprite,a.portrait]),...[...room.stagedAssets.values()].flatMap(s=>[...s])]);
    for(const [hash,png] of room.assets)if(!used.has(hash)){room.assetBytes-=png.length;cachedBytes-=png.length;room.assets.delete(hash);}
  }
  function touch(room, player) {
    if (!player.connected) { room.revision++; room.rosterRevision++; }
    player.connected = true; player.lastSeen = now();
  }
  function finishRound(room) {
    if (room.batch || !room.snapshot || room.rosterRevision !== room.publishedRosterRevision) return;
    const time=now(),period=room.settings.turnMs;
    // Anchor to the scheduled tick, not the completion of the previous upload.
    // After a stall, skip elapsed deadlines instead of replaying missed turns.
    if(room.deadline===null){room.deadline=time+period;return;}
    if(time<room.deadline)return;
    const active = peers(room);
    room.batch = {
      timed:true,
      round: room.round, rosterRevision: room.rosterRevision, players: roster(room),
      actions: active.sort((a, b) => a.id - b.id).map(p => ({ playerId: p.id, input: room.pending.get(p.id) || { type: 'ktIdle', data: {} } }))
    };
    room.batchStarted = time; room.pending.clear(); room.deadline = time-room.deadline>=period?time+period:room.deadline+period; room.revision++;
  }
  function authenticate(room, token) {
    requireRequest(validToken(token), 'Invalid credentials', 401);
    const hash = secretHash(token);
    const player = [...room.players.values()].find(p => timingSafeEqual(Buffer.from(p.hash, 'hex'), Buffer.from(hash, 'hex')));
    requireRequest(player, 'Invalid credentials', 401);
    requireRequest(player.connected, 'Player disconnected; join the room again', 409);
    player.lastSeen = now(); return player;
  }
  const timer = setInterval(() => {
    for (const room of rooms.values()) {
      const host = room.players.get(1);
      if (now() - host.lastSeen > idleMs || room.batch && now() - room.batchStarted > 60000) { discardRoom(room); continue; }
      for (const p of room.players.values()) if (p.connected && now() - p.lastSeen > idleMs) {
        p.connected = false; room.pending.delete(p.id); room.revision++; room.rosterRevision++;
      }
      finishRound(room);
    }
    if(now()>=nextCleanup){nextCleanup=now()+30000;for(const table of [buckets,actorBuckets])for(const [id,b] of table)if(now()-b.time>600000)table.delete(id);}
  }, 25);
  timer.unref();
  const readers=new Map(),seen=new Map();
  async function body(request,maximum,path,wire) {
    let size = 0; const chunks = [];
    try{
    for await (const chunk of request) { requireRequest(size+chunk.length<=maximum,'Request too large',413);requireRequest(bodyBytes+chunk.length<=limits.bodyBytes,'Request memory budget exceeded',429);size+=chunk.length;bodyBytes+=chunk.length;chunks.push(chunk); }
    const raw=Buffer.concat(chunks);
    try{
      if(!wire)return core.parsePacket(core.decodePacket(raw),path);
      const plainText=await wire.open(raw,'request');
      const split=plainText.indexOf('\n');
      ensure(split>0&&split<256,'Bad header');
      const [time,token,create]=JSON.parse(plainText.slice(0,split));
      const stamp=Date.now();
      ensure(Number.isSafeInteger(time)&&Math.abs(time-stamp)<90000,'Expired');
      const pin=request.headers['x-kt-public'];
      for(const [id,expires] of seen){if(expires>stamp)break;seen.delete(id);}
      ensure(!seen.has(pin)&&seen.size<65536,'Duplicate');
      seen.set(pin,stamp+180000);
      request.headers.authorization=token?'Bearer '+token:undefined;
      request.headers['x-kt-create-key']=create||undefined;
      return core.parsePacket(plainText.slice(split+1),path);
    }catch{throw new RequestError('Invalid packet');}
    }finally{bodyBytes-=size;}
  }
  async function handle(request, response) {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type, authorization, x-kt-create-key, x-kt-public', 'cache-control': 'no-store', 'content-type': 'application/json' };
    let counted=false,admitted=false,actor,wire,reading=false,actorCounted=false;
    const source=request.socket.remoteAddress||'unknown';
    function releaseReader(){
      if(!reading)return;
      reading=false;
      const n=readers.get(source)-1;
      if(n)readers.set(source,n);else readers.delete(source);
    }
    async function send(status,result){
      let data=JSON.stringify(result);
      if(wire){
        headers['content-type']='application/octet-stream';
        data=await wire.seal(data,'response:'+status);
      }
      response.writeHead(status,headers);response.end(data);
    }
    try {
      if (request.method === 'OPTIONS') { response.writeHead(204, headers); response.end(); return; }
      requireRequest(request.method === 'POST', 'Use POST', 405);
      const path=new URL(request.url,'http://localhost').pathname;
      requireRequest(paths.has(path),'Unknown endpoint',404);
      const pin=request.headers['x-kt-public'];
      const loopback=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(source);
      requireRequest(pin&&transportKey||request.socket.encrypted||loopback, 'Encrypted invitation required',403);
      const type=pin?'application/octet-stream':'application/json';
      requireRequest(request.headers['content-type']?.split(';')[0].trim().toLowerCase()===type,'Wrong content type',415);
      const maximum=bodyLimit(path)+(pin?284:0);
      requireRequest(!request.headers['content-length']||Number(request.headers['content-length'])<=maximum,'Request too large',413);
      const admission=['/direct','/campaign','/join'].includes(path);
      requireRequest(inFlight<limits.concurrentRequests,'Relay busy; retry shortly',429);
      if(admission||pin){
        requireRequest((readers.get(source)||0)<(admission?2:6),'Too many outstanding bodies',429);
        readers.set(source,(readers.get(source)||0)+1);reading=true;
      }
      if(admission)limited('admit:'+source,limits.admissionBurst,limits.admissionPerSecond);
      inFlight++;counted=true;
      if(pin){
        requireRequest(transportKey&&/^04[0-9a-f]{128}$/.test(pin),'Invalid invite key',400);
        wire=await core.channel(transportKey,pin,path);
      }
      let data;
      if(pin||admission){data=await body(request,maximum,path,wire);releaseReader();}
      if(path==='/create'&&createToken)requireRequest(validToken(request.headers['x-kt-create-key'])&&timingSafeEqual(Buffer.from(request.headers['x-kt-create-key']),Buffer.from(createToken)),'Only the relay owner can create rooms',403);
      if(admission){
        requireRequest(admissions<8,'Admission service busy; retry shortly',429);
        admissions++;admitted=true;
      }else if(path!=='/create'){
        const token=request.headers.authorization?.replace(/^Bearer /,'');requireRequest(validToken(token),'Invalid credentials',401);actor=secretHash(token);
        if(['/map','/map/reset','/snapshot','/appearance/restore'].includes(path))requireRequest([...rooms.values()].some(r=>r.players.get(1)?.hash===actor),'Only the game host can publish state',403);
        requireRequest([...rooms.values()].some(r=>[...r.players.values()].some(p=>p.hash===actor)),'Invalid credentials',401);
        requireRequest((actorRequests.get(actor)||0)<4,'Player has too many requests in progress',429);limited('actor:'+actor,80,20);actorRequests.set(actor,(actorRequests.get(actor)||0)+1);actorCounted=true;
      }
      if(!data)data=await body(request,maximum,path);
      requireRequest(data.version === VERSION, 'Incompatible Kinks Together protocol');
      let result;
      if (path === '/direct') {
        requireRequest(directJoin, 'This host requires an advanced invitation', 404);
        const room = rooms.values().next().value;
        requireRequest(room, 'The host has not opened a world yet', 404);
        requireRequest(data.gameVersion === room.gameVersion, 'All players must use the same Kinky Dungeon version');
        result = { room: room.id, campaignId: room.campaignId };
      } else if (path === '/campaign') {
        const found=rooms.get(data.room);requireRequest(found,'Room is closed or does not exist',404);
        requireRequest(typeof data.password==='string' && data.password.length<=128 && timingSafeEqual(await passwordHash(data.password,found.salt),found.password),'Wrong room password',401);
        requireRequest(rooms.get(found.id)===found,'Room is closed',404);
        result={campaignId:found.campaignId,mods:found.mods};
      } else if (path === '/create') {
        requireRequest(rooms.size < limits.maxRooms, 'Relay is full', 503);
        requireRequest(validToken(data.token) && validName(data.name), 'Invalid identity');
        requireRequest(typeof data.password === 'string' && data.password.length <= 128 && (!requirePassword || data.password.length >= 12), 'A public relay requires room passwords of at least 12 characters');
        requireRequest(!directJoin || data.password === '', 'Direct join rooms must use an empty password');
        requireRequest(typeof data.gameVersion === 'string' && data.gameVersion.length <= 80, 'Missing game version');
        const id = randomBytes(12).toString('hex'), salt = randomBytes(16);
        requireRequest(data.profileId===undefined||validToken(data.profileId),'Invalid profile identity');
        const password=await passwordHash(data.password,salt);requireRequest(!closed&&rooms.size<limits.maxRooms,'Relay is full or closed',503);
        const room = { campaignId: validToken(data.campaignId)?data.campaignId:randomBytes(32).toString('hex'), settings:{individualMovement:data.settings?.individualMovement!==false}, stagedAssets:new Map(), assets:new Map(),assetBytes:0,snapshotBytes:0, appearances:{}, cosmetics:{}, maps:new Map(), mapBytes:0, id, salt, password, gameVersion: data.gameVersion, round: 0, revision: 1, rosterRevision: 1, publishedRosterRevision: 0, snapshotRevision: 0, players: new Map(), pending: new Map(), batch: null, deadline: null, snapshot: null };
        room.players.set(1, { id: 1, name: data.name, hash: secretHash(data.token), profileId:data.profileId, connected: true, lastSeen: now(), sequence: 0 });
        if(data.identities!==undefined){
          requireRequest(Array.isArray(data.identities)&&data.identities.length<=MAX_CHARACTERS,'Invalid saved identities');
          for(const saved of data.identities){
            requireRequest(Number.isInteger(saved.id)&&saved.id>=1&&saved.id<=MAX_CHARACTERS&&validName(saved.name),'Invalid saved player');
            if(saved.id===1){requireRequest(!saved.profileId||saved.profileId===data.profileId||saved.hash===secretHash(data.token),'This save belongs to another host',403);continue;}
            requireRequest(!room.players.has(saved.id)&&(!saved.profileId||validToken(saved.profileId))&&(!saved.hash||validToken(saved.hash)),'Invalid saved identity');
            requireRequest(!saved.profileId||![...room.players.values()].some(p=>p.profileId===saved.profileId),'Duplicate saved identity');
            room.players.set(saved.id,{...saved,hash:saved.hash||secretHash(randomBytes(32).toString('hex')),connected:false,lastSeen:now(),sequence:0,});
          }
        }
        room.settings.turnMs=data.settings?.turnMs===undefined?roundMs:turnInterval(data.settings.turnMs);
        if(data.mods!==undefined)room.mods=modManifest(data.mods);
        rooms.set(id, room); result = { room: id, campaignId:room.campaignId, settings:room.settings, playerId: 1, round: 0, players: roster(room) };
      } else {
        const room = rooms.get(data.room);
        requireRequest(room, 'Room is closed or does not exist', 404);
        if (path === '/join') {
          requireRequest(validToken(data.token) && validName(data.name), 'Invalid identity');
          requireRequest(typeof data.password === 'string' && data.password.length <= 128 && timingSafeEqual(await passwordHash(data.password,room.salt),room.password), 'Wrong room password', 401);
          requireRequest(rooms.get(room.id)===room,'Room is closed or does not exist',404);
          requireRequest(data.gameVersion === room.gameVersion, 'All players must use the same Kinky Dungeon version');
          requireRequest(data.profileId===undefined||validToken(data.profileId),'Invalid profile identity');
          let player = [...room.players.values()].find(p => p.hash === secretHash(data.token));
          const reserved=data.profileId&&[...room.players.values()].find(p=>p.profileId===data.profileId);
          requireRequest(!reserved||reserved===player,'Profile credentials do not match saved character',401);
          // Rejoins need a seat too. Never recycle an absent player's character.
          if(!player?.connected)requireRequest(peers(room).length < MAX_ACTIVE, 'Party is full');
          // Unverified seats remain reserved. Only a matching token can restore a character.
          if (!player || !player.connected) requireRequest(!room.batch, 'Round is resolving; retry shortly', 409);
          if (!player) {
            requireRequest(room.players.size < MAX_CHARACTERS, 'Saved character limit reached. Rejoin with an existing character or start another world.');
            requireRequest(![...room.players.values()].some(p => p.name.toLowerCase() === data.name.toLowerCase()), 'Name is reserved; use the original identity');
            player = { id: Array.from({length:MAX_CHARACTERS},(_,i)=>i+1).find(id=>!room.players.has(id)), name: data.name, profileId:data.profileId, hash: secretHash(data.token), connected: true, lastSeen: now(), sequence: 0 };
            room.players.set(player.id, player); room.revision++; room.rosterRevision++;
          }
          touch(room, player); result = { campaignId:room.campaignId, settings:room.settings, playerId: player.id, round: room.round, players: roster(room) };
        } else {
          const token = request.headers.authorization?.replace(/^Bearer /, '');
          const player = authenticate(room, token);
          switch (path) {
            case '/clock': {
              requireRequest(player.id===1,'Only the host can set turn speed',403);
              const ms=turnInterval(data.turnMs);
              if(ms!==room.settings.turnMs){
                room.settings.turnMs=ms;
                room.deadline=room.snapshot?now()+ms:null;
                room.revision++;
              }
              result={settings:room.settings};break;
            }
            case '/poll':
              finishRound(room);
              result = { round: room.round, revision: room.revision, rosterRevision: room.rosterRevision, snapshotRevision: room.snapshotRevision, players: roster(room), ready: [...room.pending.keys()], resolving: !!room.batch, sequence: player.sequence, settings:room.settings, appearances:room.appearances, cosmetics:player.id===1?room.cosmetics:undefined };
              if (player.id === 1) { result.batch = room.batch; result.identities=[...room.players.values()].map(({id,name,profileId,hash})=>({id,name,profileId,hash})); }
              else if (room.snapshot && data.snapshotRevision !== room.snapshotRevision && room.snapshot.characters[String(player.id)] && (!room.snapshot.mapRefs || room.snapshot.party.some(p=>p.id===player.id&&p.connected&&room.maps.has(room.snapshot.mapRefs[p.mapId])))) {
                result.view = { world: room.snapshot.mapRefs ? room.maps.get(room.snapshot.mapRefs[room.snapshot.party.find(p=>p.id===player.id)?.mapId])?.world : room.snapshot.world, character: room.snapshot.characters[String(player.id)], party: room.snapshot.party, interactions: room.snapshot.interactionViews?.[String(player.id)], presentation: room.snapshot.presentations?.[String(player.id)], cosmetic:room.snapshot.cosmetics?.[String(player.id)], mapId:room.snapshot.party.find(p=>p.id===player.id)?.mapId, settings:room.settings };
              }
              break;
            case '/map/reset': {
              requireRequest(player.id===1,'Only the game host can stage maps',403);
              const used=new Set(Object.values(room.snapshot?.mapRefs||{}));for(const [hash,map] of room.maps)if(!used.has(hash))discardMap(room,hash);result={};break;
            }
            case '/map': {
              requireRequest(player.id===1,'Only the game host can stage maps',403);
              const json=JSON.stringify(data.world);requireRequest(json&&json.length<=12*1024*1024,'Map too large',413);
              const hash=secretHash(json);requireRequest(data.hash===hash,'Map checksum mismatch');
              const decoded=core.unpack(data.world);requireRequest(plain(decoded.KDMapData)&&Array.isArray(decoded.KDMapData.Entities),'Invalid map');
              if(!room.maps.has(hash)){requireRequest(cachedBytes+json.length<=limits.cacheBytes,'Relay cache is full',413);room.maps.set(hash,{world:data.world,bytes:json.length});room.mapBytes+=json.length;cachedBytes+=json.length;}
              result={hash};break;
            }
            case '/asset': {
              limited('actor:images:'+actor,player.id===1?32:8,4);
              requireRequest(typeof data.png==='string'&&data.png.length<=350000&&/^[A-Za-z0-9+/]+={0,2}$/.test(data.png),'Invalid image');
              const bytes=Buffer.from(data.png,'base64');
              requireRequest(bytes.length<=256*1024,'Image too large',413);pngDimensions(bytes);
              const hash=createHash('sha256').update(bytes).digest('hex');requireRequest(data.hash===hash,'Image checksum mismatch');
              const staged=room.stagedAssets.get(player.id)||new Set();requireRequest(staged.size<(player.id===1?16:2)||staged.has(hash),'Publish appearance before uploading more images');
              if(!room.assets.has(hash)){requireRequest(room.assetBytes+data.png.length<=8*1024*1024&&cachedBytes+data.png.length<=limits.cacheBytes,'Image cache is full',413);room.assets.set(hash,data.png);room.assetBytes+=data.png.length;cachedBytes+=data.png.length;}
              staged.add(hash);room.stagedAssets.set(player.id,staged);
              result={hash};break;
            }
            case '/asset/reset': room.stagedAssets.delete(player.id);collectAssets(room);result={};break;
            case '/asset/get':
              requireRequest(validToken(data.hash)&&room.assets.has(data.hash),'Image not found',404);result={hash:data.hash,png:room.assets.get(data.hash)};break;
            case '/appearance': {
              requireRequest(plain(data.appearance)&&['sprite','portrait'].every(k=>validToken(data.appearance[k])&&room.assets.has(data.appearance[k])),'Upload appearance images first');
              requireRequest(data.cosmetic===undefined||typeof data.cosmetic==='string'&&data.cosmetic.length<=256*1024,'Invalid cosmetic data');
              if(data.cosmetic!==undefined){core.validateCosmetic(data.cosmetic);room.cosmetics[player.id]=data.cosmetic;}
              room.appearances[player.id]={sprite:data.appearance.sprite,portrait:data.appearance.portrait};room.stagedAssets.delete(player.id);collectAssets(room);room.revision++;result={};break;
            }
            case '/appearance/restore': {
              requireRequest(player.id===1,'Only host can restore appearances',403);
              requireRequest(plain(data.appearances)&&Object.keys(data.appearances).length<=MAX_CHARACTERS&&Object.entries(data.appearances).every(([id,a])=>room.players.has(Number(id))&&plain(a)&&['sprite','portrait'].every(k=>room.assets.has(a[k]))),'Missing saved appearance images');
              room.appearances=data.appearances;room.stagedAssets.delete(1);collectAssets(room);result={};break;
            }
            case '/input': {
              finishRound(room);
              // Retain an action arriving during the previous tick's publication.
              // Never silently carry an input across more than one boundary.
              const accepting=room.round+(room.batch?1:0);
              requireRequest(data.round===room.round||(!room.batch&&data.round===room.round-1&&room.round>0),'Stale round; refresh state',409);
              requireRequest(Number.isSafeInteger(data.sequence) && data.sequence > player.sequence, 'Replayed input', 409);
              requireRequest(!room.pending.has(player.id), 'One action per round', 409);
              const input = validateInput(data.input);
              player.sequence = data.sequence; room.pending.set(player.id, input);
              result = { queued: true, round:accepting }; break;
            }
            case '/snapshot': {
              requireRequest(player.id === 1, 'Only the game host can publish state', 403);
              requireRequest(['roster', 'round'].includes(data.purpose), 'Missing snapshot purpose');
              if (data.purpose === 'roster') {
                if (room.batch || data.round !== room.round || data.rosterRevision !== room.rosterRevision)
                  throw new RequestError('Roster changed; refresh state', 409, 'ROSTER_CONFLICT');
              } else {
                requireRequest(room.batch && data.round === room.batch.round + 1 && data.rosterRevision === room.batch.rosterRevision, 'Unexpected snapshot round', 409);
              }
              const snap = data.snapshot;
              requireRequest(plain(snap) && plain(snap.characters) && Array.isArray(snap.party) && snap.world && [...room.players.keys()].every(id => Object.hasOwn(snap.characters, String(id))), 'Incomplete game state');
              if(snap.mapRefs){
                requireRequest(plain(snap.mapRefs)&&Object.keys(snap.mapRefs).length<=MAX_ACTIVE&&Object.values(snap.mapRefs).every(h=>room.maps.has(h)),'Incomplete staged maps');
                requireRequest(snap.party.filter(p=>p.connected).every(p=>Object.hasOwn(snap.mapRefs,p.mapId)),'Missing player map');
              }
              const snapshotBytes=JSON.stringify(snap).length;requireRequest(snapshotBytes<=12*1024*1024,'Game state too large',413);
              requireRequest(cachedBytes-room.snapshotBytes+snapshotBytes<=limits.cacheBytes,'Relay cache is full',413);cachedBytes+=snapshotBytes-room.snapshotBytes;room.snapshotBytes=snapshotBytes;
              snap.party=snap.party.map(({profileId,hash,token,...peer})=>peer);
              room.snapshot = snap;
              const used=new Set(Object.values(snap.mapRefs||{}));for(const [hash,map] of room.maps)if(!used.has(hash))discardMap(room,hash);
 room.round = data.round; room.snapshotRevision++; room.revision++;
              room.publishedRosterRevision = data.rosterRevision;
              if (data.purpose === 'round'){
                room.batch = null;
                if(room.deadline<=now())room.deadline=now()+room.settings.turnMs;
              }else room.deadline=null;
              finishRound(room);
              result = { round: room.round, snapshotRevision: room.snapshotRevision, resolving: !!room.batch }; break;
            }
            case '/leave':
              if (player.id === 1) discardRoom(room);
              else { player.connected = false; room.pending.delete(player.id); room.revision++; room.rosterRevision++; finishRound(room); }
              result = { left: true }; break;
            default: throw new RequestError('Unknown endpoint', 404);
          }
        }
      }
      await send(200,{ok:true,...result});
    } catch (error) {
      if(!request.complete)headers.connection='close';
      if(!response.headersSent)await send(error.status||400,{ok:false,error:error.status?error.message:'Invalid request',...(error.code?{code:error.code}:{})}).catch(()=>response.destroy());
    }finally{releaseReader();if(counted){inFlight--;if(actorCounted){const left=actorRequests.get(actor)-1;if(left)actorRequests.set(actor,left);else actorRequests.delete(actor);}}if(admitted)admissions--;}
  }
  const server = certificate ? https.createServer({ cert: certificate, key }, handle) : http.createServer(handle);
  server.setTimeout(15000,socket=>socket.destroy()); server.requestTimeout = 15000; server.headersTimeout = 10000; server.maxConnections = 128;
  server.on('close', () => {closed=true;clearInterval(timer);for(const room of rooms.values())discardRoom(room);});
  return { server, rooms,createToken };
}

module.exports={createRelay};
