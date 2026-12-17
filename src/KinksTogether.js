/* Kinks Together. Copyright (c) 2026. SPDX-License-Identifier: MIT */
(function (root) {
  'use strict';
  const VERSION = 12;
  // Active seats and persistent characters have separate limits.
  const MAX_ACTIVE = 8, MAX_CHARACTERS = 32;
  const MAX_ARRAY_LENGTH=262144,MAX_CODEC_NODES=2000000;
  const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
  const inputTypes = new Set(('move movestairs setMoveDirection docapture doaggro dospecial doattack tick tryCastSpell offhandswitch lock struggle struggleCurse curseUnlock toggleSpell consumable quickRestraint switchWeapon unequipWeapon dress drop buffclick inventoryAction equipRestraintGeneric equip tryOrgasm tryPlay sleep noise crouch pick pickup swipe scan hack unlock commandunlock closeDoor interact shrineBuy shrineUse shrineQuest shrineDevote shrinePray shrineDrink shrineBottle safeword renamenpc defeat lose orb perkorb heart champion aid rescue penance spellChoice itemChoice spellRemove spellCastFromBook focusControlToggle upcast upcastcancel select selectOnly cancelParty onMe spellLearn ghostNegotiate tabletInteract foodInteract chargerInteract dialogue recycleBuild recycle tightenNPCRestraint changeAutorelease talk releaseNPC removeGuest ransomNPC freeNPCRestraint autoprune addNPCRestraint').split(' '));
  function ensure(ok, message) { if (!ok) throw new Error(message); }
  function plain(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
  // Network data stays JSON. Unknown envelope fields never reach game code.
  const routes = new Map(Object.entries({
    '/create':['mods token name password campaignId profileId identities settings','room campaignId settings playerId round players'],
    '/join':['token profileId name password','campaignId settings playerId round players'],
    '/direct':['','room campaignId'], '/campaign':['password','campaignId mods'],
    '/poll':['snapshotRevision','round revision rosterRevision snapshotRevision players ready resolving sequence settings appearances cosmetics batch identities view'],
    '/input':['round sequence input','queued round'],
    '/snapshot':['snapshot round purpose rosterRevision','round snapshotRevision resolving'],
    '/map':['hash world','hash'], '/map/reset':['',''],
    '/asset':['hash png','hash'], '/asset/get':['hash','hash png'], '/asset/reset':['',''],
    '/appearance':['appearance cosmetic',''], '/appearance/restore':['appearances',''],
    '/clock':['turnMs','settings'], '/leave':['','left']
  }));
  function parsePacket(text,path,reply=false){
    const route=routes.get(path);
    ensure(route && typeof text==='string','Unknown packet');
    const packet=JSON.parse(text);
    ensure(plain(packet),'Expected packet object');
    if(reply)ensure(typeof packet.ok==='boolean','Invalid reply');
    const fields=reply?(packet.ok?'ok '+route[1]:'ok error code'):'version room gameVersion '+route[0];
    const allowed=new Set(fields.trim().split(' '));
    for(const key of Object.keys(packet))ensure(allowed.has(key),'Unexpected packet field');
    let nodes=0;
    function visit(v,depth){
      ensure(depth<=384 && ++nodes<=8000000,'Packet too complex');
      if(typeof v==='number')ensure(Number.isFinite(v),'Invalid packet number');
      if(!v||typeof v!=='object')return;
      if(Array.isArray(v)){for(const child of v)visit(child,depth+1);return;}
      for(const key of Object.keys(v)){
        ensure(!forbidden.has(key),'Unsafe packet property');
        visit(v[key],depth+1);
      }
    }
    visit(packet,0);
    if(reply&&!packet.ok)ensure(typeof packet.error==='string','Invalid error response');
    if(reply&&packet.ok&&path==='/poll'){
      ensure(Number.isSafeInteger(packet.round)&&packet.round>=0&&Array.isArray(packet.players),'Invalid party update');
      if(packet.view!=null)ensure(plain(packet.view)&&Array.isArray(packet.view.party)&&Array.isArray(packet.view.world)&&Array.isArray(packet.view.character),'Invalid party view');
    }
    return packet;
  }
  // Tagged arrays preserve Map/Set/undefined without interpreting user object keys
  // as type tags. No executable values or source code cross the connection.
  function pack(value, seen = new Set(), depth = 0, path = '$',budget={nodes:0}) {
    ensure(depth < 96 && ++budget.nodes<=MAX_CODEC_NODES, 'Game state nesting too deep or node limit exceeded');
    if (value === undefined) return ['u'];
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return ['v', value];
    if (typeof value === 'number') { ensure(Number.isFinite(value), 'Nonfinite game state at '+path); return ['v', value]; }
    ensure(typeof value === 'object', 'Executable or unsupported game state at ' + path);
    ensure(!seen.has(value), 'Circular game state cannot be synchronized');
    seen.add(value);
    const child = (v, key = '?') => pack(v, seen, depth + 1, path + '.' + key,budget);
    ensure((Array.isArray(value)?value.length:value instanceof Map||value instanceof Set?value.size:Object.keys(value).length)<=MAX_ARRAY_LENGTH,'Game state collection too large');
    let result;
    if (value instanceof Map) result = ['m', [...value].map(([k, v]) => [child(k), child(v, String(k))])];
    else if (value instanceof Set) result = ['s', [...value].map(child)];
    else if (Array.isArray(value)) result = ['a', Array.from(value, child)];
    else result = ['o', Object.entries(value).map(([k, v]) => {
      ensure(!forbidden.has(k), 'Unsafe state property'); return [k, child(v, k)];
    })];
    seen.delete(value); return result;
  }
  function unpack(value, depth = 0,budget={nodes:0}) {
    ensure(depth < 96 && ++budget.nodes<=MAX_CODEC_NODES && Array.isArray(value), 'Invalid state encoding or node limit');
    const child = v => unpack(v, depth + 1,budget);
    ensure(value.length===(value[0]==='u'?1:2),'Invalid state tag');
    if(['m','s','a','o'].includes(value[0]))ensure(Array.isArray(value[1])&&value[1].length<=MAX_ARRAY_LENGTH,'Invalid or oversized state collection');
    switch (value[0]) {
      case 'u': return undefined;
      case 'v': ensure(value[1] === null || ['number', 'string', 'boolean'].includes(typeof value[1]), 'Invalid scalar');ensure(typeof value[1]!=='number'||Number.isFinite(value[1]),'Nonfinite scalar');return value[1];
      case 'm': return new Map(value[1].map(pair => {ensure(Array.isArray(pair)&&pair.length===2,'Invalid map entry');return [child(pair[0]),child(pair[1])];}));
      case 's': return new Set(value[1].map(child));
      case 'a': return value[1].map(child);
      case 'o': {
        const result = {};
        for (const pair of value[1]) { ensure(Array.isArray(pair)&&pair.length===2,'Invalid object entry');const [k,v]=pair;ensure(typeof k === 'string' && !forbidden.has(k)&&!Object.hasOwn(result,k), 'Unsafe or duplicate state property'); result[k] = child(v); }
        return result;
      }
      default: throw new Error('Unknown state encoding');
    }
  }
  const clone = value => unpack(pack(value));
  const tradeTypes = new Set(['consumable', 'looserestraint', 'weapon']);
  function validateInteraction(data) {
    ensure(plain(data), 'Invalid teammate interaction');
    const fields = {
      leash: ['op', 'targetId'], restrain: ['op', 'targetId', 'itemType', 'item'],
      give: ['op', 'targetId', 'itemType', 'item', 'quantity'], requestItem: ['op', 'targetId', 'itemType', 'item', 'quantity'],
      respond: ['op', 'requestId', 'accept'], cancel: ['op', 'requestId'], release: ['op'],
      help: ['op', 'targetId', 'restraintId', 'group', 'method'], allowHelp: ['op', 'allow'],
      carry: ['op', 'targetId'], dropCarry: ['op'], handOver: ['op', 'captorId'],
      takeLeash: ['op', 'targetId'], guard: ['op', 'targetId'], resist: ['op'], holdFirm: ['op', 'targetId'],
      useItem: ['op', 'targetId', 'itemType', 'item', 'quantity', 'restraintId', 'group'], allowItems: ['op', 'allow']
    };
    ensure(Object.hasOwn(fields, data.op), 'Unknown teammate interaction');
    ensure(Object.keys(data).every(key => fields[data.op].includes(key)), 'Unexpected teammate interaction field');
    if (fields[data.op].includes('targetId')) ensure(Number.isInteger(data.targetId) && data.targetId >= 1 && data.targetId <= MAX_CHARACTERS, 'Invalid teammate');
    if (fields[data.op].includes('item')) {
      ensure(typeof data.item === 'string' && data.item.length > 0 && data.item.length <= 200 && !/[\x00-\x1f\x7f]/.test(data.item), 'Invalid item');
      ensure(tradeTypes.has(data.itemType), 'Only consumables, loose restraints and unequipped weapons can be shared');
    }
    if (data.op === 'restrain') ensure(data.itemType === 'looserestraint', 'Select a loose restraint');
    if (fields[data.op].includes('quantity')) ensure(Number.isInteger(data.quantity) && data.quantity >= 1 && data.quantity <= 100, 'Choose a quantity from 1 to 100');
    if (data.itemType === 'weapon' && fields[data.op].includes('quantity')) ensure(data.quantity === 1, 'Weapons are shared one at a time');
    if (fields[data.op].includes('requestId')) ensure(Number.isSafeInteger(data.requestId) && data.requestId > 0, 'Invalid request');
    if (data.op === 'respond') ensure(typeof data.accept === 'boolean', 'Choose accept or decline');
    if (data.op === 'allowHelp' || data.op === 'allowItems') ensure(typeof data.allow === 'boolean', 'Invalid help preference');
    if (data.op === 'handOver') ensure(Number.isSafeInteger(data.captorId) && data.captorId > 0, 'Select a nearby captor');
    if (data.op === 'useItem') {
      ensure(data.itemType === 'consumable', 'Select a consumable');
      ensure(data.quantity === 1, 'Use one item at a time');
      if (data.restraintId !== undefined || data.group !== undefined) {
        ensure(Number.isSafeInteger(data.restraintId) && data.restraintId > 0, 'Invalid restraint');
        ensure(typeof data.group === 'string' && /^Item[A-Za-z0-9]{1,60}$/.test(data.group), 'Invalid restraint group');
      }
    }
    if (data.op === 'help') {
      ensure(Number.isSafeInteger(data.restraintId) && data.restraintId > 0, 'Select a currently worn restraint');
      ensure(typeof data.group === 'string' && /^Item[A-Za-z0-9]{1,60}$/.test(data.group), 'Invalid restraint group');
      ensure(['Struggle', 'Remove', 'Pick', 'Unlock', 'Cut'].includes(data.method), 'Choose struggle or remove');
    }
    return data;
  }
  const entityInputs=new Set(['select','selectOnly','cancelParty','onMe']);
  function prepareInput(type,data){
    if(type==='unequipweapon')type='unequipWeapon';
    const clean={...data};delete clean.GameData;
    for(const key of Object.keys(clean))if(clean[key]===undefined)delete clean[key];
    if(clean.spell){clean.spellname=clean.spell.name;delete clean.spell;}
    // Stock companion buttons pass hydrated NPC objects containing executable
    // enemy definitions. Send identity only; the host resolves its own entity.
    if(entityInputs.has(type)){
      if(clean.enemy)clean.enemy={id:clean.enemy.id};
      delete clean.player;
    }
    if(type==='tryCastSpell'){
      if(clean.enemy)clean.enemy={id:clean.enemy.id};delete clean.player;delete clean.bullet;
      for(const key of ['targetingSpellItem','targetingSpellWeapon'])if(clean[key])clean[key]={name:clean[key].name};
    }
    if(type==='inventoryAction'){delete clean.player;delete clean.container;if(clean.item)clean.item={name:clean.item.name,type:clean.item.type};}
    // The host resolves the recipe and its inventory from the restraint name.
    if(type==='equipRestraintGeneric'){delete clean.item;delete clean.container;delete clean.events;}
    if(type==='recycleBuild'&&clean.selectedItem)clean.selectedItem={name:clean.selectedItem.name};
    return validateInput({type,data:clean});
  }
  function validateInput(input,allowIdle=false) {
    ensure(plain(input) && (inputTypes.has(input.type) || input.type === 'ktInteract' || allowIdle&&input.type==='ktIdle') && plain(input.data), 'Unsupported game input');
    let nodes = 0;
    function scan(value, depth) {
      ensure(++nodes <= 2048 && depth < 16, 'Input is too complex');
      if (typeof value === 'number') ensure(Number.isFinite(value) && Math.abs(value) <= 1e9, 'Invalid number');
      else if (typeof value === 'string') ensure(value.length <= 4096, 'Input text is too long');
      else if (value && typeof value === 'object') {
        for (const [key, child] of Object.entries(value)) {
          ensure(!forbidden.has(key) && key !== 'GameData', 'Clients cannot replace game state'); scan(child, depth + 1);
        }
      } else ensure(value === null || typeof value === 'boolean', 'Invalid input value');
    }
    scan(input.data, 0);
    const d=input.data,slot=['spellChoice','itemChoice','spellRemove'].includes(input.type)?'I':input.type==='toggleSpell'?'i':null;
    for(const key of ['name','weapon','dress','outfit','action','rep','shrine','group','dialogue','dialogueStage','spellname','d','targetTile','type'])if(d[key]!==undefined&&d[key]!==null)ensure(typeof d[key]==='string'&&!forbidden.has(d[key]),'Invalid '+key+' identity');
    if(input.type==='pickup'){
      ensure(Object.keys(d).length===2 && [d.x,d.y].every(n=>Number.isInteger(n)&&n>=0),'Invalid pickup tile');
    }
    if(slot)ensure(Number.isInteger(d[slot])&&d[slot]>=0&&d[slot]<128,'Invalid spell slot');
    if(['spellChoice','spellCastFromBook'].includes(input.type))ensure(Number.isInteger(d.CurrentSpell)&&d.CurrentSpell>=0&&d.CurrentSpell<4096,'Invalid spell index');
    if(d.index!==undefined)ensure(Number.isInteger(d.index)&&d.index>=0&&d.index<256,'Invalid selection index');
    if(input.type==='switchWeapon'&&d.pref!==undefined)ensure(Number.isInteger(d.pref)&&d.pref>=0&&d.pref<64,'Invalid weapon slot');
    if(input.type==='focusControlToggle')ensure(d.key===''&&d.value===''||typeof d.key==='string'&&!forbidden.has(d.key)&&d.key.length<=100&&typeof d.value==='boolean','Invalid focus control');
    if(['equip','equipRestraintGeneric'].includes(input.type)){
      if(d.duration!==undefined)ensure(Number.isInteger(d.duration)&&d.duration>0&&d.duration<=1000,'Invalid equipment duration');
      if(d.quantity!==undefined)ensure(Number.isInteger(d.quantity)&&d.quantity>0&&d.quantity<=100,'Invalid equipment quantity');
    }
    if(input.type==='equipRestraintGeneric')ensure(typeof d.name==='string'&&d.name.length>0&&d.name.length<=200,'Missing generic restraint identity');
    if(input.type==='tryCastSpell'){
      ensure(!Object.hasOwn(d,'spell')&&!Object.hasOwn(d,'player')&&!Object.hasOwn(d,'bullet'),'Clients cannot provide spell definitions or casters');
      ensure(typeof d.spellname==='string'&&d.spellname.length>0&&d.spellname.length<=200,'Missing spell identity');
      // In stock casting, `enemy` is an NPC caster, not the spell's target.
      // Supplying it skips player mana/component checks and changes the origin.
      ensure(d.enemy===undefined||d.enemy===null,'Clients cannot choose an NPC caster');
      for(const key of ['targetingSpellItem','targetingSpellWeapon'])if(d[key])ensure(plain(d[key])&&Object.keys(d[key]).length===1&&typeof d[key].name==='string'&&d[key].name.length>0&&d[key].name.length<=200&&!forbidden.has(d[key].name),'Invalid targeting item');
      ensure(!(d.targetingSpellItem&&d.targetingSpellWeapon),'Choose one spell source');
    }
    if(input.type==='ktIdle')ensure(Object.keys(input.data).length===0,'Invalid idle action');
    if(d.ktJourney!==undefined)ensure(input.type==='movestairs'&&plain(d.ktJourney)&&Object.keys(d.ktJourney).length===2&&Object.keys(d.ktJourney).every(k=>k==='x'||k==='y')&&Number.isInteger(d.ktJourney.x)&&Math.abs(d.ktJourney.x)<=1000&&Number.isInteger(d.ktJourney.y)&&d.ktJourney.y>=0&&d.ktJourney.y<=10000,'Invalid journey destination');
    if(input.data.ktAuto!==undefined)ensure(input.type==='tick'&&['sleep','play','freeze','slow'].includes(input.data.ktAuto)&&(input.data.ktAuto!=='sleep'||input.data.sleep===true),'Invalid automatic step');
    if (input.type === 'ktInteract') validateInteraction(input.data);
    if (['move', 'movestairs', 'setMoveDirection'].includes(input.type)) {
      const dir = input.data.dir;
      ensure(plain(dir) && Number.isInteger(dir.x) && Number.isInteger(dir.y) && Math.abs(dir.x) <= 1 && Math.abs(dir.y) <= 1, 'Invalid movement direction');
    }
    if (input.type === 'tick' || input.type === 'move' || input.type === 'movestairs') {
      ensure(Number.isFinite(input.data.delta) && input.data.delta > 0 && input.data.delta <= 1, 'Invalid turn duration');
    }
    if (input.type === 'consumable') ensure(Number.isInteger(input.data.quantity) && input.data.quantity > 0 && input.data.quantity <= 100, 'Invalid item quantity');
    return clone(input);
  }
  function validateCosmetic(text){
    ensure(typeof text==='string'&&text.length<=256*1024,'Invalid cosmetic data');const value=JSON.parse(text);let nodes=0;
    function scan(v,depth=0){ensure(++nodes<=16000&&depth<24,'Cosmetic data too complex');if(v&&typeof v==='object'){ensure(Object.keys(v).length<=1024,'Cosmetic collection too large');for(const [k,x] of Object.entries(v)){ensure(!forbidden.has(k),'Unsafe cosmetic property');scan(x,depth+1);}}else ensure(v===null||typeof v==='string'||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v),'Invalid cosmetic value');}
    scan(value);ensure(plain(value)&&typeof value.appearance==='string','Invalid cosmetic appearance');
    const items=JSON.parse(value.appearance);scan(items);ensure(Array.isArray(items)&&items.length<=512,'Invalid cosmetic items');
    for(const item of items)ensure(plain(item)&&typeof item.Model==='string'&&item.Model.length<=200,'Remote model definitions are not allowed');
    if(value.defaultDress!==undefined)ensure(Array.isArray(value.defaultDress)&&value.defaultDress.length<=512,'Invalid default dress');
    return value;
  }
  const cryptoAPI=()=>root.crypto;
  const encoder=new TextEncoder();
  const decodePacket=bytes=>new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  async function readReply(response,limit){
    const reader=response.body?.getReader();
    ensure(reader,'Missing relay response');
    const chunks=[];let size=0;
    try{
      const length=response.headers.get('content-length');
      ensure(length===null||(/^\d+$/.test(length)&&Number(length)<=limit),'Relay reply too large');
      for(;;){
        const {done,value}=await reader.read();
        if(done)break;
        size+=value.byteLength;
        ensure(size<=limit,'Relay reply too large');
        chunks.push(value);
      }
    }catch(error){await reader.cancel().catch(()=>{});throw error;}
    finally{reader.releaseLock();}
    const result=new Uint8Array(size);let offset=0;
    for(const part of chunks){result.set(part,offset);offset+=part.length;}
    return result;
  }
  // One ephemeral client key per exchange. The host public key comes
  // from the invitation, never from an unauthenticated discovery reply.
  const curve={name:'ECDH',namedCurve:'P-256'};
  async function keyPair(){
    const subtle=cryptoAPI().subtle;
    const pair=await subtle.generateKey(curve,false,['deriveBits']);
    const raw=new Uint8Array(await subtle.exportKey('raw',pair.publicKey));
    return {privateKey:pair.privateKey,pin:Array.from(raw,b=>b.toString(16).padStart(2,'0')).join('')};
  }
  async function channel(pair,pin,path){
    ensure(/^04[0-9a-f]{128}$/.test(pin),'Invalid invitation key');
    const subtle=cryptoAPI().subtle;
    const peer=await subtle.importKey('raw',Uint8Array.from(pin.match(/../g),x=>parseInt(x,16)),curve,false,[]);
    const shared=await subtle.deriveBits({name:'ECDH',public:peer},pair.privateKey,256);
    const base=await subtle.importKey('raw',shared,'HKDF',false,['deriveKey']);
    async function key(direction){
      return subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:encoder.encode('KinksTogether v12'),info:encoder.encode(direction+path)},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    }
    return {
      async seal(text,direction){
        const iv=cryptoAPI().getRandomValues(new Uint8Array(12));
        const data=await subtle.encrypt({name:'AES-GCM',iv},await key(direction),encoder.encode(text));
        const out=new Uint8Array(data.byteLength+12);out.set(iv);out.set(new Uint8Array(data),12);return out;
      },
      async open(data,direction){
        ensure(data.byteLength>=28,'Truncated reply');
        return decodePacket(await subtle.decrypt({name:'AES-GCM',iv:data.subarray(0,12)},await key(direction),data.subarray(12)));
      }
    };
  }
  const api = { keyPair, channel, readReply, decodePacket, parsePacket, VERSION, MAX_ACTIVE, MAX_CHARACTERS, MAX_ARRAY_LENGTH, ensure, plain, pack, unpack, clone, validateInput, prepareInput, validateCosmetic, validateInteraction, inputTypes, tradeTypes, entityInputs };
  root.KinksTogetherCore = api;
})(globalThis);

/* Kinks Together. Copyright (c) 2026. SPDX-License-Identifier: MIT */
(function(root){
  'use strict';
  const bytes = text => new TextEncoder().encode(text);
  const hex = buffer => [...new Uint8Array(buffer)].map(b=>b.toString(16).padStart(2,'0')).join('');
  // HTTP LAN pages may lack SubtleCrypto. This SHA-256 fallback keeps profile
  // identity and asset verification available without a native helper.
  function sha256(input) {
    const K=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    const H=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    const data=new Uint8Array(Math.ceil((input.length+9)/64)*64);data.set(input);data[input.length]=128;
    const view=new DataView(data.buffer);view.setUint32(data.length-8,Math.floor(input.length/0x20000000));view.setUint32(data.length-4,input.length*8);
    const rot=(v,n)=>(v>>>n)|(v<<(32-n)),w=new Int32Array(64);
    for(let offset=0;offset<data.length;offset+=64){
      for(let i=0;i<16;i++)w[i]=view.getInt32(offset+4*i);
      for(let i=16;i<64;i++){const x=w[i-15],y=w[i-2];w[i]=(w[i-16]+(rot(x,7)^rot(x,18)^(x>>>3))+w[i-7]+(rot(y,17)^rot(y,19)^(y>>>10)))|0;}
      let [a,b,c,d,e,f,g,h]=H;
      for(let i=0;i<64;i++){const t=(h+(rot(e,6)^rot(e,11)^rot(e,25))+((e&f)^(~e&g))+K[i]+w[i])|0,u=((rot(a,2)^rot(a,13)^rot(a,22))+((a&b)^(a&c)^(b&c)))|0;h=g;g=f;f=e;e=(d+t)|0;d=c;c=b;b=a;a=(t+u)|0;}
      [a,b,c,d,e,f,g,h].forEach((v,i)=>H[i]=(H[i]+v)|0);
    }
    const out=new Uint8Array(32),result=new DataView(out.buffer);H.forEach((v,i)=>result.setInt32(i*4,v));return out;
  }
  async function hashBytes(data){return root.crypto.subtle?hex(await root.crypto.subtle.digest('SHA-256',data)):hex(sha256(data));}
  async function digest(text) { return hashBytes(bytes(text)); }
  function secret() { const value=new Uint8Array(32);root.crypto.getRandomValues(value);return hex(value); }
  async function identity(storage) {
    let value=storage.getItem('KinksTogether:profile');
    if(!value){value=secret();storage.setItem('KinksTogether:profile',value);}
    if(!/^[a-f0-9]{64}$/.test(value))throw new Error('Invalid saved multiplayer profile');
    return {id:await digest(value),async token(campaign){
      if(!root.crypto.subtle){const key=bytes(value),inner=new Uint8Array(64+bytes('KinksTogether:'+campaign).length),outer=new Uint8Array(96);inner.fill(0x36,0,64);outer.fill(0x5c,0,64);for(let i=0;i<key.length;i++){inner[i]^=key[i];outer[i]^=key[i];}inner.set(bytes('KinksTogether:'+campaign),64);outer.set(sha256(inner),64);return hex(sha256(outer));}
      const key=await root.crypto.subtle.importKey('raw',bytes(value),{name:'HMAC',hash:'SHA-256'},false,['sign']);
      return hex(await root.crypto.subtle.sign('HMAC',key,bytes('KinksTogether:'+campaign)));
    }};
  }
  const api={digest,secret,identity,hex,hashBytes,sha256};root.KinksTogetherProfile=api;
})(globalThis);

/* Kinks Together. Copyright (c) 2026. SPDX-License-Identifier: MIT */
(function(root){
  'use strict';
  const core=root.KinksTogetherCore;
  function readSaveData(read, code) {
    const decode = read('KinkyDungeonDecompressSave');
    return JSON.parse(decode ? decode(code, undefined, false) : read('LZString').decompressFromBase64(code));
  }
  class HostSaves {
    constructor(read,write,onError=()=>{}) { this.read=read;this.write=write;this.onError=onError;this.loaded=null;this.committed=null;this.native=null;this.slot=null;this.timer=null;this.pending=null;this.saving=null;this.previousSlot=null; }
    ensureModel() {
      const C=this.read('KinkyDungeonPlayer'),models=this.read('KDCurrentModels'),Container=this.read('ModelContainer');
      if(C&&models&&Container&&!models.has(C)){const model=new Container(C,new Map(),new Map(),new Map(),this.read('KDGeneratePoseArray')?.()||{});model.Mods.set('0,0,1',[]);model.EndMods.set('0,0,1',[]);models.set(C,model);this.read('UpdateModels')?.(C);}
    }
    install() {
      const save=this.read('KinkyDungeonSaveGame'),generate=this.read('KinkyDungeonGenerateSaveData'),load=this.read('KinkyDungeonLoadGame'),start=this.read('KinkyDungeonStartNewGame');
      this.generate=generate;
      // KD 5.5.14 passes compressed legacy arrays straight to AppearanceItemParse on menu exit.
      const restore=this.read('CharacterAppearanceRestore'),lz=this.read('LZString');
      if(restore&&lz)this.write('CharacterAppearanceRestore',function(character,backup,...args){
        if(typeof backup==='string'&&!/^\s*[\[{]/.test(backup)){
          const decoded=lz.decompressFromBase64(backup);
          if(decoded&&/^\s*\[/.test(decoded))backup=decoded;
        }
        return restore.call(this,character,backup,...args);
      });
      if(load)this.write('KinkyDungeonLoadGame',(...args)=>{
        let extension=null;
        try{const code=args[0]||root.localStorage.getItem('KinkyDungeonSave')||this.read('loadedsaveslots')?.[(this.read('KDSaveSlot')||1)-1];if(code)extension=readSaveData(this.read,code).KinksTogether;}catch{}
        core.ensure(!extension||extension.version===2,'Unsupported Kinks Together save version');
        this.ensureModel();this.loadingExtension=extension;let result;try{result=load(...args);}finally{this.loadingExtension=null;}
        if(result){this.loaded=extension?.version===2?extension:null;this.slot=this.loaded?this.read('KDSaveSlot'):null;}
        return result;
      });
      if(start)this.write('KinkyDungeonStartNewGame',(...args)=>{if(!args[0]){this.loaded=null;this.committed=null;this.slot=null;}this.ensureModel();return start(...args);});
      if(generate)this.write('KinkyDungeonGenerateSaveData',()=>{
        if(this.committed&&this.native)return JSON.parse(JSON.stringify(this.native));
        const data=generate();if(this.loaded||this.loadingExtension)data.KinksTogether=this.loaded||this.loadingExtension;return data;
      });
      if(save)this.write('KinkyDungeonSaveGame',(toString=false)=>{
        if((this.loaded||this.loadingExtension)&&!this.committed)return toString?this.read('KinkyDungeonGenerateSaveData')():undefined;
        return save(toString);
      });
    }
    // The stock opener resolves undefined on error. Use the same database
    // and schema, but preserve the IndexedDB failure for the host dialog.
    async withStore(mode, operation) {
      const name=this.read('KDGameSaveDBStoreName');
      const db=await new Promise((resolve,reject)=>{
        const request=root.indexedDB.open(name);
        let blocked=false;
        request.onblocked=()=>{
          blocked=true;
          reject(new Error('Save database is busy. Close other windows using this profile and retry.'));
        };
        request.onupgradeneeded=()=>{
          if(blocked){request.transaction.abort();return;}
          const database=request.result;
          if(!database.objectStoreNames.contains(name))database.createObjectStore(name,{autoIncrement:true});
        };
        request.onerror=()=>{
          const error=request.error;
          reject(new Error('Cannot open save database ('+error.name+'). Restart windows sharing this profile. '+error.message));
        };
        request.onsuccess=()=>{
          if(blocked)request.result.close();
          else resolve(request.result);
        };
      });
      try {
        return await new Promise((resolve,reject)=>{
          const tx=db.transaction(name,mode);
          const requests=operation(tx.objectStore(name));
          tx.oncomplete=()=>resolve(requests.map(request=>request.result));
          tx.onabort=()=>reject(tx.error || new Error('Party save transaction aborted'));
        });
      } finally {
        db.close();
      }
    }
    slotCount(){
      return (this.read('saveSlotsPerPage')||10)*(this.read('maxSaveSlotPages')||10);
    }
    async savedSlots(){
      const rows=await this.withStore('readonly',store=>
        Array.from({length:this.slotCount()},(_,index)=>store.get('save_'+(index+1))));
      return rows.map(row=>row?.content);
    }
    async begin(resume=false) {
      core.ensure(!this.read('KDSaveBusy')&&!this.read('KDSaveQueue')?.length,'Wait for the current save to finish, then host again.');
      this.previousSlot=this.read('KDSaveSlot');this.resuming=resume;
      const [existing]=await this.withStore('readonly',store=>[store.getAllKeys()]);
      if(resume&&this.slot)return this.slot;
      const keys=new Set(existing);
      for(let slot=1;slot<=this.slotCount();slot++){
        if(slot===this.previousSlot || keys.has('save_'+slot))continue;
        this.slot=slot;
        return slot;
      }
      throw new Error('No empty save slot. Free a slot before hosting a new party.');
    }
    commit(extension) {
      core.ensure(this.slot,'No party save slot');
      // Capture only after the relay commits a complete round or roster.
      const native=this.generate();native.KinksTogether=extension;
      this.native=JSON.parse(JSON.stringify(native));this.committed=this.native.KinksTogether;
      this.pending=this.native;
      // Continuous ticks must neither starve the autosave nor compress a
      // complete dungeon on every tick. Explicit save/leave still flush now.
      if(!this.timer)this.timer=setTimeout(()=>void this.flush().catch(error=>this.onError(error)),2500);
    }
    async flush() {
      clearTimeout(this.timer);this.timer=null;
      if(this.saving){await this.saving;if(!this.pending)return;}
      if(!this.pending)return;
      const snapshot=this.pending;this.pending=null;
      const perform=async()=>{
        const codec=this.read('LZString'),compress=this.read('KinkyDungeonCompressSave'),json=JSON.stringify(snapshot);
        const code=compress?await compress(json):codec.compressToBase64(json);
        await this.withStore('readwrite',store=>[store.put({content:code},'save_'+this.slot)]);
        const slots=this.read('loadedsaveslots');if(slots)slots[this.slot-1]=code;
        const names=this.read('loadedsaveNames');if(names)names[this.slot-1]=snapshot.KDGameData?.PlayerName;this.onSaved?.();
      };
      this.saving=perform();
      try{await this.saving;}catch(error){this.pending ||= snapshot;throw error;}finally{this.saving=null;}
      if(this.pending)await this.flush();
    }
    end() { clearTimeout(this.timer);this.write('KDSaveSlot',this.previousSlot);this.loaded=this.resuming?this.committed||this.loaded:null;this.committed=null;this.native=null;if(!this.resuming)this.slot=null; }
  }
  const api={HostSaves,readSaveData};root.KinksTogetherSaves=api;
})(globalThis);

/* Kinks Together. Copyright (c) 2026. SPDX-License-Identifier: MIT */
(function(root){
  'use strict';
  const core=root.KinksTogetherCore;
  class AppearanceClient {
    constructor(a,read,request){this.a=a;this.read=read;this.request=request;this.images=new Map();this.sources=new Map();this.last='';this.lastCapture=0;this.busy=false;this.error=null;this.closed=false;this.lastSprites=new Map();this.lastPortraits=new Map();}
    capture(kind){
      const renderer=this.read('PIXIapp')?.renderer,C=this.read('KinkyDungeonPlayer'),model=this.read('KDCurrentModels')?.get(C);
      core.ensure(renderer&&model,'Original character renderer unavailable');
      // The stock character mesh contains both its base render texture and
      // child meshes for body/clothing layers. Export the composed mesh.
      const targetZoom=kind==='sprite'?(this.read('KinkyDungeonGridSizeDisplay')||72)/1100:1;
      let candidates=[...model.Containers.values()].filter(info=>info.RenderTexture?.valid&&info.Zoom>0);
      if(kind==='sprite'){
        const chibis=candidates.filter(info=>info.Zoom>=targetZoom*.5&&info.Zoom<=targetZoom*2);
        if(chibis.length)candidates=chibis;
      }
      const info=candidates.sort((a,b)=>Math.abs(a.Zoom-targetZoom)-Math.abs(b.Zoom-targetZoom))[0];
      core.ensure(info,'Character image is not ready');
      const canvas=renderer.extract.canvas(info.Mesh),pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      let left=canvas.width,top=canvas.height,right=-1,bottom=-1;
      for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++)if(pixels[(y*canvas.width+x)*4+3]>2){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}
      core.ensure(right>=left&&bottom>=top,'Character image is not ready');
      const target=root.document.createElement('canvas');target.width=kind==='sprite'?128:256;target.height=kind==='sprite'?128:512;
      const width=right-left+1,height=bottom-top+1,pad=kind==='sprite'?4:8,scale=Math.min((target.width-2*pad)/width,(target.height-2*pad)/height);
      const ctx=target.getContext('2d');ctx.imageSmoothingEnabled=false;
      if(info.Mesh.scale.x<0){ctx.translate(target.width,0);ctx.scale(-1,1);}
      ctx.drawImage(canvas,left,top,width,height,(target.width-width*scale)/2,(target.height-height*scale)/2,width*scale,height*scale);
      return target.toDataURL('image/png').split(',')[1];
    }
    async hash(png){const data=Uint8Array.from(root.atob(png),c=>c.charCodeAt(0));return root.KinksTogetherProfile.hashBytes(data);}
    async upload(png){const hash=await this.hash(png);await this.request('/asset',{hash,png});this.sources.set(hash,png);return hash;}
    async update(force=false){
      if(this.closed)return;
      if(this.busy){if(force){await this.currentUpdate;return this.update(true);}return;}
      if(!force&&Date.now()-this.lastCapture<1000)return;
      this.busy=true;this.currentUpdate=new Promise(resolve=>{this.updateDone=resolve;});this.lastCapture=Date.now();
      try{
        const C=this.read('KinkyDungeonPlayer'),data=this.read('KDGameData'),model=this.read('KDCurrentModels')?.get(C);
        const cosmetic=this.a.captureCosmetic();
        this.a.rememberCosmetic?.(cosmetic);
        const signature=JSON.stringify([cosmetic,model?.Poses,this.read('KDFlipPlayer'),data?.Outfit,this.read('KinkyDungeonCurrentDress')]);
        if(!force&&signature===this.last)return;
        await this.request('/asset/reset',{});
        const sprite=await this.upload(this.capture('sprite'));if(this.closed)return;
        const portrait=await this.upload(this.capture('portrait'));if(this.closed)return;
        await this.request('/appearance',{appearance:{sprite,portrait},cosmetic});this.last=signature;this.error=null;
      }catch(error){this.error=error.message;}finally{this.busy=false;this.updateDone();}
    }
    async sync(appearances){
      let failed=false;
      for(const a of Object.values(appearances||{}))for(const hash of [a.sprite,a.portrait]){
        if(this.images.has(hash)||this.closed)continue;
        try{let png=this.sources.get(hash);if(!png){const result=await this.request('/asset/get',{hash});png=result.png;core.ensure(await this.hash(png)===hash,'Downloaded image checksum mismatch');this.sources.set(hash,png);}
          const url='data:image/png;base64,'+png,texture=this.read('PIXI').Texture.from(url);
          if(!texture.baseTexture.valid)await new Promise((resolve,reject)=>{texture.baseTexture.once('loaded',resolve);texture.baseTexture.once('error',reject);});
          if(this.closed){texture.destroy(true);return;}this.images.set(hash,{texture,url});
        }catch(error){failed=true;this.error=error.message;}
      }
      for(const [id,a] of Object.entries(appearances||{})){if(this.images.has(a.sprite))this.lastSprites.set(Number(id),a.sprite);if(this.images.has(a.portrait))this.lastPortraits.set(Number(id),a.portrait);}
      if(!failed)this.error=null;
      // A visible sprite can survive until the next game draw. Switch it before
      // freeing its old texture so the PIXI ticker never renders a destroyed image.
      for(const [id,hash] of this.lastSprites){const sprite=this.read('kdpixisprites')?.get('kt-avatar-'+id),image=this.images.get(hash);if(sprite&&image)sprite.texture=image.texture;}
      const used=new Set(Object.values(appearances||{}).flatMap(a=>[a.sprite,a.portrait]));for(const hash of [...this.lastSprites.values(),...this.lastPortraits.values()])used.add(hash);
      for(const [hash,value] of this.images)if(!used.has(hash)){value.texture.destroy(true);this.images.delete(hash);}
      for(const hash of this.sources.keys())if(!used.has(hash))this.sources.delete(hash);
    }
    draw(player,x,y,size){
      const hash=this.a.appearances[player.id]?.sprite,image=this.images.get(hash)||this.images.get(this.lastSprites.get(player.id));if(!image)return false;
      const PIXI=this.read('PIXI'),sprites=this.read('kdpixisprites'),board=this.read('kdstatusboard'),id='kt-avatar-'+player.id;
      let sprite=sprites.get(id);if(!sprite){sprite=new PIXI.Sprite(image.texture);sprites.set(id,sprite);board.addChild(sprite);}else sprite.texture=image.texture;
      sprite.visible=true;sprite.x=x;sprite.y=y;sprite.width=size;sprite.height=size;sprite.zIndex=11;
      this.read('kdSpritesDrawn')?.set?.(id,true);return true;
    }
    hide(){const sprites=this.read('kdpixisprites');for(const p of this.a.roster){const sprite=sprites?.get('kt-avatar-'+p.id);if(sprite)sprite.visible=false;}}
    save(appearances=this.a.appearances){const used=new Set(Object.values(appearances).flatMap(a=>[a.sprite,a.portrait]));return Object.fromEntries([...this.sources].filter(([hash])=>used.has(hash)));}
    restore(assets){for(const [hash,png] of Object.entries(assets||{}))this.sources.set(hash,png);}
    dispose(){this.closed=true;this.hide();const sprites=this.read('kdpixisprites');for(const p of this.a.roster){const key='kt-avatar-'+p.id,sprite=sprites?.get(key);if(sprite){sprite.destroy();sprites.delete(key);}}for(const image of this.images.values())image.texture.destroy(true);this.images.clear();this.sources.clear();}
  }
  const api={AppearanceClient};root.KinksTogetherAppearance=api;
})(globalThis);

/* Kinks Together. Copyright (c) 2026. SPDX-License-Identifier: MIT */
(function(root) {
  'use strict';
  const core = root.KinksTogetherCore;
  const names = ['KDMapData','KDCurrentWorldSlot','MiniGameKinkyDungeonLevel','MiniGameKinkyDungeonCheckpoint','KDCommanderRoles','KDUniqueBulletHits','KDMapExtraData','KinkyDungeonGrid_Last','KDSparseLightCache','KDLightBlockers'];
  const cacheNames = ['KDPathCache','KDEnemyCache','KDEnemiesCache','KDThoughtBubbles','KDRestraintsCache','KinkyDungeonTargetTile','KinkyDungeonTargetTileLocation'];
  class WorldContexts {
    constructor(a,read,write) { this.a=a;this.read=read;this.write=write;this.maps=new Map();this.locations=new Map();this.maintenance=new Set();this.visited=new Set();this.store();this.locations.set(a.active,this.current); }
    key(state) { const slot=state.KDCurrentWorldSlot||{x:0,y:state.MiniGameKinkyDungeonLevel||0};return JSON.stringify([slot.x||0,slot.y||0,state.KDMapData.RoomType||'']); }
    capture() { return Object.fromEntries(names.map(name=>[name,this.read(name)]).filter(([,v])=>v!==undefined)); }
    store() {
      const state=this.capture(),key=this.key(state);this.maps.set(key,state);this.current=key;
      const world=this.read('KDWorldMap');if(world){const [x,y,room]=JSON.parse(key);world[x+','+y] ||= {x,y,data:{}};world[x+','+y].data[room]=state.KDMapData;}
      return key;
    }
    load(key) {
      core.ensure(this.maps.has(key),'Missing party map');
      if(this.current===key && this.read('KDMapData')===this.maps.get(key).KDMapData)return;
      const state=this.maps.get(key);
      for(const name of names)if(Object.hasOwn(state,name))this.write(name,state[name]);
      for(const name of cacheNames)this.write(name,name==='KinkyDungeonTargetTile'?null:name==='KinkyDungeonTargetTileLocation'?'':new Map());
      this.current=key;this.store();for(const enemy of this.read('KDMapData').Entities||[])this.read('KDUnPackEnemy')?.(enemy);this.a.refresh();
    }
    location(id) { return this.locations.get(id)||this.current; }
    syncPersonal(data=this.read('KDGameData')) {
      const map=this.read('KDMapData'),slot=this.read('KDCurrentWorldSlot');if(!data||!map)return;
      data.RoomType=map.RoomType||'';data.MapMod=map.MapMod||'';
      const location=slot&&this.read('KDWorldMap')?.[slot.x+','+slot.y];
      if(Number.isFinite(location?.jx))data.JourneyX=location.jx;
      if(Number.isFinite(location?.jy))data.JourneyY=location.jy;
    }
    completeGeneration() {
      if(this.generating||!this.a.isHost||!(this.a.collecting||this.a.running)||this.read('KinkyDungeonState')!=='GenMap')return;
      const generate=this.read('KDGenMapCallback');core.ensure(typeof generate==='function','Missing stock map generation callback');
      // Stock defers this work to a renderer timer. Finish it while the actor's
      // globals are selected, before recording their location and publishing.
      this.write('KDGenMapCallback',null);
      this.generating=true;
      try{this.write('KinkyDungeonState',generate());}finally{this.generating=false;}
    }
    same(a,b=this.a.active) { const live=this.key(this.capture());return (a===this.a.active?live:this.location(a))===(b===this.a.active?live:this.location(b)); }
    enter(id) { this.store();if(!this.locations.has(id))this.locations.set(id,this.current);this.load(this.location(id));return this.current; }
    finish(id,before,previousData) {
      const after=this.store();this.locations.set(id,after);
      if(before!==after || previousData && previousData!==this.read('KDMapData')){
        const pair=this.a.interactions.carryPair(id);
        const followers=pair?.carrier===id?[pair.passenger]:[];
        if(!this.a.settings.individualMovement)followers.push(...this.a.roster.filter(p=>p.connected&&p.id!==id).map(p=>p.id));
        if(before===after)followers.push(...this.a.roster.filter(p=>p.connected&&this.location(p.id)===before&&p.id!==id).map(p=>p.id));
        const anchor=this.a.personal.KinkyDungeonPlayerEntity.get(),journey=this.read('KDGameData');
        for(const other of new Set(followers)){
          this.locations.set(other,after);const data=this.a.characters.get(other)?.KDGameData;
          if(data&&journey){
            // A follower entered the same generated route. Their old graph can
            // otherwise describe different exits or skip the next perk room.
            for(const name of ['Journey','JourneyMap','JourneyProgression'])if(Object.hasOwn(journey,name))data[name]=core.clone(journey[name]);
            for(const name of ['HighestLevelCurrent','HighestLevel'])if(Number.isFinite(journey[name]))data[name]=Math.max(data[name]||0,journey[name]);
            data.JourneyTarget=null;data.UseJourneyTarget=false;
          }
          this.syncPersonal(data);const entity=this.a.entity(other);if(entity)Object.assign(entity,{x:anchor.x,y:anchor.y,visual_x:anchor.x,visual_y:anchor.y});
        }
        this.a.relocateOverlaps();this.a.interactions.syncCarried();
      }
    }
    discover() {
      for(const [slotKey,slot] of Object.entries(this.read('KDWorldMap')||{}))for(const [room,map] of Object.entries(slot.data||{})){
        const [x,y]=slotKey.split(',').map(Number),key=JSON.stringify([x,y,room]);
        if(!this.maps.has(key))this.maps.set(key,{KDMapData:map,KDCurrentWorldSlot:{x,y},MiniGameKinkyDungeonLevel:y,MiniGameKinkyDungeonCheckpoint:map.Checkpoint||this.read('MiniGameKinkyDungeonCheckpoint'),KDCommanderRoles:new Map(),KDUniqueBulletHits:new Map(),KDSparseLightCache:{},KDLightBlockers:new Map(),...(this.read('KDMapExtraData')?{KDMapExtraData:this.blankExtra(),KinkyDungeonGrid_Last:''}:{})});
      }
    }
    blankExtra() { return {Boringness:[],VisionGrid:[],ColorGrid:[],ShadowGrid:[],BrightnessGrid:[]}; }
    install() {
      const a=this.a;
      // Stock maintenance can visit overlapping floor ranges. Each operation
      // acts once per map per party round, including maps occupied by peers.
      for(const name of ['KDUpdateRepopQueue','KDRefillChests','UpdateRegiments','KDSpawnPersistentNPCs','KDWanderPersistentNPCs','KDRunPersistentNPCScripts'])a.hook(name,original=>(subject,...args)=>{
        if(!a.running)return original(subject,...args);
        let key;
        if(name==='KDUpdateRepopQueue'||name==='KDRefillChests')key=[...this.maps].find(([,s])=>s.KDMapData===subject)?.[0];
        else key=JSON.stringify([subject?.mapX||0,subject?.mapY||0,subject?.room||'']);
        if(name==='KDUpdateRepopQueue'&&this.visited.has(key)&&subject!==this.read('KDMapData'))return;
        const tag=name+':'+key;if(this.maintenance.has(tag))return;this.maintenance.add(tag);return original(subject,...args);
      });
      a.hook('KDSetWorldSlot',original=>(...args)=>{const result=original(...args);if(a.collecting||a.running){this.locations.set(a.active,this.store());a.syncPlayers();}return result;});
      a.hook('KDInitializeJourney',original=>(...args)=>{
        if(!a.isHost||!(a.collecting||a.running))return original(...args);
        // Each starting-hall portal initializes a solo journey and clears the
        // world registry. A later entrant must retain the party's visited rooms.
        const previous=this.read('KDWorldMap'),result=original(...args),world=this.read('KDWorldMap');
        if(previous&&world&&world!==previous)for(const [key,slot] of Object.entries(previous)){
          if(!world[key])world[key]=slot;
          else{world[key].data ||= {};for(const [room,map] of Object.entries(slot.data||{}))world[key].data[room] ||= map;}
        }
        return result;
      });
      a.hook('KDPruneWorld',original=>(...args)=>{
        const world=this.read('KDWorldMap'),pinned=new Map();
        for(const p of a.roster.filter(p=>p.connected)){const key=this.location(p.id),[x,y,room]=JSON.parse(key),slot=world?.[x+','+y];if(slot)pinned.set(x+','+y,slot);}
        const result=original(...args);for(const [key,slot] of pinned)if(!world[key])world[key]=slot;return result;
      });
      for(const name of ['KinkyDungeonCreateMap','KDLoadMapFromWorld'])a.hook(name,original=>(...args)=>{
        if(a.settings.individualMovement && a.roster.some(p=>p.connected&&this.same(p.id)&&a.entity(p.id)?.leash?.reason==='KinksTogether'&&(p.id===a.active||a.entity(p.id).leash.entity===-a.active))) {
          this.read('KinkyDungeonSendActionMessage')?.(10,'Release teammate leashes before changing floors.','#ffc8c8',2);return false;
        }
        const slot=this.read('KDCurrentWorldSlot')||{x:0,y:0};
        const destination=name==='KinkyDungeonCreateMap'?[args[7]?.x??slot.x,args[7]?.y??slot.y,args[1]||'']:[args[4]?0:args[0],args[1],args[2]||''];
        const key=JSON.stringify(destination);
        // Stock shops regenerate on entry. Reuse a room while a friend is
        // inside it, preserving NPCs, purchases and that player's map.
        if(name==='KinkyDungeonCreateMap'&&a.isHost&&(a.collecting||a.running)&&this.maps.has(key)&&a.roster.some(p=>p.connected&&p.id!==a.active&&this.location(p.id)===key))args[8]=true;
        if(this.read('KDMapExtraData'))this.write('KDMapExtraData',this.maps.get(JSON.stringify(destination))?.KDMapExtraData||this.blankExtra());
        if(this.read('KDSparseLightCache')!==undefined)this.write('KDSparseLightCache',this.maps.get(JSON.stringify(destination))?.KDSparseLightCache||{});
        if(this.read('KDLightBlockers')!==undefined)this.write('KDLightBlockers',this.maps.get(JSON.stringify(destination))?.KDLightBlockers||new Map());
        return original(...args);
      });
    }
    wire(state) {
      const result={...state},map=state.KDMapData;
      result.KDMapData={...map,Entities:(map.Entities||[]).map(e=>({...e,Enemy:e.modified?e.Enemy:e.Enemy?{name:typeof e.Enemy==='string'?e.Enemy:e.Enemy.name}:undefined}))};
      return core.pack(result);
    }
    save() { this.store();this.discover();return {maps:Object.fromEntries([...this.maps].map(([k,s])=>[k,this.wire(s)])),locations:Object.fromEntries(this.locations)}; }
    restore(saved) {
      this.maps=new Map(Object.entries(saved.maps).map(([k,v])=>[k,core.unpack(v)]));
      for(const [key,state] of this.maps){delete state.KDPersonalAlt;state.KDSparseLightCache ||= {};state.KDLightBlockers ||= new Map();core.ensure(this.key(state)===key,'Invalid saved map identity');for(const enemy of state.KDMapData.Entities||[])this.read('KDUnPackEnemy')?.(enemy);}
      this.locations=new Map(Object.entries(saved.locations).map(([id,key])=>[Number(id),key]));
      this.current=null;this.load(this.location(this.a.active));
      const world=this.read('KDWorldMap')||{};for(const slot of Object.values(world))slot.data={};for(const [key,state] of this.maps){const [x,y,room]=JSON.parse(key);world[x+','+y] ||= {x,y,data:{}};world[x+','+y].data[room]=state.KDMapData;}this.write('KDWorldMap',world);
    }
  }
  const api={WorldContexts};root.KinksTogetherWorlds=api;
})(globalThis);

/* Kinks Together. Copyright (c) 2026. SPDX-License-Identifier: MIT */
(function(root){
  'use strict';
  const core=root.KinksTogetherCore;
  class SupportActions {
    constructor(p,check){this.p=p;this.check=check;this.reset();}
    get a(){return this.p.adapter;} get state(){return this.p.state;}
    reset(){this.p.state.escapes={};this.p.state.guards={};this.context=null;}
    call(name,...args){return this.p.call(name,...args);}
    actorState(id){return id===this.a.active?this.a.character():this.a.characters.get(id);}
    sp(id){return Number(this.actorState(id)?.KinkyDungeonStatStamina||0);}
    pay(id,n,action){this.check(this.sp(id)>=n,'Not enough SP');this.a.withPlayer(id,()=>this.call('KDChangeStamina','KinksTogether',action,'support',-n,true));}
    incoming(id){
      const pair=this.p.carryPair(id);
      if(pair?.passenger===id)return {holder:pair.carrier,subject:pair,kind:'carry'};
      const tether=this.a.entity(id)?.leash;
      if(tether?.reason==='KinksTogether')return {holder:-tether.entity,subject:tether,kind:'leash'};
      return null;
    }
    progress(id){const r=this.incoming(id);return r?Number(this.state.escapes[r.subject.ktControlId]||0):0;}
    resist(id){
      const r=this.incoming(id);this.check(r,'No teammate is holding you');this.p.member(r.holder);
      const key=r.subject.ktControlId ||= this.state.nextId++;
      let value=this.progress(id);
      if(value<100){
        this.check(!this.a.withPlayer(id,()=>this.p.stock('KDPlayerIsDisabled')?.()),'You must be able to struggle');
        this.pay(id,1,'resist');
        const free=this.a.withPlayer(id,()=>({upper:!this.p.stock('KinkyDungeonIsHandsBound')?.(false,true)&&!this.p.stock('KinkyDungeonIsArmsBound')?.(false,true),lower:!this.p.stock('KinkyDungeonLegsBlocked')?.()&&!this.p.stock('KDPlayerIsImmobilized')?.()}));
        const holder=this.actorState(r.holder);
        value=Math.min(100,value+Math.min(60,25+(free.upper?10:0)+(free.lower?10:0)+(!this.p.freeHands(r.holder)?15:0)+(this.sp(r.holder)<=Number(holder.KinkyDungeonStatStaminaMax||20)*.25?10:0)));
        this.state.escapes[key]=value;
      }
      let released=false;
      if(value>=100){
        if(r.kind==='leash'){this.p.breakLeash(id);released=true;}
        else {const tile=this.p.dropTile(r.subject);if(tile){this.p.endCarry(r.subject,tile);released=true;}}
        if(released)delete this.state.escapes[key];
      }
      this.p.spendTurn();this.p.event([id,r.holder],this.p.name(id)+(released?' escaped from '+this.p.name(r.holder)+'.':' struggled free: '+value+'/100.'+(value>=100?' Make space to get down.':'')));
    }
    holdFirm(id,target){
      const r=this.incoming(target);this.check(r?.holder===id,'You are not holding that teammate');this.check(this.p.freeHands(id),'You must be able to hold on');
      this.check(this.progress(target)<100,'They have already broken free; make space to put down');
      this.pay(id,1,'holdFirm');const key=r.subject.ktControlId ||= this.state.nextId++;
      this.state.escapes[key]=Math.max(0,Number(this.state.escapes[key]||0)-20);this.p.spendTurn();
      this.p.event([id,target],this.p.name(id)+' held firm; escape progress '+this.state.escapes[key]+'/100.');
    }
    takeLeash(from,to){
      const p=this.p; p.near(from,to);p.hands(from);this.check(!p.carryPair(to),'Put down the passenger first');
      const victim=this.a.entity(to),old=victim.leash;
      this.check(old?.entity>0&&old.reason!=='KinksTogether','That teammate has no NPC-held leash');
      const enemy=this.a.world.KDMapData.get().Entities.find(e=>e.id===old.entity);
      this.check(enemy&&enemy.hp>0,'The captor is no longer here');
      // Check prospective player-leash cycles before touching the NPC tether.
      const seen=new Set([to]);let leader=from;
      while(leader){this.check(!seen.has(leader),'Leashes cannot form a loop');seen.add(leader);const t=this.a.entity(leader)?.leash;leader=t?.reason==='KinksTogether'?-t.entity:null;}
      this.check(this.a.withPlayer(to,()=>p.stock('KDPlayerLeashable')?.(victim)),'A collar is required to take the leash');
      const quiet=this.a.withPlayer(from,()=>{
        const distance=Math.hypot(enemy.x-this.a.entity(from).x,enemy.y-this.a.entity(from).y);
        const vision=p.stock('KDEnemyVisionRadius')?.(enemy)||enemy.Enemy?.visionRadius||6;
        const radius=enemy.blind>0?Math.min(vision,Math.max(1.5,enemy.Enemy?.blindSight||0,enemy.Enemy?.playerBlindSight||0)):vision;
        if(!p.stock('KinkyDungeonCheckLOS')?.(enemy,this.a.entity(from),distance,radius,true,false))return true;
        const track=p.stock('KinkyDungeonTrackSneak');
        // Read the stock detection threshold in the rescuer's buff/perk context.
        // The captor's awareness of its prisoner alone does not reveal a helper.
        return !!track&&distance>Math.max(1.5,enemy.Enemy?.blindSight||0)&&track(enemy,0,this.a.entity(from),0)<=.99;
      });
      if(!quiet){
        this.pay(from,2,'takeLeash');enemy.aware=true;enemy.hostile=Math.max(enemy.hostile||0,10);
        p.stock('KinkyDungeonMakeNoise')?.(4,this.a.entity(from).x,this.a.entity(from).y);
        const weak=enemy.stun>0||enemy.freeze>0||p.stock('KDHelpless')?.(enemy);
        const random=p.stock('KDRandom');this.check(typeof random==='function','Stock RNG unavailable');
        if(random()>=(weak ? .75 : .5)){p.spendTurn();p.event([from,to],'The captor held onto '+p.name(to)+"'s leash.",false);return;}
      }
      this.a.withPlayer(to,()=>this.call('KDBreakTether',victim));
      try{p.attach(from,to);}catch(error){victim.leash=old;throw error;}
      const data=this.actorState(to).KDGameData;
      if(data.KinkyDungeonLeashingEnemy===enemy.id)data.KinkyDungeonLeashingEnemy=0;
      if(data.JailGuard===enemy.id)data.JailGuard=0;
      data.KinkyDungeonLeashedPlayer=0;
      const other=this.a.roster.some(m=>m.id!==to&&this.a.entity(m.id)?.leash?.entity===enemy.id);
      if(!other&&['leashCell','leashFurniture','leashTour','leash'].includes(enemy.IntentAction)){
        enemy.IntentAction='';enemy.IntentLeashPoint=null;enemy.playWithPlayer=0;
        p.stock('KinkyDungeonSetEnemyFlag')?.(enemy,'noResetIntent',0);
      }
      p.spendTurn();p.event([from,to],p.name(from)+(quiet?' quietly took ':' took ')+p.name(to)+"'s leash from the captor. Their restraints and jail status remain.");
    }
    guard(id,target){this.p.near(id,target);this.p.hands(id);this.pay(id,1,'guard');this.state.guards[id]={target,round:this.state.round};this.p.spendTurn();this.p.event([id,target],this.p.name(id)+' is guarding '+this.p.name(target)+' until their next action.');}
    intercept(target,attacker,bullet){
      if(this.intercepting)return null;
      if(bullet&&(bullet.bullet?.aoe||bullet.bullet?.spell?.aoe>0||bullet.bullet?.spell?.bulletAoE>0||bullet.bullet?.spell?.type==='beam'||bullet.bullet?.piercing||bullet.bullet?.passthrough||bullet.bullet?.spell?.type==='dot'))return null;
      if(bullet){const source=this.a.world.KDMapData.get().Entities.find(e=>e.id===bullet.bullet?.source);if(!(source?this.a.withPlayer(target,()=>this.p.stock('KDHostile')?.(source)):this.p.stock('KDFactionHostile')?.(bullet.bullet?.faction,'Player')))return null;}
      if(!bullet&&!this.a.withPlayer(target,()=>this.p.stock('KDHostile')?.(attacker)))return null;
      for(const id of Object.keys(this.state.guards).map(Number).sort((a,b)=>a-b)){
        const guard=this.state.guards[id];if(!this.a.sameMap(id,target)||guard.target!==target||!this.a.roster.some(m=>m.id===id&&m.connected)||!this.p.canAct(id)||this.sp(id)<2)continue;
        const actor=this.a.entity(id),victim=this.a.entity(target);
        if(Math.max(Math.abs(actor.x-victim.x),Math.abs(actor.y-victim.y))>1)continue;
        if(!bullet){const range=attacker?.Enemy?.attackRange||attacker?.Enemy?.range||1.5;if(Math.hypot(actor.x-attacker.x,actor.y-attacker.y)>Math.max(1.5,range))continue;}
        const canSee=this.p.stock('KinkyDungeonCheckPath');if(canSee&&!canSee(actor.x,actor.y,victim.x,victim.y,true,false))continue;
        this.pay(id,2,'intercept');delete this.state.guards[id];
        this.p.event([id,target],this.p.name(id)+' intercepted an attack aimed at '+this.p.name(target)+'.');return id;
      }
      return null;
    }
    onAction(id,input){delete this.state.guards[id];if(input?.type==='tick')return;for(const c of this.a.characters.values())if(c.KDGameData?.DelayedActions)c.KDGameData.DelayedActions=c.KDGameData.DelayedActions.filter(action=>!action.ktContext||action.ktContext.operator!==id&&action.ktContext.target!==id);}
    cleanup(){
      const connected=new Set(this.a.roster.filter(p=>p.connected).map(p=>p.id));
      for(const id of Object.keys(this.state.guards))if(!connected.has(+id)||!connected.has(this.state.guards[id].target))delete this.state.guards[id];
      const keys=new Set(this.a.roster.map(m=>this.incoming(m.id)?.subject.ktControlId).filter(Boolean).map(String));
      for(const key of Object.keys(this.state.escapes))if(!keys.has(key))delete this.state.escapes[key];
      for(const [id,c] of this.a.characters){if(c.KDGameData?.DelayedActions)c.KDGameData.DelayedActions=c.KDGameData.DelayedActions.filter(action=>!action.ktContext||connected.has(action.ktContext.operator)&&connected.has(action.ktContext.target));}
    }
    view(id){
      const held=this.incoming(id);const outgoing=this.a.roster.filter(m=>this.incoming(m.id)?.holder===id).map(m=>({id:m.id,name:m.name,progress:this.progress(m.id)}));
      return {allowItems:this.state.preferences[id]?.allowItems!==false,escape:held?{holder:held.holder,name:this.p.name(held.holder),kind:held.kind,progress:this.progress(id)}:null,holding:outgoing,guarding:this.state.guards[id]?.target||null};
    }
    fingerprint(item){const copy={...item};delete copy.quantity;delete copy.id;const variants=this.p.stock('KinkyDungeonConsumableVariants');return JSON.stringify(core.pack([copy,variants?.[item.inventoryVariant||item.name]]));}
    itemInfo(item){
      const definition=this.p.stock('KDConsumable')?.(item);if(!definition)return {usable:false,reason:'Unknown stock item',harmful:true};
      const type=definition.type;
      const helpful=type==='restore'&&!definition.isSubby&&!definition.sideEffects?.length&&!(definition.ap_instant>0||definition.ap_gradual>0||definition.sp_instant<0||definition.wp_instant<0||definition.mp_instant<0||definition.sp_gradual<0||definition.wp_gradual<0||definition.mp_gradual<0)||['shrineRemove','goldKey','charge','Lockpick','DiscPick','RedKey','BlueKey','CuffKeys','KeyCard'].includes(type)&&!definition.sideEffects?.length||type==='buff'&&definition.power>=0&&['NoArmsComp','NoVerbalComp','NoLegsComp'].includes(definition.buff)&&!definition.sideEffects?.length||['PotionStrength','PotionInvisibility','Ectoplasm','ElfCrystal','EnchantedGrinder','DivineTear'].includes(definition.name)&&!definition.sideEffects?.length;
      const effects=this.p.stock('KDConsumableEffects')||{};
      const usable=!['unusuable','recharge'].includes(type)&&(definition.itemEffect?!!this.p.stock('KDItemEffects')?.[definition.itemEffect]:!!effects[type]||['Lockpick','DiscPick','RedKey','BlueKey','CuffKeys','KeyCard'].includes(type)||['spell','targetspell','charge','buff','recharge','shrineRemove','goldKey'].includes(type));
      const spell=definition.spell?this.p.stock('KinkyDungeonFindSpell')?.(definition.spell,true):null;
      return {usable,reason:usable?'':'Stock item has no usable effect',harmful:!helpful||!!definition.isSubby||!!item.curse||!!item.events?.length,requiresRestraint:['Lockpick','DiscPick','RedKey','BlueKey','CuffKeys','KeyCard','RemoveCurseOrHex'].includes(type),area:!!(spell?.aoe>0||spell?.type==='dot'||spell?.effectTileAoE>0),type,definition};
    }
    itemAuthorized(from,to,item,accepted){
      const info=this.itemInfo(item);this.check(info.usable,info.reason);
      if(accepted)return info;
      if(!info.harmful&&this.state.preferences[to]?.allowItems!==false)return info;
      if(info.harmful&&this.p.communication(to))return info;
      return null;
    }
    useItem(from,to,data,accepted=false){
      const p=this.p;p.near(from,to);p.hands(from);const owned=p.owned(from,'consumable',data.item,1);
      const info=this.itemInfo(owned.item);this.check(info.usable,info.reason);
      this.p.owned(from,'consumable',data.item,Math.max(1,Number(info.definition.useQuantity??1)));
      const fingerprint=this.fingerprint(owned.item);this.check(!data.fingerprint||fingerprint===data.fingerprint,'The offered item changed; request permission again');
      if(!this.itemAuthorized(from,to,owned.item,accepted)){
        p.offer(from,to,'useItem',{item:data.item,itemType:'consumable',quantity:1,restraintId:data.restraintId,group:data.group,label:p.label(owned.item),fingerprint,harmful:info.harmful,area:info.area});
        p.event([from],'Asked to use '+p.label(owned.item)+' on '+p.name(to)+'.');return;
      }
      const variant=p.variants(from,to,owned.item);if(variant)variant.target[variant.key]=variant.definition;
      this.check(this.a.stockBridge,'Stock interaction bridge unavailable');
      const meta={kind:'item',operator:from,target:to,item:data.item,quantity:1,accepted,fingerprint,restraintId:data.restraintId,group:data.group};
      const result=this.a.stockBridge.useItem(meta);
      this.check(result!==false&&result!=='Fail'&&result!=='Impossible','Stock rules prevent using that item here');p.spendTurn();p.event([from,to],p.name(from)+' used '+p.label(owned.item)+' on '+p.name(to)+(info.area?' (stock area effects apply).':'.'));
    }
    process(id,data){
      switch(data.op){
        case 'resist':this.resist(id);return true;
        case 'holdFirm':this.holdFirm(id,data.targetId);return true;
        case 'takeLeash':this.takeLeash(id,data.targetId);return true;
        case 'guard':this.guard(id,data.targetId);return true;
        case 'useItem':this.useItem(id,data.targetId,data);return true;
        case 'allowItems':this.state.preferences[id]={...this.state.preferences[id],allowItems:data.allow};this.p.event([id],data.allow?'Helpful teammate items allowed.':'Helpful items require acceptance.');return true;
      }return false;
    }
  }
  const api={SupportActions};root.KinksTogetherSupport=api;
})(globalThis);

/* Kinks Together. Copyright (c) 2026. SPDX-License-Identifier: MIT */
(function(root){
  'use strict';
  const core=root.KinksTogetherCore;
  class StockBridge {
    constructor(adapter,read,write){this.a=adapter;this.read=read;this.write=write;this.context=null;}
    get p(){return this.a.interactions;}
    get s(){return this.p.support;}
    run(meta,fn){
      this.p.near(meta.operator,meta.target);this.p.hands(meta.operator);
      if(meta.kind==='tool'){
        if(meta.item){const owned=this.p.owned(meta.operator,'consumable',meta.item);this.s.check(this.s.itemAuthorized(meta.operator,meta.target,owned.item,meta.accepted),'Item permission changed');this.s.check(!meta.fingerprint||meta.fingerprint===this.s.fingerprint(owned.item),'The offered tool changed');}
        this.s.check(this.p.state.preferences[meta.target]?.allowHelp!==false,'Help is disabled');
        const selected=this.p.selected(meta.target,meta.restraintId,meta.group);
        this.s.check(!this.read('KDGetCurse')?.(selected.item),'Use the original curse removal rules');
      }else{
        const owned=this.p.owned(meta.operator,'consumable',meta.item,1);
        const usage=this.s.itemInfo(owned.item);this.p.owned(meta.operator,'consumable',meta.item,Math.max(1,Number(usage.definition?.useQuantity??1)));
        this.s.check(!meta.fingerprint||meta.fingerprint===this.s.fingerprint(owned.item),'The item changed since permission was granted');
        this.s.check(this.s.itemAuthorized(meta.operator,meta.target,owned.item,meta.accepted),'Item permission changed');
        if(meta.restraintId)this.p.selected(meta.target,meta.restraintId,meta.group);
      }
      return this.a.withPlayer(meta.target,()=>{
        const previous=this.context;this.context=meta;
        const originalInventory=this.read('KinkyDungeonInventory'),operator=this.a.characters.get(meta.operator);
        const inventory=new Map(originalInventory),restore={};
        let originalChoices;
        const gameData=this.read('KDGameData'),presentation={};
        if(meta.kind==='item'){for(const key of ['InventoryAction','InventoryActionContainer','UsingConsumable','CurseLevel'])presentation[key]={exists:Object.hasOwn(gameData,key),value:gameData[key]};gameData.InventoryAction='';gameData.InventoryActionContainer=[];gameData.UsingConsumable='';}
        const savedDraw=this.read('KinkyDungeonDrawState');
        const selectedSource=meta.kind==='item'?operator.KinkyDungeonInventory.get('consumable').get(meta.item):null;
        let selectedBucket;
        if(meta.kind==='tool'){
          inventory.set('consumable',meta.item?new Map([[meta.item,operator.KinkyDungeonInventory.get('consumable').get(meta.item)]]):operator.KinkyDungeonInventory.get('consumable'));inventory.set('weapon',operator.KinkyDungeonInventory.get('weapon'));
          for(const name of Object.keys(this.a.personal))if(/^(KinkyDungeonStat(Stamina|Will|Distraction)|KinkyDungeon(PlayerWeapon|PlayerDamage|WeaponVariants|PlayerBuffs|StatsChoice|PickBreakProgress))/.test(name)){
            restore[name]=this.a.personal[name].get();this.a.personal[name].set(operator[name]);
          }
        }else{
          originalChoices=this.read('KinkyDungeonStatsChoice');
          if(originalChoices instanceof Map){const operatorKeys=new Set(['WeakGrip','Psychic','SavourTheTaste']);const provider=operator.KinkyDungeonStatsChoice;this.write('KinkyDungeonStatsChoice',new Proxy(originalChoices,{get:(target,key)=>{if(key==='get'||key==='has')return name=>(operatorKeys.has(name)?provider:target)?.[key](name);const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}}));}
          selectedBucket=new Map(originalInventory.get('consumable'));selectedBucket.set(meta.item,selectedSource);inventory.set('consumable',selectedBucket);
        }
        this.write('KinkyDungeonInventory',inventory);
        try{return fn();}
        finally{
          if(meta.kind==='tool'){for(const [name,value] of Object.entries(restore)){this.a.characters.get(meta.operator)[name]=this.a.personal[name].get();this.a.personal[name].set(value);}if(meta.item){const source=operator.KinkyDungeonInventory.get('consumable'),loan=inventory.get('consumable');if(!loan.has(meta.item))source.delete(meta.item);for(const [key,item] of loan)source.set(key,item);}}
          else {
            const provider=operator.KinkyDungeonInventory.get('consumable'),recipient=originalInventory.get('consumable');
            if(!selectedBucket.has(meta.item)||Number(selectedSource.quantity)<=0)provider.delete(meta.item);
            for(const key of recipient.keys())if(key!==meta.item&&!selectedBucket.has(key))recipient.delete(key);
            for(const [key,item] of selectedBucket)if(key!==meta.item){
              recipient.set(key,item);
            }
          }
          for(const [key,entry] of Object.entries(presentation)){if(entry.exists)gameData[key]=entry.value;else delete gameData[key];}
          if(originalChoices)this.write('KinkyDungeonStatsChoice',originalChoices);
          this.write('KinkyDungeonInventory',originalInventory);if(savedDraw!==undefined)this.write('KinkyDungeonDrawState',savedDraw);
          this.context=previous;
        }
      });
    }
    assist(meta,selected){
      return this.run(meta,()=>{
        if(meta.method==='Pick'||meta.method==='Unlock')this.s.check(selected.item.lock,'That restraint is not locked');
        if(meta.method==='Cut'&&this.read('KDItemIsMagic')?.(selected.item))this.s.check(this.read('KinkyDungeonWeaponCanCut')?.(false,true),'A magical cutting tool is required');
        if(meta.method==='Cut')this.s.check(this.read('KinkyDungeonWeaponCanCut')?.(false,false),'You need a cutting tool');
        this.p.assistingTarget=meta.target;
        try{this.read('KinkyDungeonUpdateStruggleGroups')?.();return this.p.call('KinkyDungeonStruggle',meta.group,meta.method,selected.index);}
        finally{this.p.assistingTarget=null;}
      });
    }
    useItem(meta){
      const source=this.p.owned(meta.operator,'consumable',meta.item).item,info=this.s.itemInfo(source),c=info.definition;
      if(['Lockpick','DiscPick','RedKey','BlueKey','CuffKeys','KeyCard'].includes(c.type)){
        this.s.check(meta.restraintId,'Select the restraint to pick or unlock');
        return this.assist({...meta,kind:'tool',method:['Lockpick','DiscPick'].includes(c.type)?'Pick':'Unlock'},this.p.selected(meta.target,meta.restraintId,meta.group));
      }
      if(c.type==='RemoveCurseOrHex')this.s.check(meta.restraintId,'Select the restraint to remove its curse or hex');
      if(c.type==='targetspell'&&c.spell==='LeashSpell')return this.run(meta,()=>{this.p.attach(meta.operator,meta.target);return true;});
      // Targeted projectiles originate from the supplier; utility/self effects
      // execute in the recipient's context with only the selected item loaned.
      if(c.type==='targetspell'){
        const spell=this.read('KinkyDungeonFindSpell')?.(c.spell,true);this.s.check(spell,'Unknown stock item spell');
        if(['bolt','hit','dot','inert'].includes(spell.type))return this.a.withPlayer(meta.operator,()=>{
          const old=this.read('KinkyDungeonTargetingSpellItem'),before=new Set(this.a.world.KDMapData.get().Bullets||[]);
          this.write('KinkyDungeonTargetingSpellItem',c);
          try{
            const target=this.a.entity(meta.target),result=this.p.call('KinkyDungeonCastSpell',target.x,target.y,{...spell,friendlyfire:true},undefined,this.a.entity(meta.operator),undefined,'Player',{targetingSpellItem:c});
            for(const b of this.a.world.KDMapData.get().Bullets||[])if(!before.has(b)&&b.bullet){b.bullet.source=-meta.operator;b.ktTarget=meta.target;b.ktSupplier=meta.operator;}
            return !['Fail','Miscast'].includes(result?.result??result);
          }finally{this.write('KinkyDungeonTargetingSpellItem',old);}
        });
      }
      return this.run(meta,()=>{
        if(c.itemEffect){
          const special=this.read('KinkyDungeonSpellSpecials')?.useConsumable;this.s.check(typeof special==='function','Stock item action unavailable');
          const previous=this.read('KinkyDungeonTargetingSpellItem');this.write('KinkyDungeonTargetingSpellItem',source);
          try{const target=this.a.entity(meta.target);const result=special({quantity:1,itemEffect:c.itemEffect},null,target.x,target.y,target.x,target.y,this.a.entity(meta.operator));return result==='Cast';}
          finally{this.write('KinkyDungeonTargetingSpellItem',previous);}
        }
        const previous=this.castOutcome;this.castOutcome=null;
        try{const result=this.p.call('KinkyDungeonAttemptConsumable',meta.item,1,this.a.entity(meta.target),this.a.entity(meta.target).x,this.a.entity(meta.target).y);
          this.finishSelection(meta);
          return !['Fail','Miscast'].includes(this.castOutcome)&&result;
        }finally{this.castOutcome=previous;}
      });
    }
    finishSelection(meta){
      const data=this.read('KDGameData'),action=data.InventoryAction;
      if(!action||!['RemoveCurseOrHex','CuffKeys','RedKey','BlueKey','Lockpick','DiscPick'].includes(action))return;
      this.s.check(meta.restraintId,'Select a restraint for this item');
      const selected=this.p.selected(meta.target,meta.restraintId,meta.group),handler=this.read('KDInventoryAction')?.[action];
      this.s.check(handler?.click&&handler.valid(this.a.entity(meta.target),selected.item),'That item cannot be used on the selected restraint');
      handler.click(this.a.entity(meta.target),selected.item);data.InventoryAction='';data.UsingConsumable='';data.InventoryActionContainer=[];
    }
    install(){
      const a=this.a;
      for(const name of ['KinkyDungeonIsHandsBound','KinkyDungeonIsArmsBound','KinkyDungeonCanUseFeet','KDStandardConsumableHandsCheck'])a.hook(name,original=>(...args)=>{
        const meta=this.context;if(!meta||a.active!==meta.target)return original(...args);
        return a.withPlayer(meta.operator,()=>original(...args));
      });
      for(const name of ['KinkyDungeonChangeConsumable','KDChangeConsumable'])a.hook(name,original=>(...args)=>{
        const offset=name==='KDChangeConsumable'?3:0,meta=this.context;
        if(meta?.kind==='item'&&a.active===meta.target&&args[offset]?.name==='AncientPowerSourceSpent'&&args[offset+1]>0)return a.withPlayer(meta.operator,()=>original(...args));
        return original(...args);
      });
      a.hook('KinkyDungeonConsumableEffect',original=>(consumable,type,inv)=>{
        const meta=this.context;
        if(meta?.kind==='item'&&(type||consumable.type)==='targetspell'){
          const spell=this.read('KinkyDungeonFindSpell')?.(consumable.spell,true);
          this.s.check(spell,'Unknown stock spell');
          const old=this.read('KinkyDungeonTargetingSpellItem');this.write('KinkyDungeonTargetingSpellItem',consumable);
          try{const target=this.a.entity(meta.target),result=this.p.call('KinkyDungeonCastSpell',target.x,target.y,spell,undefined,target,undefined,'Player',{targetingSpellItem:consumable});this.castOutcome=result?.result??result;return result;}
          finally{this.write('KinkyDungeonTargetingSpellItem',old);}
        }
        return original(consumable,type,inv);
      });
      a.hook('KinkyDungeonLaunchBullet',original=>(...args)=>{
        const bullet=original(...args),meta=this.context;
        if(meta?.kind==='item'&&bullet?.bullet){bullet.bullet.source=-meta.operator;bullet.ktTarget=meta.target;bullet.ktSupplier=meta.operator;}
        return bullet;
      });
      a.hook('KDShowInventory',original=>(...args)=>this.context?.kind==='item'?undefined:original(...args));
      a.hook('KDAddDelayedAction',original=>action=>{
        if(this.context){
          action={...action,ktContext:core.clone(this.context)};
          if(this.context.kind==='item'&&action.data?.Name)action.data={...action.data,Name:this.context.item};
          if(action.data?.escapeData){const escapeData={...action.data.escapeData};delete escapeData.lockType;action.data={...action.data,escapeData};}
        }
        return original(action);
      });
      const commits=this.read('KDDelayedActionCommit');
      if(commits)for(const [name,original] of Object.entries(commits)){
        const replacement=action=>{
          if(!action.ktContext)return original(action);
          const meta=action.ktContext;
          try{return this.run(meta,()=>{
            if(meta.kind==='tool'){
              const selected=this.p.selected(meta.target,meta.restraintId,meta.group);action.data.index=selected.index;
              if(action.data.escapeData)action.data.escapeData.lockType=this.read('KDLocks')?.[selected.item.lock];
            }
            try{const result=original(action);if(meta.kind==='item')this.finishSelection(meta);return result;}
            finally{if(action.data?.escapeData)delete action.data.escapeData.lockType;}
          });}catch(error){if(error.constructor.name!=='InteractionError')throw error;this.p.event([meta.operator,meta.target],'Assistance interrupted: '+error.message,false);}
        };
        commits[name]=replacement;a.hooks.push(()=>{if(commits[name]===replacement)commits[name]=original;});
      }
    }
  }
  const api={StockBridge};root.KinksTogetherStockBridge=api;
})(globalThis);

/* Kinks Together. Copyright (c) 2026. SPDX-License-Identifier: MIT */
(function(root){
  'use strict';
  function patchMelee(original){
    const source=Function.prototype.toString.call(original);
    const anchor='let playerEvasion = 1.01 * (player.player)';
    if(source.split(anchor).length!==2)throw new Error('Unsupported KD melee attack shape; interception requires stock 5.4.92');
    const insertion='if (hit && player.player && AIData.attack.includes("Melee")) { player = globalThis.KinksTogetherCombatRuntime.melee(enemy, player); AIData.player = player; }\n                ';
    return new Function('return ('+source.replace(anchor,insertion+anchor)+');')();
  }
  function playerBlock(source,start,end,wrap){
    const from=source.indexOf(start),to=source.indexOf(end,from+start.length);
    if(from<0||to<0||source.indexOf(start,from+start.length)!==-1)throw new Error('Unsupported KD area effect shape; multiplayer requires stock 5.4.92');
    return source.slice(0,from)+wrap(source.slice(from,to))+source.slice(to);
  }
  function patchArea(original,kind){
    let source=Function.prototype.toString.call(original);
    const each=(origin,body)=>'globalThis.KinksTogetherCombatRuntime.forPlayers('+origin+', () => {\n'+body+'\n});\n';
    if(kind==='collision')source=playerBlock(source,'            if (bullet.bullet.aoe ? KDBulletAoECanHitEntity(bullet, KinkyDungeonPlayerEntity)','            let nomsg =',body=>{
      if(body.split('hitEnemy = true;').length!==2)throw new Error('Unsupported KD player collision shape');
      return 'hitEnemy = globalThis.KinksTogetherCombatRuntime.forPlayers(bullet, () => {\n'+body.replace('hitEnemy = true;','return true;')+'\nreturn false;\n}, !bullet.bullet.aoe);\n';
    });
    else if(kind==='buff')source=playerBlock(source,'            if (Math.sqrt((KinkyDungeonPlayerEntity.x - targetX)','            for (let e of KDMapData.Entities)',body=>each('{x:targetX,y:targetY}',body));
    else if(kind==='impact'){
      source=playerBlock(source,'\n            if (b.bullet.spell && (b.bullet.spell.playerEffect','\n            for (let enemy of KDMapData.Entities)',body=>each('b',body));
      source=playerBlock(source,'\n        if (b.bullet.spell && (b.bullet.spell.playerEffect','\n        for (let enemy of KDMapData.Entities)',body=>each('b',body));
    }
    return new Function('return ('+source+');')();
  }
  class CombatSupport {
    constructor(a,read){this.a=a;this.read=read;this.frames=[];this.defeats=new Map();}
    forPlayers(origin,call,stopOnHit=false){
      const a=this.a,candidates=a.localMembers().filter(p=>a.characters.has(p.id));
      candidates.sort((p,q)=>a.distance(origin,a.entity(p.id))-a.distance(origin,a.entity(q.id))||p.id-q.id);
      let hit=false;
      for(const p of candidates){const result=a.withPlayer(p.id,call);hit=!!result||hit;if(result&&stopOnHit)break;}
      return hit;
    }
    melee(enemy,player){
      const frame=this.frames.at(-1);if(!frame||frame.undo)return player;
      const target=this.a.roster.find(m=>this.a.entity(m.id)===player)?.id;if(!target)return player;
      const guard=this.a.interactions.support.intercept(target,enemy);if(!guard)return player;
      frame.target=guard;this.a.interactions.support.intercepting=true;frame.undo=this.a.enterPlayer(guard);return this.a.entity(guard);
    }
    install(){
      const a=this.a,s=a.interactions.support;
      if(a.isHost){
        const oldRuntime=root.KinksTogetherCombatRuntime;root.KinksTogetherCombatRuntime=this;
        a.hooks.push(()=>{if(root.KinksTogetherCombatRuntime===this){if(oldRuntime)root.KinksTogetherCombatRuntime=oldRuntime;else delete root.KinksTogetherCombatRuntime;}});
        // Iterate only the stock player-effect blocks. Replaying the complete
        // function would multiply NPC damage, tile effects and casting costs.
        for(const [name,kind] of [['KinkyDungeonBulletsCheckCollision','collision'],['KinkyDungeonBulletHit','impact'],['KinkyDungeonCastSpell','buff']]){
          a.hook(name,original=>patchArea(original,kind));
        }
      }
      a.hook('KDGetBaseBlock',original=>(entity,...args)=>{
        const definition=entity?.Enemy;
        if(!definition||definition.block!==undefined)return original(entity,...args);
        // Stock permits humanoids without a block stat, but its rate helper
        // adds undefined to the buff rate and poisons the entity with NaN.
        const owned=Object.hasOwn(definition,'block'),previous=definition.block;
        definition.block=0;
        try{return original(entity,...args);}finally{if(owned)definition.block=previous;else delete definition.block;}
      });
      if(a.isHost&&this.read('KinkyDungeonEnemyLoop')&&this.read('KinkyDungeonPlayerEvasion')){
        a.hook('KinkyDungeonEnemyLoop',original=>{
          const patched=patchMelee(original);
          return (...args)=>{const frame={previousFlag:s.intercepting,target:a.roster.find(m=>a.entity(m.id)===args[1])?.id};this.frames.push(frame);try{const result=patched(...args);if(result?.defeat&&frame.target)this.defeats.set(args[0].id,frame.target);return result;}finally{frame.undo?.();s.intercepting=frame.previousFlag;this.frames.pop();}};
        });
      }
      if(a.isHost){
        a.hook('KinkyDungeonUpdateEnemies',original=>(...args)=>{this.defeats.clear();return original(...args);});
        a.hook('KinkyDungeonDefeat',original=>(jail,enemy,...args)=>{const target=this.defeats.get(enemy?.id);this.defeats.delete(enemy?.id);return target&&a.characters.has(target)?a.withPlayer(target,()=>original(jail,enemy,...args)):original(jail,enemy,...args);});
      }
      a.hook('KDBulletCanHitEntity',original=>(bullet,entity,...args)=>entity?.player&&bullet.ktSupplier===-entity.id?false:original(bullet,entity,...args));
      a.hook('KDBulletID',original=>(bullet,entity)=>{const key=original(bullet,entity);return entity?.player&&a.roster.some(m=>a.entity(m.id)===entity)?key+':kt'+entity.id:key;});
      a.hook('KDBulletAlreadyHit',original=>(bullet,entity,suppressAdd)=>{
        if(!entity?.player||!a.roster.some(m=>a.entity(m.id)===entity))return original(bullet,entity,suppressAdd);
        if(!bullet)return false;
        const key='ktPlayer'+entity.id;bullet.alreadyHit ||= [];
        if(bullet.alreadyHit.includes(key))return true;
        if(!suppressAdd)bullet.alreadyHit.push(key);
        return false;
      });
      a.hook('KDBulletHitPlayer',original=>(bullet,player)=>{
        const target=a.roster.find(m=>a.entity(m.id)===player)?.id;
        const key=this.read('KDBulletID'),hits=this.read('KDUniqueBulletHits');
        if(target&&bullet.ktInterceptedTargets?.includes(target))return;
        const guard=target?s.intercept(target,null,bullet):null;
        if(!guard)return original(bullet,player);
        s.intercepting=true;
        try{return a.withPlayer(guard,()=>original(bullet,a.entity(guard)));}
        finally{s.intercepting=false;bullet.ktInterceptedTargets=[...(bullet.ktInterceptedTargets||[]),target,guard];if(key&&hits){hits.set(key(bullet,player),true);hits.set(key(bullet,a.entity(guard)),true);}}
      });
    }
  }
  const api={CombatSupport,patchMelee};root.KinksTogetherCombat=api;
})(globalThis);

/* Kinks Together. Copyright (c) 2026. SPDX-License-Identifier: MIT */
(function (root) {
  'use strict';
  const core = root.KinksTogetherCore;
  const supportModule = root.KinksTogetherSupport;
  const { clone, pack, unpack, validateInteraction, tradeTypes } = core;
  class InteractionError extends Error {}
  function check(ok, message) { if (!ok) throw new InteractionError(message); }
  const emptyState = () => ({ nextId: 1, round: 0, pending: [], events: [], preferences: {}, carries: [] });
  const comparable = item => JSON.stringify(pack(Object.fromEntries(Object.entries(item).filter(([key]) => !['quantity', 'id'].includes(key)))));
  const variantNames = { consumable: 'KinkyDungeonConsumableVariants', looserestraint: 'KinkyDungeonRestraintVariants', weapon: 'KinkyDungeonWeaponVariants' };

  class PartyInteractions {
    constructor(adapter, stock) {
      this.adapter = adapter; this.stock = stock; this.state = emptyState(); this.localView = null; this.assistingTarget = null; this.support = new supportModule.SupportActions(this, check);
    }
    call(name, ...args) { const fn = this.stock(name); check(typeof fn === 'function', 'This game build does not support ' + name); return fn(...args); }
    member(id) {
      const player = this.adapter.roster.find(p => p.id === id && p.connected);
      check(player && this.adapter.characters.has(id), 'That teammate is no longer connected'); return player;
    }
    name(id) { return this.adapter.roster.find(p => p.id === id)?.name || 'Player'; }
    near(a, b) {
      this.member(a); this.member(b); check(this.adapter.sameMap(a,b), 'That teammate is on another floor or room'); check(a !== b, 'Select another player');
      const x = this.adapter.entity(a), y = this.adapter.entity(b);
      check(Math.max(Math.abs(x.x - y.x), Math.abs(x.y - y.y)) <= 1, 'Stand next to that teammate');
    }
    freeHands(id) {
      const ready = () => !this.stock('KDPlayerIsDisabled')?.() && !this.stock('KinkyDungeonIsHandsBound')?.(false, true) && !this.stock('KinkyDungeonIsArmsBound')?.(false, true);
      return id === this.adapter.active ? ready() : this.adapter.withPlayer(id, ready);
    }
    canAct(id) { return !this.carryPair(id) && this.freeHands(id); }
    carryPair(id) { return this.state.carries.find(pair => pair.carrier === id || pair.passenger === id); }
    passenger(id) { return this.state.carries.some(pair => pair.passenger === id); }
    together(a, b) { const pair = this.carryPair(a); return !!pair && (pair.carrier === b || pair.passenger === b); }
    communication(id) {
      return this.adapter.withPlayer(id, () => {
        const flags = this.stock('KinkyDungeonFlags'), data = this.stock('KDGameData');
        const down = !!(flags?.get('playerDefeated') || flags?.get('playerDisabled') || flags?.get('playerStun') || data?.SleepTurns > 0);
        const deaf = Number(this.stock('KDDeafLevel')?.() || 0) > 0 || this.stock('KinkyDungeonDeaf') === true;
        const blind = Number(this.stock('KinkyDungeonGetBlindLevel')?.() || 0) > 0;
        const muted = this.stock('KinkyDungeonCanTalk')?.(true) === false;
        const upper = !!(this.stock('KinkyDungeonIsHandsBound')?.(false, true) || this.stock('KinkyDungeonIsArmsBound')?.(false, true));
        const lower = !!(this.stock('KinkyDungeonLegsBlocked')?.() || this.stock('KDPlayerIsImmobilized')?.());
        return down ? 'down or unable to respond' : deaf ? 'hearing obscured' : blind && muted ? 'blindfolded and muffled' : muted && upper && lower ? 'speech and limb signaling unavailable' : '';
      });
    }
    canCarry(from, to) {
      this.near(from, to); this.hands(from);
      check(!this.carryPair(to), 'That teammate is already carrying or being carried');
      for (const id of [from, to]) {
        check(!this.adapter.entity(id).leash, 'Release existing tethers before carrying');
        check(!(this.stock('KDGetLeashedTo')?.(this.adapter.entity(id)) || []).length, 'Release followers before carrying');
      }
      this.adapter.withPlayer(from, () => {
        check(!this.stock('KDPlayerIsImmobilized')?.(), 'You must be able to walk to carry someone');
        check(Number(this.stock('KinkyDungeonStatStamina')) >= 2, 'Carrying needs at least 2 SP to pick up');
      });
    }
    startCarry(from, to, reason = '') {
      this.canCarry(from, to);
      this.adapter.withPlayer(from, () => this.call('KDChangeStamina', 'KinksTogether', 'carry', 'pickup', -2, true));
      this.state.carries.push({ carrier: from, passenger: to });
      this.state.pending = this.state.pending.filter(p => p.kind !== 'carry' || ![from, to].includes(p.from) && ![from, to].includes(p.to));
      this.syncCarried(); this.spendTurn();
      this.event([from, to], this.name(from) + ' picked up ' + this.name(to) + (reason ? ' (automatic: ' + reason + ')' : '') + '. Carrying costs 1 SP per elapsed turn.');
    }
    syncCarried() {
      for (const pair of this.state.carries) {
        const leader = this.adapter.entity(pair.carrier), rider = this.adapter.entity(pair.passenger);
        if (leader && rider) Object.assign(rider, { x: leader.x, y: leader.y, visual_x: leader.visual_x ?? leader.x, visual_y: leader.visual_y ?? leader.y });
      }
    }
    dropTile(pair, captor) {
      if(!this.adapter.sameMap(pair.carrier))return this.adapter.withPlayer(pair.carrier,()=>this.dropTile(pair,captor));
      const anchor = this.adapter.entity(pair.carrier), tiles = this.stock('KinkyDungeonMovableTilesEnemy');
      for (const d of [{x:0,y:1},{x:1,y:0},{x:0,y:-1},{x:-1,y:0},{x:1,y:1},{x:1,y:-1},{x:-1,y:1},{x:-1,y:-1}]) {
        const x = anchor.x + d.x, y = anchor.y + d.y;
        if (captor && Math.max(Math.abs(x-captor.x), Math.abs(y-captor.y)) > 1) continue;
        if (!tiles?.includes(this.stock('KinkyDungeonMapGet')?.(x,y))) continue;
        if (this.adapter.roster.some(p => p.connected && p.id !== pair.passenger && this.adapter.entity(p.id)?.x === x && this.adapter.entity(p.id)?.y === y)) continue;
        if (this.adapter.world.KDMapData.get().Entities.some(e => e.x === x && e.y === y)) continue;
        return { x, y };
      }
      return null;
    }
    endCarry(pair, tile) {
      this.state.carries = this.state.carries.filter(p => p !== pair);
      const rider = this.adapter.entity(pair.passenger);
      Object.assign(rider, tile, { visual_x: tile.x, visual_y: tile.y });
    }
    dropCarry(id) {
      const pair = this.carryPair(id); check(pair, 'You are not carrying or being carried');
      if (pair.passenger === id) return this.support.resist(id);
      const tile = this.dropTile(pair); check(tile, 'No adjacent space to put down safely');
      this.endCarry(pair, tile); this.spendTurn();
      this.event([pair.carrier, pair.passenger], this.name(pair.passenger) + ' was put down.');
    }
    tickCarries(delta) {
      this.syncCarried();
      for (const pair of [...this.state.carries]) {
        const capable = !this.adapter.entity(pair.carrier).leash && !this.adapter.entity(pair.passenger).leash && this.freeHands(pair.carrier) && !this.adapter.withPlayer(pair.carrier, () => this.stock('KDPlayerIsImmobilized')?.());
        const sp = this.adapter.withPlayer(pair.carrier, () => Number(this.stock('KinkyDungeonStatStamina')));
        // A blocked exhausted pair must be able to recover stock SP while
        // waiting for room to drop; do not consume every fraction regenerated.
        if (capable && delta > 0 && sp > 0 && (!pair.blocked || sp > delta)) this.adapter.withPlayer(pair.carrier, () => this.call('KDChangeStamina', 'KinksTogether', 'carry', 'upkeep', -Math.min(sp, delta), true));
        if (!capable || sp <= delta) {
          const tile = this.dropTile(pair);
          if (tile) { this.endCarry(pair, tile); this.event([pair.carrier, pair.passenger], this.name(pair.carrier) + ' could no longer carry; ' + this.name(pair.passenger) + ' was put down.'); }
          else if (!pair.blocked) { pair.blocked = true; this.event([pair.carrier, pair.passenger], 'Carrying stopped: no SP or unable to move. Make space to put down.', false); }
        } else delete pair.blocked;
      }
    }
    captorFor(id, captorId) {
      const pair = this.carryPair(id); check(pair?.carrier === id, 'Only the carrier can hand over their passenger');
      const enemy = this.adapter.world.KDMapData.get().Entities.find(e => e.id === captorId);
      check(enemy?.Enemy && enemy.hp > 0 && (enemy.Enemy.tags?.jail || enemy.Enemy.tags?.jailer || enemy.Enemy.tags?.leashing), 'That NPC cannot take prisoners');
      check(!enemy.stun && !enemy.freeze && !enemy.bind && !this.stock('KDHelpless')?.(enemy), 'That captor cannot act');
      const leader = this.adapter.entity(id);
      check(Math.max(Math.abs(enemy.x-leader.x), Math.abs(enemy.y-leader.y)) <= 1, 'Stand next to the captor');
      check(!this.adapter.roster.some(p => p.id !== pair.passenger && this.adapter.entity(p.id)?.leash?.entity === enemy.id), 'That captor already holds a teammate');
      check(this.adapter.withPlayer(pair.passenger, () => this.stock('KDHostile')?.(enemy)), 'The NPC must be hostile to your teammate');
      check(this.stock('KinkyDungeonNearestJailPoint')?.(enemy.x, enemy.y, ['jail']), 'That captor needs a jail cell on this map');
      return { pair, enemy };
    }
    handOver(id, captorId) {
      const {pair, enemy} = this.captorFor(id, captorId);
      check(this.support.progress(pair.passenger)<100,'That passenger has already broken free; put them down');
      check(this.freeHands(id), 'The carrier needs free hands and must be able to act');
      const tile = this.dropTile(pair, enemy); check(tile, 'Make space next to the captor to hand over');
      const intent = this.stock('KDIntentEvents')?.leashCell;
      check(typeof intent?.trigger === 'function', 'This game build does not support capture escorts');
      this.endCarry(pair, tile);
      try { this.adapter.withPlayer(pair.passenger, () => {
        const player = this.adapter.entity(pair.passenger), data = this.stock('KDGameData');
        this.call('KDAttachLeashOrCollar', enemy, player, 1, true);
        check(this.stock('KDPlayerLeashable')?.(player), 'The game could not apply a capture collar');
        const tether = this.call('KinkyDungeonAttachTetherToEntity', 2.5, enemy, player);
        check(tether, 'The game could not attach the captor tether');
        data.KinkyDungeonLeashingEnemy = enemy.id; data.KinkyDungeonLeashedPlayer = 5;
        data.JailGuard = enemy.id; data.PrisonerState = 'jail';
        enemy.aware = true; intent.trigger(enemy, {});
      }); } catch (error) {
        if (error instanceof InteractionError) { this.state.carries.push(pair); this.syncCarried(); }
        throw error;
      }
      this.spendTurn(); this.event([pair.carrier, pair.passenger], this.name(pair.carrier) + ' handed ' + this.name(pair.passenger) + ' to ' + enemy.Enemy.name + '. The captor is escorting them to a cell.');
    }
    allowInput(id, input) {
      const pair = this.carryPair(id);
      if (!pair) return true;
      if (pair.carrier === id && ['move', 'movestairs', 'setMoveDirection'].includes(input.type)) {
        // Suppress both a client's sprint key and the stock auto-sprint toggle.
        input.data.sprint = false; input.data.SuppressSprint = true;
      }
      if (input.type === 'ktInteract') {
        if (['dropCarry', 'resist', 'holdFirm', 'allowHelp', 'allowItems', 'cancel'].includes(input.data.op)) return true;
        if (input.data.op === 'handOver' && pair.carrier === id) return true;
      } else if (input.type === 'tick' || pair.carrier === id && !pair.blocked) return true;
      this.event([id], pair.passenger === id ? 'You are being carried. Wait or ask to be put down.' : 'Put your passenger down before doing that.', false);
      this.spendTurn(); return false;
    }
    hands(id) { check(this.canAct(id), this.name(id) + ' needs free hands and must be able to act'); }
    label(item) {
      const fn = this.stock('KDGetItemName');
      return fn ? fn(item) : item.name;
    }
    inventory(id) {
      return id === this.adapter.active ? this.adapter.personal.KinkyDungeonInventory.get() : this.adapter.characters.get(id)?.KinkyDungeonInventory;
    }
    owned(id, type, name, quantity = 1) {
      this.member(id); check(tradeTypes.has(type), 'That item type cannot be shared');
      const inventory = this.inventory(id), bucket = inventory?.get(type), item = bucket?.get(name);
      check(item && item.type === type && item.name === name, this.name(id) + ' no longer owns that item');
      const count = item.quantity === undefined ? 1 : Number(item.quantity);
      check(Number.isFinite(count) && count >= quantity, 'Not enough of that item');
      if (type === 'weapon') {
        const state = id === this.adapter.active ? this.adapter.character() : this.adapter.characters.get(id);
        check(quantity === 1 && state.KinkyDungeonPlayerWeapon !== name && state.KDGameData?.Offhand !== name, 'Unequip that weapon before sharing it');
      }
      check(!item.dynamicLink && !item.items && !item.tetherToLeasher, 'That item cannot be shared while attached or containing other items');
      return { item, count, bucket };
    }
    variants(from, to, item) {
      const name = variantNames[item.type], key = item.inventoryVariant || item.name;
      const source = this.adapter.characters.get(from)?.[name] || (from === this.adapter.active ? this.adapter.character()[name] : undefined);
      const target = this.adapter.characters.get(to)?.[name] || (to === this.adapter.active ? this.adapter.character()[name] : undefined);
      const definition = source?.[key];
      if (!definition) return null;
      check(target, 'Recipient variant catalog is unavailable');
      check(!Object.hasOwn(target, key) || JSON.stringify(pack(target[key])) === JSON.stringify(pack(definition)), 'The recipient has a different variant with that name');
      return { target, key, definition: clone(definition), existed: Object.hasOwn(target, key) };
    }
    spendTurn() {
      // Stock escape handlers already request elapsed time. A teammate action
      // costs at least one turn, without counting an existing stock turn twice.
      if (this.adapter.collecting) this.adapter.elapsed = Math.max(1, this.adapter.elapsed);
      else this.call('KinkyDungeonAdvanceTime', 1);
    }
    transfer(from, to, type, name, quantity) {
      this.near(from, to); this.hands(from);
      const source = this.owned(from, type, name, quantity), targetBucket = this.inventory(to)?.get(type);
      check(targetBucket, 'The recipient cannot store that type of item');
      const existing = targetBucket.get(name);
      if (existing) {
        check(type !== 'weapon' && source.item.quantity !== undefined && existing.quantity !== undefined && comparable(existing) === comparable(source.item), 'Different or unique item instances cannot be merged');
        check(Number.isFinite(Number(existing.quantity)) && Number(existing.quantity) >= 0, 'Invalid recipient item stack');
      }
      const variant = this.variants(from, to, source.item);
      const received = clone(existing || source.item);
      if (source.item.quantity !== undefined) received.quantity = Number(existing?.quantity || 0) + quantity;
      const oldQuantity = source.item.quantity;
      try {
        this.adapter.withPlayer(from, () => {
          if (source.count === quantity) this.call('KinkyDungeonInventoryRemove', source.item);
          else source.item.quantity = source.count - quantity;
        });
        this.adapter.withPlayer(to, () => {
          if (!existing && source.count !== quantity) received.id = this.call('KinkyDungeonGetItemID');
          if (variant) variant.target[variant.key] = variant.definition;
          this.call('KinkyDungeonInventoryAdd', received);
          check(targetBucket.get(name) === received, 'Could not store the received item');
        });
      } catch (error) {
        source.item.quantity = oldQuantity; source.bucket.set(name, source.item);
        if (existing) targetBucket.set(name, existing); else targetBucket.delete(name);
        if (variant && !variant.existed) delete variant.target[variant.key];
        throw error;
      }
      return this.label(received);
    }
    event(ids, text, ok = true) {
      this.state.events.push({ id: this.state.nextId++, round: this.state.round, players: [...new Set(ids)], text, ok });
      this.state.events = this.state.events.slice(-64);
    }
    offer(from, to, kind, details = {}) {
      this.near(from, to);
      check(this.state.pending.length < 32, 'The party already has too many requests');
      check(!this.state.pending.some(p => p.from === from && p.to === to && p.kind === kind && p.item === details.item), 'That request is already pending');
      const request = { id: this.state.nextId++, from, to, kind, createdRound: this.state.round, expiresRound: this.state.round + 10, ...details };
      this.state.pending.push(request); return request;
    }
    canLeash(from, to) {
      this.near(from, to); this.hands(from);
      const target = this.adapter.entity(to);
      check(!target.leash, 'That teammate is already tethered; release their current tether first');
      check(this.adapter.withPlayer(to, () => this.stock('KDPlayerLeashable')?.(this.adapter.entity(to))), 'That teammate needs to wear a collar first');
      let leader = from; const seen = new Set([to]);
      while (leader) {
        check(!seen.has(leader), 'Leashes cannot form a loop'); seen.add(leader);
        const tether = this.adapter.entity(leader)?.leash;
        leader = tether?.reason === 'KinksTogether' ? -tether.entity : null;
      }
    }
    attach(from, to) {
      this.canLeash(from, to);
      const follower = this.adapter.entity(to), leader = this.adapter.entity(from);
      this.adapter.withPlayer(to, () => {
        const leash = this.call('KinkyDungeonAttachTetherToEntity', 2, leader, follower, 'KinksTogether', '#b89cde', 5);
        check(leash, 'The leash could not be attached');
        // Stock assumes every human leader is -1; multiplayer leaders have
        // distinct negative entity IDs, including a guest leading the host.
        leash.entity = leader.id;
      });
    }
    breakLeash(id) {
      const entity = this.adapter.entity(id);
      if (entity?.leash?.reason !== 'KinksTogether') return false;
      return this.adapter.withPlayer(id, () => {
        this.call('KDBreakTether', entity);
        const data = this.adapter.personal.KDGameData.get();
        if (!(data.KinkyDungeonLeashingEnemy > 0)) data.KinkyDungeonLeashedPlayer = 0;
        return true;
      });
    }
    release(id) {
      let count = 0;
      for (const [other, character] of this.adapter.characters) if (character.KinkyDungeonPlayerEntity?.leash?.reason === 'KinksTogether' && character.KinkyDungeonPlayerEntity.leash.entity === -id) {
        if (this.breakLeash(other)) count++;
      }
      return count;
    }
    restraintProof(from,to,loose,definition,variant){
      return JSON.stringify(pack([loose,definition.name,definition.curse,definition.events,variant?.key,variant?.definition]));
    }
    restrain(from, to, type, name, proof) {
      this.near(from, to); this.hands(from);
      const source = this.owned(from, type, name), loose = source.item;
      const definition = this.adapter.withPlayer(from, () => this.call('KDRestraint', loose));
      check(definition, 'Unknown restraint');
      const variant = this.variants(from, to, loose);
      check(proof===this.restraintProof(from,to,loose,definition,variant),'The offered item changed. Ask for consent again.');
      const added = this.adapter.withPlayer(to, () => {
        check(this.call('KDCanAddRestraint', definition, false, '', false, undefined, true, true), 'Existing restraints or game rules block that restraint');
        if (variant) variant.target[variant.key] = variant.definition;
        const result = this.call('KinkyDungeonAddRestraintIfWeaker', definition, 0, false, '', true, false, clone(loose.events || definition.events || []), loose.faction, true, loose.curse, undefined, false, variant ? variant.key : undefined, clone(loose.data));
        check(Number(result) > 0, 'The game did not apply that restraint'); return result;
      });
      if (added) this.adapter.withPlayer(from, () => {
        if (source.count === 1) this.call('KinkyDungeonInventoryRemove', loose); else loose.quantity = source.count - 1;
      });
      return this.label(loose);
    }
    selected(id, restraintId, group) {
      return this.adapter.withPlayer(id, () => {
        const rootItem = this.call('KinkyDungeonGetRestraintItem', group);
        check(rootItem, 'That restraint has already been removed');
        const surface = this.call('KDDynamicLinkListSurface', rootItem), index = surface.findIndex(item => item?.id === restraintId);
        check(index >= 0, 'That restraint layer changed or is no longer accessible');
        const item = surface[index];
        check(this.call('KDRestraint', item)?.Group === group, 'The selected restraint changed');
        return { item, index };
      });
    }
    help(from, to, data) {
      this.near(from, to); this.hands(from);
      check(this.state.preferences[to]?.allowHelp !== false, 'That teammate has disabled help removing restraints');
      const selected = this.selected(to, data.restraintId, data.group);
      this.adapter.withPlayer(to, () => {
        check(!this.stock('KDGetCurse')?.(selected.item), 'That restraint is cursed; use its original curse-removal rules');
        if (data.method === 'Remove') check(!selected.item.lock, 'Unlock that restraint before trying to remove it');
      });
      const label = this.adapter.withPlayer(to, () => this.label(selected.item));
      if (['Pick', 'Unlock', 'Cut'].includes(data.method)) {
        check(this.adapter.stockBridge, 'Stock tool bridge unavailable');
        const result = this.adapter.stockBridge.assist({kind:'tool',operator:from,target:to,restraintId:data.restraintId,group:data.group,method:data.method}, selected);
        return { label, result };
      }
      this.adapter.withPlayer(from, () => {
        check(Number(this.adapter.personal.KinkyDungeonStatStamina?.get() || 0) >= 1, 'Not enough stamina to help');
      });
      this.assistingTarget = to;
      let result;
      try {
        result = this.adapter.withPlayer(to, () => {
          this.stock('KinkyDungeonUpdateStruggleGroups')?.();
          return this.call('KinkyDungeonStruggle', data.group, data.method, selected.index);
        });
      } finally { this.assistingTarget = null; }
      this.adapter.withPlayer(from, () => this.call('KDChangeStamina', 'KinksTogether', 'help', 'assist', -1, true));
      return { label, result };
    }
    process(actor, data, round) {
      validateInteraction(data); this.state.round = round;
      let affected = [actor];
      try {
        this.member(actor);
        if (this.support.process(actor, data)) return true;
        switch (data.op) {
          case 'carry': {
            this.canCarry(actor, data.targetId);
            const reason = this.communication(data.targetId);
            if (reason) this.startCarry(actor, data.targetId, reason);
            else {
              this.offer(actor, data.targetId, 'carry');
              this.event([actor], 'Asked ' + this.name(data.targetId) + ' for carry permission.');
            }
            break;
          }
          case 'dropCarry': this.dropCarry(actor); break;
          case 'handOver': this.handOver(actor, data.captorId); break;
          case 'leash':
            this.canLeash(actor, data.targetId); this.offer(actor, data.targetId, 'leash');
            this.event([actor], 'Asked ' + this.name(data.targetId) + ' to accept a leash.'); break;
          case 'restrain': {
            this.near(actor, data.targetId); this.hands(actor);
            const owned = this.owned(actor, data.itemType, data.item), label = this.label(owned.item);
            const definition = this.adapter.withPlayer(actor,()=>this.call('KDRestraint',owned.item));
            check(definition && !definition.shrine?.includes('Raw'), 'Select a wearable restraint. Raw materials cannot be worn.');
            const cursed = !!(owned.item.curse || definition.curse);
            const proof=this.restraintProof(actor,data.targetId,owned.item,definition,this.variants(actor,data.targetId,owned.item));
            this.offer(actor, data.targetId, 'restrain', { proof, item: data.item, itemType: data.itemType, label, cursed });
            this.event([actor], 'Offered ' + label + ' to ' + this.name(data.targetId) + '.'); break;
          }
          case 'give': {
            const label = this.transfer(actor, data.targetId, data.itemType, data.item, data.quantity);
            this.spendTurn(); this.event([actor, data.targetId], this.name(actor) + ' gave ' + data.quantity + ' × ' + label + ' to ' + this.name(data.targetId) + '.'); break;
          }
          case 'requestItem': {
            this.offer(actor, data.targetId, 'item', { item: data.item, itemType: data.itemType, quantity: data.quantity, label: this.stock('KDGetItemNameString')?.(data.item) || data.item });
            this.event([actor], 'Requested an item from ' + this.name(data.targetId) + '.'); break;
          }
          case 'respond': {
            const index = this.state.pending.findIndex(p => p.id === data.requestId);
            check(index >= 0, 'That request has expired or was already answered');
            const request = this.state.pending[index];
            check(request.to === actor, 'Only the recipient can answer that request');
            affected = [actor, request.from];
            this.state.pending.splice(index, 1);
            if (!data.accept) { this.event([request.from, actor], this.name(actor) + ' declined the request.'); break; }
            this.near(request.from, actor);
            if (request.kind === 'leash') { this.attach(request.from, actor); this.spendTurn(); this.event([request.from, actor], this.name(actor) + ' accepted a leash from ' + this.name(request.from) + '.'); }
            else if (request.kind === 'useItem') this.support.useItem(request.from, actor, request, true);
            else if (request.kind === 'carry') this.startCarry(request.from, actor);
            else if (request.kind === 'restrain') { const label = this.restrain(request.from, actor, request.itemType, request.item, request.proof); this.spendTurn(); this.event([request.from, actor], this.name(request.from) + ' applied ' + label + ' to ' + this.name(actor) + '.'); }
            else if (request.kind === 'item') { const label = this.transfer(actor, request.from, request.itemType, request.item, request.quantity); this.spendTurn(); this.event([request.from, actor], this.name(actor) + ' fulfilled the request for ' + request.quantity + ' × ' + label + '.'); }
            break;
          }
          case 'cancel': {
            const request = this.state.pending.find(p => p.id === data.requestId);
            check(request?.from === actor, 'You can only cancel your own request');
            this.state.pending = this.state.pending.filter(p => p !== request); this.event([actor, request.to], this.name(actor) + ' cancelled the request.'); break;
          }
          case 'release': this.event([actor], this.release(actor) ? 'Released your cooperative leashes.' : 'You have no cooperative leashes to release.'); break;
          case 'help': {
            const result = this.help(actor, data.targetId, data); this.spendTurn();
            this.event([actor, data.targetId], this.name(actor) + ' helped ' + this.name(data.targetId) + ' with ' + result.label + ' (' + (result.result || 'attempted') + ').'); break;
          }
          case 'allowHelp': this.state.preferences[actor] = { ...this.state.preferences[actor], allowHelp: data.allow }; this.event([actor], data.allow ? 'Teammates may help remove your restraints.' : 'Help removing your restraints is disabled.'); break;
        }
        return true;
      } catch (error) {
        if (!(error instanceof InteractionError)) throw error;
        this.event(affected, error.message, false); return false;
      }
    }
    syncRoster() {
      const connected = new Set(this.adapter.roster.filter(p => p.connected).map(p => p.id));
      for (const pair of [...this.state.carries]) if (!connected.has(pair.carrier) || !connected.has(pair.passenger)) {
        const tile = this.dropTile(pair) || this.adapter.entity(pair.carrier);
        this.endCarry(pair, { x: tile.x, y: tile.y });
        this.event([pair.carrier, pair.passenger], 'Carrying ended because a participant disconnected.');
      }
      for (const [id, character] of this.adapter.characters) {
        const tether = character.KinkyDungeonPlayerEntity?.leash;
        if (tether?.reason === 'KinksTogether' && (!connected.has(id) || !connected.has(-tether.entity))) this.breakLeash(id);
      }
      this.state.pending = this.state.pending.filter(p => connected.has(p.from) && connected.has(p.to));
      this.support.cleanup();
    }
    beginRound(round) {
      this.state.round = round;
      for (const id of Object.keys(this.state.guards)) if (this.state.guards[id].round < round-1) delete this.state.guards[id];
      this.state.pending = this.state.pending.filter(p => {
        if (p.expiresRound >= round) return true;
        this.event([p.from, p.to], 'A teammate request expired.', false); return false;
      });
    }
    view(id) {
      if (!this.adapter.isHost && this.localView) return clone(this.localView);
      const decorate = ({proof,...request}) => ({ ...request, fromName: this.name(request.from), toName: this.name(request.to) });
      const pair = this.carryPair(id), captors = [];
      if (pair?.carrier === id) for (const enemy of this.adapter.world.KDMapData.get().Entities) {
        try { this.captorFor(id, enemy.id); captors.push({ id: enemy.id, name: enemy.Enemy.name }); }
        catch (error) { if (!(error instanceof InteractionError)) throw error; }
      }
      return { ...this.support.view(id), incoming: this.state.pending.filter(p => p.to === id).map(decorate), outgoing: this.state.pending.filter(p => p.from === id).map(decorate), events: this.state.events.filter(e => e.players.includes(id)).slice(-8), allowHelp: this.state.preferences[id]?.allowHelp !== false, carrying: pair?.carrier === id ? pair.passenger : null, carriedBy: pair?.passenger === id ? pair.carrier : null, captors };
    }
    inventoryView(id) {
      const result = [], inventory = this.inventory(id);
      if (!inventory) return result;
      for (const [type, bucket] of inventory) if (tradeTypes.has(type) && bucket instanceof Map) for (const item of bucket.values()) {
        const quantity = item.quantity === undefined ? 1 : Number(item.quantity);
        if (!Number.isFinite(quantity) || quantity <= 0) continue;
        const usage = type === 'consumable' ? this.support.itemInfo(item) : null;
        const rawRestraint = type === 'looserestraint' && !!this.stock('KDRestraint')?.(item)?.shrine?.includes('Raw');
        result.push({ rawRestraint, use: usage ? { usable:usage.usable, reason:usage.reason, requiresRestraint:usage.requiresRestraint, harmful:usage.harmful, area:usage.area } : null, type, name: item.name, label: id === this.adapter.active ? this.label(item) : this.adapter.withPlayer(id, () => this.label(item)), quantity });
      }
      return result;
    }
    catalog() {
      if (this.itemCatalog) return this.itemCatalog;
      const result = [], seen = new Set();
      const add = (type, definition) => {
        const name = definition?.name, key = type + ':' + name;
        if (!name || name === 'Unarmed' || seen.has(key)) return;
        seen.add(key); result.push({ type, name, label: this.stock('KDGetItemNameString')?.(name) || name });
      };
      for (const definition of Object.values(this.stock('KinkyDungeonConsumables') || {})) add('consumable', definition);
      for (const definition of Object.values(this.stock('KinkyDungeonWeapons') || {})) add('weapon', definition);
      const restraints = this.stock('KinkyDungeonRestraintsCache');
      if (restraints instanceof Map) for (const definition of restraints.values()) add('looserestraint', definition);
      return this.itemCatalog = result.sort((a, b) => a.label.localeCompare(b.label));
    }
    publicInfo(id) {
      return this.adapter.withPlayer(id, () => {
        const restraints = [], all = this.stock('KinkyDungeonAllRestraint')?.() || [];
        for (const item of all) {
          const surface = this.stock('KDDynamicLinkListSurface')?.(item) || [item];
          for (const current of surface) {
            const definition = this.stock('KDRestraint')?.(current);
            if (definition && Number.isSafeInteger(current.id) && current.id > 0) restraints.push({ id: current.id, group: definition.Group, name: current.name, label: this.label(current), lock: current.lock || '', cursed: !!this.stock('KDGetCurse')?.(current) });
          }
        }
        const entity = this.adapter.personal.KinkyDungeonPlayerEntity.get(), leash = entity.leash;
        const pair = this.carryPair(id);
        return { allowItems: this.state.preferences[id]?.allowItems !== false, ...this.support.view(id), restraints, canInteract: this.canAct(id), collared: !!this.stock('KDPlayerLeashable')?.(entity), allowHelp: this.state.preferences[id]?.allowHelp !== false, carryAutoReason: this.communication(id), carrying: pair?.carrier === id ? pair.passenger : null, carriedBy: pair?.passenger === id ? pair.carrier : null, leash: leash ? { reason: leash.reason, entity: leash.entity, x: leash.x, y: leash.y, length: leash.length, color: typeof leash.color === 'string' ? leash.color : '#b89cde' } : undefined };
      });
    }
    save() { return pack(this.state); }
    load(wire) {
      if (!wire) { this.state = emptyState(); this.support.reset(); return; }
      const value = unpack(wire);
      core.ensure(value && Number.isSafeInteger(value.nextId) && value.nextId > 0 && Array.isArray(value.pending) && value.pending.length <= 32 && Array.isArray(value.events) && value.events.length <= 64 && core.plain(value.preferences), 'Invalid cooperative save state');
      // A saved offer is not consent to an action in a newly hosted room.
      this.state = { ...value, pending: [], carries: [], round: 0 }; this.localView = null; this.support.reset();
      for (const c of this.adapter.characters.values()) if (c.KDGameData?.DelayedActions) c.KDGameData.DelayedActions=c.KDGameData.DelayedActions.filter(action=>!action.ktContext);
    }
    install() {
      const reasons = this.stock('KDLeashReason');
      if (reasons) {
        const previous = reasons.KinksTogether;
        const condition = entity => {
          const owner = this.adapter.localMembers().find(p => p.connected && this.adapter.entity(p.id) === entity);
          const leader = this.adapter.localMembers().find(p => p.connected && -p.id === entity.leash?.entity);
          return !!owner && !!leader && owner.id !== leader.id && !!this.adapter.withPlayer(owner.id, () => this.stock('KDPlayerLeashable')?.(entity));
        };
        reasons.KinksTogether = condition;
        this.adapter.hooks.push(() => { if (reasons.KinksTogether === condition) { if (previous) reasons.KinksTogether = previous; else delete reasons.KinksTogether; } });
      }
      this.adapter.hook('KinkyDungeonHasAllyHelp', original => (...args) => this.assistingTarget === this.adapter.active || original(...args));
    }
    drawTethers(camX, camY) {
      const graphics = this.stock('KDTetherGraphics'), size = this.stock('KinkyDungeonGridSizeDisplay'), visible = this.stock('KinkyDungeonVisionGet');
      if (!graphics || !size) return;
      for (const player of this.adapter.roster) {
        const follower = this.adapter.entity(player.id), leader = this.adapter.entity(-follower?.leash?.entity);
        if (!player.connected || !this.adapter.sameMap(player.id) || player.id === this.adapter.active || follower?.leash?.reason !== 'KinksTogether' || !leader || visible && visible(follower.x, follower.y) <= 0 && visible(leader.x, leader.y) <= 0) continue;
        const x = (this.stock('canvasOffsetX') || 0) + (follower.x - camX + .5) * size, y = (this.stock('canvasOffsetY') || 0) + (follower.y - camY + .5) * size;
        const tx = (this.stock('canvasOffsetX') || 0) + (leader.x - camX + .5) * size, ty = (this.stock('canvasOffsetY') || 0) + (leader.y - camY + .5) * size;
        graphics.lineStyle(3, 0xb89cde, 1); graphics.moveTo(x, y); graphics.quadraticCurveTo((x + tx) / 2, (y + ty) / 2 + 20, tx, ty);
      }
    }
  }
  const api = { PartyInteractions };
  root.KinksTogetherParty = api;
})(globalThis);

/* Kinks Together. Copyright (c) 2026. SPDX-License-Identifier: MIT */
(function (root) {
  'use strict';
  const core = root.KinksTogetherCore;
  const partyModule = root.KinksTogetherParty;
  const bridgeModule=root.KinksTogetherStockBridge;
  const combatModule=root.KinksTogetherCombat;
  const worldsModule = root.KinksTogetherWorlds;
  const { ensure, clone, pack, unpack } = core;
  // These names are fixed source bindings, never strings received from a peer.
  // Global lexical bindings in the stock bundle are not window properties.
  function binding(name, required = false) {
    if(typeof name!=='string'||!/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(name))throw Error('Invalid game binding');
    try {
      const get = new Function('return ' + name + ';'); get();
      return { get, set: new Function('value', name + ' = value;') };
    } catch (error) { if (required) throw new Error('Unsupported KD build: missing ' + name); return null; }
  }
  const personalNames = (`KDGameData KDEventData KDPlayerLight KinkyDungeonSubmissiveMult KinkyDungeonPlayerEntity KinkyDungeonInventory KinkyDungeonPlayerBuffs KinkyDungeonPlayerTags KinkyDungeonStatsChoice KinkyDungeonFlags KinkyDungeonGoddessRep KinkyDungeonShrineCosts KinkyDungeonPenanceCosts KinkyDungeonGold KinkyDungeonSpellPoints KinkyDungeonSpells KinkyDungeonSpellChoices KinkyDungeonWeaponChoices KinkyDungeonArmorChoices KinkyDungeonConsumableChoices KinkyDungeonSpellChoicesToggle KinkyDungeonPlayerWeapon KinkyDungeonPlayerDamage KinkyDungeonCurrentDress KinkyDungeonCheckClothesLoss KinkyDungeonLostItems KinkyDungeonRescued KinkyDungeonAid KinkyDungeonClassMode KinkyDungeonSlowLevel KinkyDungeonBlindLevel KinkyDungeonLastAction KinkyDungeonLastTurnAction KDFlipPlayer KinkyDungeonMoveDirection KinkyDungeonSexyMode KinkyDungeonItemMode KinkyDungeonRandomMode KinkyDungeonSaveMode KinkyDungeonHardMode KinkyDungeonExtremeMode KinkyDungeonPerksMode KinkyDungeonEasyMode KinkyDungeonProgressionMode KinkyDungeonRestraintVariants KinkyDungeonWeaponVariants KinkyDungeonConsumableVariants KinkyDungeonTextMessage KinkyDungeonTextMessageTime KinkyDungeonTextMessagePriority KinkyDungeonActionMessage KinkyDungeonActionMessageTime KinkyDungeonActionMessagePriority KinkyDungeonTargetingSpell KinkyDungeonTargetX KinkyDungeonTargetY KinkyDungeonConfirmStairs KinkyDungeonDrawState KinkyDungeonCurrentFilter`).split(' ');
  const statNames = 'KinkyDungeonStatDistractionMax KinkyDungeonStatDistractionLower KinkyDungeonStatDistractionLowerCap KinkyDungeonStatDistractionLowerDecayTo KinkyDungeonStatDistractionLowerDecayRate KinkyDungeonStatArousalLowerRegenSleep KinkyDungeonStatDistraction KinkyDungeonStatDistractionRegen KinkyDungeonStatDistractionRegenPerUpgrade KinkyDungeonStatDistractionMiscastChance KinkyDungeonStatWillpowerExhaustion KinkyDungeonStatStaminaMax KinkyDungeonStatStamina KinkyDungeonStatStaminaRegen KinkyDungeonStatStaminaRegenPerUpgrade KinkyDungeonStatStaminaRegenPerUpgradeWill KinkyDungeonStatStaminaRegenJail KinkyDungeonStatStaminaRegenSleep KinkyDungeonStatStaminaRegenSleepBedMultiplier KinkyDungeonStatStaminaRegenWait KinkyDungeonStatWillMax KinkyDungeonStatWill KinkyDungeonStatWillRate KinkyDungeonStatManaMax KinkyDungeonStatMana KinkyDungeonStatManaPool KinkyDungeonStatManaPoolMax KinkyDungeonStatManaRate KinkyDungeonStatManaRegen KinkyDungeonStatManaLowRegen KinkyDungeonStatManaRegenLowThreshold KinkyDungeonStatManaPoolRegen KinkyDungeonStatStaminaRegenPerSlowLevel KinkyDungeonStatStaminaCostStruggle KinkyDungeonStatStaminaCostRemove KinkyDungeonStatStaminaCostTool KinkyDungeonStatStaminaCostPick KinkyDungeonStatWillCostStruggle KinkyDungeonStatWillCostRemove KinkyDungeonStatWillCostTool KinkyDungeonStatWillCostPick KinkyDungeonStatWillCostUnlock KinkyDungeonStatWillCostEscape KinkyDungeonStatWillBonusEscape KinkyDungeonStatBeltLevel KinkyDungeonStatPlugLevel KinkyDungeonStatVibeLevel KinkyDungeonStatEdged KinkyDungeonStatDistractionGainChaste KinkyDungeonStatBlind KinkyDungeonStatFreeze KinkyDungeonStatBind KinkyDungeonState KinkyDungeonStatsChoice KinkyDungeonStatBarHeight KinkyDungeonStatStaminaCostAttack';
  const worldNames = ['KDMapData', 'KDMapExtraData', 'KinkyDungeonGrid_Last', 'KDSparseLightCache', 'KDLightBlockers', 'KDWorldMap', 'KDCurrentWorldSlot', 'MiniGameKinkyDungeonLevel', 'MiniGameKinkyDungeonCheckpoint', 'KinkyDungeonEnemyID', 'KinkyDungeonSpellID', 'KinkyDungeonCurrentTick', 'KinkyDungeonSeed', 'KDPersonalAlt', 'KDPersistentNPCs', 'KDDeletedIDs', 'KDCommanderRoles', 'KDUniqueBulletHits'];
  const worldFunctions = ['KDTickMaps', 'KinkyDungeonUpdateAngel', 'KinkyDungeonUpdateEnemies', 'KinkyDungeonUpdateBullets', 'KinkyDungeonUpdateBulletsCollisions', 'KDUpdateEffectTiles', 'KinkyDungeonUpdateTileEffects', 'KinkyDungeonUpdateJailKeys', 'KDCommanderUpdate', 'KinkyDungeonUpdateBulletVisuals', 'KDUpdatePersistentNPCFlags'];

  // A remote player's animation may never advance on the host's screen.
  // Keep this client's interpolation for nearby steps. Warps start at arrival.
  function guestPosition(next,previous){
    if(!next)return;
    const near=previous&&Math.max(Math.abs(next.x-previous.x),Math.abs(next.y-previous.y))<=1;
    for(const axis of ['x','y']){
      const visual='visual_'+axis;
      const value=near&&Number.isFinite(previous[visual])?previous[visual]:near?previous[axis]:next[axis];
      next[visual]=Math.abs(value-next[axis])<=2?value:next[axis];
    }
  }
  class StockAdapter {
    constructor() {
      this.personal = {}; this.world = {}; this.hooks = []; this.characters = new Map(); this.roster = [];
      this.active = 1; this.collecting = false; this.suppressWorld = false; this.elapsed = 0; this.applied = false;
      this.isHost = false; this.publicRoster = []; this.settings = {individualMovement:true};
      this.dressDefaults=new Map();this.visualActive=null;this.originalDefault=binding('KDGetDressList')?.get()?.().Default;
      this.originalCharacter=binding('KinkyDungeonPlayer')?.get();this.localId=1;this.localCosmetic=this.captureCosmetic();
      this.trustedCosmetics=new Set();this.rememberCosmetic(this.localCosmetic);
      this.assets = new Map(); this.appearances = {}; this.cosmetics = {}; this.renderCharacters = new Map();this.characterCosmetics=new Map();
      this.presentationRevisions = new Map(); this.appliedPresentation = null;
      // Walking paths are local controls. Remote map/menu resets must affect
      // their actor without overwriting the local renderer's queued route.
      this.walkingPaths=new Map();this.playerDepth=0;
      for (const name of [...personalNames, ...statNames.split(' '), 'KinkyDungeonDeaf', 'KinkyDungeonPickBreakProgress', 'KinkyDungeonTargetingSpellItem', 'KinkyDungeonTargetingSpellWeapon', 'KinkyDungeonStruggleGroups', 'KDStruggleGroupLinkIndex', 'KinkyDungeonCurrentEscapingItem', 'KinkyDungeonCurrentEscapingMethod', 'KinkyDungeonStruggleTime']) {
        const b = binding(name, ['KDGameData', 'KinkyDungeonPlayerEntity', 'KinkyDungeonInventory'].includes(name)); if (b) this.personal[name] = b;
      }
      for(const name of ['KinkyDungeonTotalSleepTurns','KDPlayerHitBy']){const b=binding(name);if(b)this.personal[name]=b;}
      for (const name of worldNames) { const b = binding(name, name === 'KDMapData'); if (b) this.world[name] = b; }
      this.process = binding('KDProcessInput', true).get();
      this.advance = binding('KinkyDungeonAdvanceTime', true).get();
      this.players = binding('KinkyDungeonPlayers', true);
      this.inputTypes = binding('KDInputTypes', true).get();
      this.tick = binding('KinkyDungeonCurrentTick');
      this.originalPlayers = this.players.get();
      this.interactions = new partyModule.PartyInteractions(this, name => binding(name)?.get());
      this.stockBridge=new bridgeModule.StockBridge(this,name=>binding(name)?.get(),(name,value)=>binding(name)?.set(value));
      this.combatSupport=new combatModule.CombatSupport(this,name=>binding(name)?.get());
      this.worlds=new worldsModule.WorldContexts(this,name=>binding(name)?.get(),(name,value)=>binding(name)?.set(value));
    }
    get version() { const text = binding('TextGet'); return text ? text.get()('KDVersionStr') : 'unknown'; }
    ready() {
      const loading = binding('KDLoadingFinished');
      return (!loading || loading.get()) && binding('KinkyDungeonState', true).get() === 'Game' && binding('KinkyDungeonDrawState', true).get() === 'Game' && this.personal.KinkyDungeonPlayerEntity.get()?.x > 0;
    }
    capture(bindings) { return Object.fromEntries(Object.entries(bindings).map(([name, b]) => [name, b.get()])); }
    restore(bindings, state) {
      for (const [name, b] of Object.entries(bindings)) if (Object.hasOwn(state, name)) b.set(state[name]);
      if(bindings===this.personal)this.worlds?.syncPersonal();
      for (const name of ['KDUpdateEnemyCache', 'KDUpdateItemEventCache']) { const flag = binding(name); if (flag) flag.set(true); }
    }
    character() { return this.capture(this.personal); }
    entity(id) { return this.characters.get(id)?.KinkyDungeonPlayerEntity; }
    rememberPath(id) {
      const path=binding('KinkyDungeonFastMovePath');
      if(path)this.walkingPaths.set(id,{map:this.worlds.location(id),value:path.get()});
    }
    restorePath(id) {
      const path=binding('KinkyDungeonFastMovePath'),saved=this.walkingPaths.get(id);
      if(path)path.set(saved?.map===this.worlds.location(id)?saved.value:[]);
    }
    enterPlayer(id) {
      const previous = this.active;
      ensure(this.characters.has(id), 'Missing party character');
      this.rememberPath(previous);
      this.characters.set(previous, this.character());
      const beforeMap = this.worlds.enter(id), beforeMapData=this.world.KDMapData.get();
      this.active = id; this.activateCharacter(id);
      this.restore(this.personal, this.characters.get(id)); this.syncPlayers();
      this.restorePath(id);
      const before = this.character();
      const beforeTarget=JSON.stringify(this.targeting(before));
      this.playerDepth++;
      return () => {
        try{
        // Nearest-player, combat and buff helpers nest actor contexts inside
        // stock simulation. Generate only after the enclosing turn finishes.
        try{if(this.playerDepth===1)this.worlds.completeGeneration();}finally{
        this.characters.set(id,this.character());
        this.worlds.finish(id, beforeMap, beforeMapData);
        this.rememberPath(id);
        const state = this.character();
        if (this.isHost && (this.collecting || this.running)
          && (state.KinkyDungeonState !== before.KinkyDungeonState
            || state.KinkyDungeonDrawState !== before.KinkyDungeonDrawState
            || state.KinkyDungeonCurrentFilter !== before.KinkyDungeonCurrentFilter
            || JSON.stringify(this.targeting(state))!==beforeTarget)) this.markPresentation(id);
        state.KinkyDungeonPlayerEntity.id = -id;
        this.characters.set(id, state); this.active = previous;this.activateCharacter(previous);
        this.worlds.load(this.worlds.location(previous));
        this.restore(this.personal, this.characters.get(previous)); this.syncPlayers();
        this.restorePath(previous);
        }
        }finally{this.playerDepth--;}
      };
    }
    markPresentation(id = this.active) {
      this.presentationRevisions.set(id, (this.presentationRevisions.get(id) || 0) + 1);
    }
    withPlayer(id, call) { const leave=this.enterPlayer(id);try{return call();}finally{leave();} }
    captureCosmetic() {
      const C=binding('KinkyDungeonPlayer')?.get(),stringify=binding('AppearanceItemStringify')?.get();
      return C&&stringify?JSON.stringify({appearance:stringify(C.Appearance),metadata:binding('KDGetCharMetadata')?.get()?.(C)||C.metadata,palette:C.Palette,defaultDress:binding('KDGetDressList')?.get()?.().Default,poses:binding('KDCurrentModels')?.get()?.get(C)?.Poses}):null;
    }
    rememberCosmetic(cosmetic){if(typeof cosmetic!=='string'||cosmetic.length>256*1024)return;this.trustedCosmetics.add(cosmetic);while(this.trustedCosmetics.size>4)this.trustedCosmetics.delete(this.trustedCosmetics.values().next().value);}
    activateCharacter(id, restoreLocal = false) {
      const b=binding('KinkyDungeonPlayer');if(!b||!this.originalCharacter)return;
      const dresses=binding('KDGetDressList')?.get()?.();
      if(dresses&&this.visualActive!==null)this.dressDefaults.set(this.visualActive,dresses.Default);
      let C=this.renderCharacters.get(id);
      if(!C){C=id===this.localId?this.originalCharacter:binding('CharacterReset')?.get()?.(-1000-id);if(!C)return;this.renderCharacters.set(id,C);}
      const models=binding('KDCurrentModels')?.get(),Container=binding('ModelContainer')?.get();
      if(models&&!models.has(C)&&Container)models.set(C,new Container(C,new Map(),new Map(),new Map(),binding('KDGeneratePoseArray')?.get()?.()||{}));
      const model=models?.get(C);if(model){if(!model.Mods.has('0,0,1'))model.Mods.set('0,0,1',[]);if(!model.EndMods.has('0,0,1'))model.EndMods.set('0,0,1',[]);}
      // The local character is already the owner's complete, live avatar.
      // Replaying a relay echo can roll back edits, or strip its filters after
      // that echo ages out of the bounded trust cache. Only leaving the party
      // explicitly restores the locally captured solo appearance.
      const cosmetic=id===this.localId?(restoreLocal?this.localCosmetic:null):(this.cosmetics[id]||this.cosmetics[1]||this.localCosmetic);
      if(cosmetic&&this.characterCosmetics.get(id)!==cosmetic){
        try{
          const data=core.validateCosmetic(cosmetic),trusted=id===this.localId&&(cosmetic===this.localCosmetic||this.trustedCosmetics.has(cosmetic));
          // Remote appearance uses local model definitions only. Arbitrary model
          // properties, geometry, metadata and pose overrides stay on their
          // owner's machine; their composed appearance is shared as bounded PNGs.
          const modelData=trusted?cosmetic:JSON.stringify({metadata:{},appearance:JSON.stringify(JSON.parse(data.appearance).map(item=>({Model:item.Model})))});
          binding('CharacterAppearanceRestore')?.get()?.(C,modelData,false,true);
          if(trusted){C.Palette=data.palette??C.Palette;if(data.poses&&models?.has(C))models.get(C).Poses=clone(data.poses);}
          if(data.defaultDress)this.dressDefaults.set(id,trusted?clone(data.defaultDress):data.defaultDress.filter(d=>core.plain(d)&&typeof d.Item==='string'&&d.Item.length<=200).map(d=>({Item:d.Item})));
          binding('UpdateModels')?.get()?.(C);
        }
        catch{try{binding('CharacterAppearanceRestore')?.get()?.(C,this.localCosmetic,false,true);}catch{C.Appearance=[];}}
        this.characterCosmetics.set(id,cosmetic);
      }
      if(dresses){if(!this.dressDefaults.has(id))this.dressDefaults.set(id,clone(this.originalDefault||[]));dresses.Default=this.dressDefaults.get(id);}this.visualActive=id;
      b.set(C);
    }
    sameMap(id, other = this.active) { return this.worlds.same(id, other); }
    localMembers() { return this.roster.filter(p => p.connected && this.sameMap(p.id)); }
    syncPlayers() {
      this.players.set(this.localMembers().map(p => p.id === this.active ? this.personal.KinkyDungeonPlayerEntity.get() : this.entity(p.id)).filter(Boolean));
    }
    hook(name, wrap) {
      const b = binding(name); if (!b || typeof b.get() !== 'function') return;
      const original = b.get(), wrapped=wrap(original),adapter=this;
      // A later mod may retain our wrapper in its own hook chain. After leaving,
      // forward through to stock instead of keeping a disposed session active.
      const replacement=function(...args){return (adapter.applied?wrapped:original).apply(this,args);};b.set(replacement);
      this.hooks.push(() => { if (b.get() === replacement) b.set(original); });
    }
    install(onInput, isHost, isWaiting = () => false) {
      ensure(!this.applied, 'Already connected'); this.applied = true; this.isHost = !!isHost;
      this.interactions.install();this.stockBridge.install();this.combatSupport.install();this.worlds.install();
      this.hook('KinkyDungeonRun',original=>(...args)=>{
        const timer=binding('KinkyDungeonSleepTime'),hold=isWaiting()&&timer;
        const previous=hold?timer.get():undefined;
        const game=this.personal.KDGameData.get(),previousAutomatic=this.automatic;
        this.automatic=game.SleepTurns>0?'sleep':game.PlaySelfTurns>0?'play':this.personal.KinkyDungeonStatFreeze?.get()>0?'freeze':game.SlowMoveTurns>0?'slow':null;
        // Stock decrements sleep/stun/path counters before sending its input.
        // Keep rendering, but do not consume more steps until that turn commits.
        if(hold)timer.set(Number.MAX_SAFE_INTEGER);
        try{return original(...args);}finally{this.automatic=previousAutomatic;if(hold&&timer.get()===Number.MAX_SAFE_INTEGER)timer.set(previous);}
      });
      this.hook('KDShowInventory', original => (...args) => {
        const result = original(...args);
        if (this.isHost && (this.collecting || this.running)) this.markPresentation();
        return result;
      });
      this.hook('KDCanSprint', original => (...args) => {
        const carrying = this.isHost ? this.interactions.carryPair(this.active)?.carrier === this.active : !!this.publicRoster.find(p => p.id === this.active)?.carrying;
        return !carrying && original(...args);
      });
      this.hook('KDSendInput', () => (type, data) => {
        if (this.collecting || this.running) return this.process(type, data);
        // Facing and auto-sprint update local controls. Movement sends the
        // resulting direction and sprint flags when it consumes a turn.
        if(type==='setMoveDirection'||type==='setAutoSprint')return this.inputTypes[type](data);
        // Opening stock menus/dialogues disables auto-wait. With no automatic
        // delayed action to cancel, this notification has no game-state effect.
        if(type==='autoprune'&&!this.personal.KDGameData.get()?.DelayedActions?.some(action=>action.tags?.includes('Auto')))return '';
        if(type==='tick'&&this.automatic)data={...data,ktAuto:this.automatic};
        if(type==='movestairs')data=this.journeyInput(data);
        onInput(type, data); return '';
      });
      this.hook('KinkyDungeonMove',original=>(dir,delta,AllowInteract,SuppressSprint,forceSprint)=>{
        if(this.collecting||this.running)return original(dir,delta,AllowInteract,SuppressSprint,forceSprint);
        // Stock's journey Confirm button calls Move directly, bypassing its
        // normal input queue. Submit that action to the host before any local
        // position, floor, inventory or save state can change.
        if(isWaiting())return false;
        const stairs=this.personal.KinkyDungeonConfirmStairs?.get();
        const data={dir,delta,AllowInteract,SuppressSprint,AutoPass:binding('KinkyDungeonToggleAutoPass')?.get()??true,sprint:binding('KinkyDungeonToggleAutoSprint')?.get()??false};
        if(forceSprint!==undefined)data.forceSprint=forceSprint;
        onInput(stairs?'movestairs':'move',stairs?this.journeyInput(data):data);
        if(stairs)this.personal.KinkyDungeonConfirmStairs?.set(false);
        return false;
      });
      // A frame callback or automatic sleep must not advance a guest's local world.
      this.hook('KDProcessInputs', () => () => '');
      this.hook('KinkyDungeonHandleMoveToTile',original=>(...args)=>{
        // Passive party time uses Wait for personal effects. It must not accept
        // the player's standing-on-stairs prompt or undo their floor change.
        if(this.running&&!this.stairActions?.has(this.active))return;
        return original(...args);
      });
      this.hook('KinkyDungeonAdvanceTime', () => (delta, ...args) => {
        if (this.collecting) { this.elapsed += Math.max(0, Number(delta) || 0); return; }
        if (this.running) return this.advance(delta, ...args);
      });
      for (const name of worldFunctions) this.hook(name, original => (...args) => {
        if (this.suppressWorld) return; return original(...args);
      });
      this.hook('KinkyDungeonTickBuffs', original => (entity, ...args) => {
        if (this.suppressWorld && !entity?.player) return; return original(entity, ...args);
      });
      // Cooperative session state never overwrites the user's solo save slots.
      this.hook('KinkyDungeonSaveGame', original => (toString = false) => toString ? original(true) : this.isHost ? this.requestSave?.() : undefined);
      // The complete published round is saved by the host. Stock's perk-room
      // save prompt instead creates a text field on this renderer and sends a
      // guest into Save without that field, interrupting their route selection.
      this.hook('KDPostStairSave', () => () => undefined);
      this.hook('KDMovePlayer', original => (x, y, ...args) => {
        if (this.interactions.passenger(this.active) || this.interactions.carryPair(this.active)?.blocked || this.occupied(x, y)) return true;
        const result = original(x, y, ...args); this.interactions.syncCarried(); return result;
      });
      // GenericAlly asks about unbound NPCs too. Stock subtracts from
      // undefined in that case, leaving NaN in the shared dialogue state.
      this.hook('KDGetPlayerUntieBindAmt', original => (enemy, ...args) => {
        if (enemy && enemy.boundLevel == null) return 0;
        return original(enemy, ...args);
      });
      this.hook('KDMoveEntity', original => (enemy, x, y, ...args) => {
        if (this.occupied(x, y, true)) return true; return original(enemy, x, y, ...args);
      });
      this.hook('KinkyDungeonNoEnemy', original => (x, y, ...args) => !this.occupied(x, y) && original(x, y, ...args));
      this.hook('KDGetGlobalEntity', original => (id, ...args) => (this.sameMap(-id) && this.entity(-id)) || original(id, ...args));
      this.hook('KDLookupID', original => (id, allowPlayer = true) => allowPlayer && this.sameMap(-id) && this.entity(-id) || original(id, allowPlayer));
      this.hook('KinkyDungeonFindID', original => (id, map) => (!map || map === this.world.KDMapData.get()) && this.sameMap(-id) && this.entity(-id) || original(id, map));
      this.hook('KinkyDungeonUpdateTether', original => (delta, message, entity, ...args) => {
        const target = this.roster.find(p => this.entity(p.id) === entity);
        return target && target.id !== this.active ? this.withPlayer(target.id, () => original(delta, message, entity, ...args)) : original(delta, message, entity, ...args);
      });
      // This stock query is for an NPC captor: callers apply enemy flags and
      // jail/defeat behavior to its result. Human tether leaders are resolved
      // separately by KDLookupID inside the original tether physics.
      this.hook('KinkyDungeonLeashingEnemy', original => (...args) => this.personal.KinkyDungeonPlayerEntity.get()?.leash?.reason === 'KinksTogether' ? null : original(...args));
      this.hook('KDGetLeashedTo', original => entity => {
        const all = original(entity);
        for (const p of this.localMembers()) if (p.connected && this.entity(p.id)?.leash?.entity === entity.id && !all.some(e => e.id === -p.id)) all.push(this.entity(p.id));
        return all;
      });
      this.hook('KDGetLeashedToCount', () => entity => binding('KDGetLeashedTo').get()(entity).length);
      this.hook('KinkyDungeonDrawTethers', original => (x, y) => { original(x, y); this.interactions.drawTethers(x, y); });
      this.hook('KinkyDungeonEntityAt', original => (x, y, requireVision, vx, vy, player = true, map) => {
        if (player && (!map || map === this.world.KDMapData.get())) {
          const peer = this.localMembers().find(p => p.connected && this.entity(p.id)?.x === x && this.entity(p.id)?.y === y);
          if (peer) return this.entity(peer.id);
        }
        return original(x, y, requireVision, vx, vy, player, map);
      });
      for (const name of ['KinkyDungeonPlayerEffect', 'KinkyDungeonApplyBuffToEntity', 'KDCheckCollideableBullets', 'KDBulletHitPlayer']) {
        this.hook(name, original => (entity, ...args) => {
          // KDBulletHitPlayer takes the bullet first and the target second.
          const targetEntity = name === 'KDBulletHitPlayer' ? args[0] : entity;
          const target = this.localMembers().find(p => p.connected && this.entity(p.id) === targetEntity);
          return target && target.id !== this.active ? this.withPlayer(target.id, () => original(entity, ...args)) : original(entity, ...args);
        });
      }
      this.hook('KinkyDungeonDrawGame', original => (...args) => { const result = original(...args); this.drawParty(); return result; });
      if (isHost) {
        this.hook('KinkyDungeonNearestPlayer', original => (enemy, ...args) => {
          if (!enemy) return original(enemy, ...args);
          const candidates = this.localMembers().filter(p => this.characters.has(p.id));
          if (!candidates.length) return original(enemy, ...args);
          const nearest = candidates.find(p => this.entity(p.id)?.leash?.entity === enemy.id) || candidates.sort((a, b) => this.distance(enemy, this.entity(a.id)) - this.distance(enemy, this.entity(b.id)) || a.id - b.id)[0];
          return this.withPlayer(nearest.id, () => original(enemy, ...args));
        });
        this.hook('KinkyDungeonEnemyLoop', original => (enemy, player, ...args) => {
          const target = this.localMembers().find(p => p.connected && this.entity(p.id) === player);
          return target ? this.withPlayer(target.id, () => original(enemy, this.personal.KinkyDungeonPlayerEntity.get(), ...args)) : original(enemy, player, ...args);
        });
      }
    }
    distance(a, b) { return Math.abs(a.x - b.x) + Math.abs(a.y - b.y); }
    drawParty() {
      const read = name => binding(name)?.get();
      if (read('KinkyDungeonState') !== 'Game' || read('KinkyDungeonDrawState') !== 'Game') return;
      const draw = read('DrawRectKD'), text = read('DrawTextFitKD'), board = read('kdstatusboard'), sprites = read('kdpixisprites');
      if (!draw || !text || !board || !sprites) return;
      this.appearanceClient?.hide();
      const size = read('KinkyDungeonGridSizeDisplay'), camX = read('KinkyDungeonCamXVis'), camY = read('KinkyDungeonCamYVis');
      const vision = read('KinkyDungeonVisionGet');
      for (const player of this.roster) {
        const entity = this.entity(player.id);
        if (!player.connected || !this.sameMap(player.id) || player.id === this.active || !entity || vision && vision(entity.x, entity.y) <= 0) continue;
        const x = (entity.x - camX) * size, y = (entity.y - camY) * size;
        if(!this.appearanceClient?.draw(player,x,y,size)) draw(board, sprites, 'kinks-together-peer-' + player.id, { Left: x + 4, Top: y + 4, Width: size - 8, Height: size - 8, Color: '#b89cde', LineWidth: 3, zIndex: 10 });
        const carried = this.publicRoster.find(p => p.id === player.id)?.carriedBy;
        text(player.name + (this.requestPeers?.has(player.id) ? ' [!]' : '') + (carried ? ' (carried)' : ''), (read('canvasOffsetX') || 0) + x + size / 2, (read('canvasOffsetY') || 0) + y - 4, size * 2, '#e4c8ff', '#171121', 16);
      }
    }
    occupied(x, y, includeSelf = false) { return this.localMembers().some(p => p.connected && (includeSelf || p.id !== this.active && !this.interactions.together(this.active, p.id)) && this.entity(p.id)?.x === x && this.entity(p.id)?.y === y); }
    freeTile(anchor, exclude) {
      const map = this.world.KDMapData.get(), tiles = binding('KinkyDungeonMovableTilesEnemy', true).get(), getTile = binding('KinkyDungeonMapGet', true).get();
      for (let distance = 0; distance <= map.GridWidth + map.GridHeight; distance++) {
        for (let y = Math.max(1, anchor.y - distance); y < Math.min(map.GridHeight - 1, anchor.y + distance + 1); y++) {
          for (let x = Math.max(1, anchor.x - distance); x < Math.min(map.GridWidth - 1, anchor.x + distance + 1); x++) {
            if (Math.abs(x - anchor.x) + Math.abs(y - anchor.y) !== distance || !tiles.includes(getTile(x, y))) continue;
            if (this.localMembers().some(p => p.connected && p.id !== exclude && !this.interactions.together(exclude, p.id) && this.entity(p.id)?.x === x && this.entity(p.id)?.y === y) || map.Entities?.some(e => e.x === x && e.y === y)) continue;
            return { x, y };
          }
        }
      }
      throw new Error('No free party spawn tile');
    }
    prepareNewGuest(state) {
      // Work on the decoded copy only. Preserve ordinary armor even under
      // a restraint, without retaining a link to any removed layer.
      const worn = state.KinkyDungeonInventory.get('restraint');
      const definition = binding('KDRestraint', true).get();
      const isBinding = binding('KDIsBinding', true).get();
      if (worn) for (const [key, top] of [...worn]) {
        worn.delete(key);
        let tail;
        for (let item = top; item;) {
          const next = item.dynamicLink;
          const def = definition(item);
          if ((def?.armor || def?.nonbinding) && !isBinding(item) &&
              !item.lock && !item.curse && !item.tetherToLeasher && !item.tetherToGuard) {
            delete item.dynamicLink;
            if (tail) tail.dynamicLink = item;
            else worn.set(item.name, item);
            tail = item;
          }
          item = next;
        }
      }
      Object.assign(state.KDGameData, {
        KinkyDungeonLeashedPlayer: 0, KinkyDungeonLeashingEnemy: 0,
        CurrentDialog: '', CurrentDialogStage: '', CurrentDialogMsg: '',
        CurrentDialogMsgValue: {}, CurrentDialogMsgData: {}, DelayedActions: []
      });
      state.KinkyDungeonPlayerTags?.clear();
      state.KinkyDungeonSlowLevel = 0;
      state.KinkyDungeonBlindLevel = 0;
      state.KinkyDungeonCheckClothesLoss = true;
    }
    setRoster(roster) {
      this.characters.set(this.active, this.character());
      const template = this.toWire(this.characters.get(1) || this.character());
      const previouslyConnected = new Set(this.roster.filter(p=>p.connected).map(p => p.id));
      this.roster = clone(roster);
      for (const player of roster) if (!this.characters.has(player.id)) {
        this.worlds.locations.set(player.id,this.worlds.location(1));
        const state = this.fromWire(template); state.KDGameData.PlayerName = player.name;
        this.prepareNewGuest(state);
        if(this.personal.KDPlayerHitBy)state.KDPlayerHitBy=[];
        state.KinkyDungeonDrawState = 'Game'; state.KinkyDungeonCurrentFilter = 'All';
        state.KinkyDungeonPlayerEntity.id = -player.id;
        const entity = state.KinkyDungeonPlayerEntity, found = this.withPlayer(1,()=>this.freeTile(entity, player.id));
        Object.assign(entity, found, { visual_x: found.x, visual_y: found.y }); this.characters.set(player.id, state);
      }
      for (const player of roster) if (player.connected && !previouslyConnected.has(player.id)) {
        this.withPlayer(player.id, () => {
          const entity = this.entity(player.id);
          if (this.occupied(entity.x,entity.y) || this.world.KDMapData.get().Entities?.some(e=>e.x===entity.x&&e.y===entity.y)) {
            const free = this.freeTile(entity, player.id); Object.assign(entity, free, { visual_x: free.x, visual_y: free.y });
          }
        });
      }
      this.syncPlayers();
      this.interactions.syncRoster();
    }
    toWire(state) {
      const value = { ...state };
      if (value.KDGameData?.DelayedActions) value.KDGameData={...value.KDGameData,DelayedActions:value.KDGameData.DelayedActions.map(action=>{if(!action.data?.escapeData)return action;const escapeData={...action.data.escapeData};delete escapeData.lockType;return {...action,data:{...action.data,escapeData}};})};
      if (value.KinkyDungeonSpells) value.KinkyDungeonSpells = value.KinkyDungeonSpells.map(s => s.name);
      // Send identities for host-created targeting, never executable definitions.
      value.ktTargeting=this.targeting(state);
      delete value.KinkyDungeonTargetingSpell;delete value.KinkyDungeonTargetingSpellItem;delete value.KinkyDungeonTargetingSpellWeapon;
      return pack(value);
    }
    targeting(state){
      const spell=state.KinkyDungeonTargetingSpell;
      return spell?{spell:spell.name,item:state.KinkyDungeonTargetingSpellItem?.name,weapon:state.KinkyDungeonTargetingSpellWeapon?.name,quantity:spell.name==='useConsumable'?spell.quantity:undefined}:null;
    }
    clearTargeting(){for(const name of ['KinkyDungeonTargetingSpell','KinkyDungeonTargetingSpellItem','KinkyDungeonTargetingSpellWeapon'])this.personal[name]?.set(null);}
    consumableTarget(item,quantity=1){
      const definition=binding('KDConsumable')?.get()?.(item);
      if(!definition?.itemEffect)return null;
      const range=binding('KDGetPotionRange')?.get()?.(item,definition.itemEffect);
      // Stock KDTargetConsumable's transient spell has no catalogue entry.
      return {name:'useConsumable',components:[],level:1,type:'special',special:'useConsumable',noMiscast:true,manacost:0,quantity,itemEffect:definition.itemEffect,noconsume:true,onhit:'',time:25,power:0,range:range??definition.range,size:1,damage:''};
    }
    restoreTargeting(state){
      if(!Object.hasOwn(state,'ktTargeting'))return;
      const target=state.ktTargeting;delete state.ktTargeting;
      const item=target?.item?binding('KDConsumable')?.get()?.({name:target.item}):null;
      state.KinkyDungeonTargetingSpell=target?(target.spell==='useConsumable'?this.consumableTarget({name:target.item},target.quantity):binding('KinkyDungeonFindSpell')?.get()?.(target.spell,true)):null;
      state.KinkyDungeonTargetingSpellItem=item||null;
      state.KinkyDungeonTargetingSpellWeapon=target?.weapon?binding('KDWeapon')?.get()?.({name:target.weapon}):null;
    }
    filterGuestItems(inventory) {
      for(const [type,lookup] of [['consumable','KDConsumable'],['weapon','KDWeapon'],['outfit','KDOutfit'],['looserestraint','KDRestraint'],['restraint','KDRestraint']]){
        const items=inventory?.get(type),resolve=binding(lookup)?.get();
        if(!items||typeof resolve!=='function')continue;
        for(const [id,item] of items){
          if(!item||!resolve(item)){items.delete(id);continue;}
          if(type==='restraint'){
            let layer=item;
            while(layer.dynamicLink){
              if(!resolve(layer.dynamicLink))layer.dynamicLink=layer.dynamicLink.dynamicLink;
              else layer=layer.dynamicLink;
            }
          }
        }
      }
    }
    fromWire(wire) {
      const value = unpack(wire);
      if (value.KinkyDungeonSpells) {
        const find = binding('KinkyDungeonFindSpell', true).get();
        value.KinkyDungeonSpells = value.KinkyDungeonSpells.map(name => { const spell = find(name, true); ensure(spell, 'Missing stock spell: ' + name); return spell; });
      }
      value.KinkyDungeonDrawState ??= 'Game'; value.KinkyDungeonCurrentFilter ??= 'All';
      // Older party saves can retain a guest's unusable stock save popup.
      if(value.KinkyDungeonState==='Save')value.KinkyDungeonState='Game';
      value.KinkyDungeonLastTurnAction ??= '';value.KinkyDungeonCheckClothesLoss ??= true;
      if(this.personal.KDPlayerHitBy)value.KDPlayerHitBy ??= [];
      this.restoreTargeting(value);
      return value;
    }
    snapshot() {
      this.characters.set(this.active, this.character());
      const world = this.capture(this.world);
      // Stock saves also store compact enemy definitions and restore the local
      // catalog. Do not try to transmit the catalog's executable callbacks.
      const map = world.KDMapData;
      if(world.KDWorldMap) world.KDWorldMap=Object.fromEntries(Object.entries(world.KDWorldMap).map(([k,v])=>[k,{...v,data:{}}]));
      if(world.KDPersistentNPCs) world.KDPersistentNPCs=JSON.parse(JSON.stringify(world.KDPersistentNPCs));
      world.KDMapData = { ...map, Entities: map.Entities.map(e => ({ ...e, Enemy: e.modified ? e.Enemy : e.Enemy ? { name: typeof e.Enemy === 'string' ? e.Enemy : e.Enemy.name } : undefined })) };
      this.publicRoster = this.roster.map(p => ({ ...p, mapId:this.worlds.location(p.id), floor:this.worlds.maps.get(this.worlds.location(p.id))?.MiniGameKinkyDungeonLevel, room:JSON.parse(this.worlds.location(p.id))[2]||'Dungeon', appearance:this.appearances[p.id], x: this.entity(p.id)?.x, y: this.entity(p.id)?.y, ...this.interactions.publicInfo(p.id) }));
      return { ...this.worlds.save(), settings:clone(this.settings), cosmetics:clone(this.cosmetics), world: pack(world), characters: Object.fromEntries([...this.characters].map(([id, state]) => [id, this.toWire(state)])), party: clone(this.publicRoster), presentations: Object.fromEntries([...this.characters].map(([id, state]) => [id, { revision: this.presentationRevisions.get(id) || 0, state:state.KinkyDungeonState, drawState: state.KinkyDungeonDrawState, inventoryFilter: state.KinkyDungeonCurrentFilter }])), cooperation: this.interactions.save(), interactionViews: Object.fromEntries(this.roster.map(p => [p.id, this.interactions.view(p.id)])) };
    }
    apply(view, id, forcePresentation = false) {
      const previousPlayer=this.localId===id&&!forcePresentation?this.personal.KinkyDungeonPlayerEntity.get():null;
      this.rememberPath(this.active);
      const previousMap=this.worlds.location(this.active),previousState=this.personal.KinkyDungeonState?.get(),previousDraw=this.personal.KinkyDungeonDrawState?.get(),previousGame=this.personal.KDGameData.get();
      this.restore(this.world, unpack(view.world));
      this.worlds.maps.clear();this.worlds.locations.clear();this.worlds.store();
      for(const player of view.party)this.worlds.locations.set(player.id,player.mapId||this.worlds.current);
      this.worlds.locations.set(id,view.mapId||view.party.find(p=>p.id===id)?.mapId||this.worlds.current);
      this.active = id;this.localId=id;
      if(forcePresentation){this.cosmetics[id]=this.localCosmetic;this.renderCharacters.set(id,this.originalCharacter);this.characterCosmetics.delete(id);}
      this.activateCharacter(id,forcePresentation);
      this.worlds.locations.set(id,this.worlds.current);
      const state = this.fromWire(view.character), presentation = view.presentation;
      if(!this.isHost&&!forcePresentation)guestPosition(state.KinkyDungeonPlayerEntity,
        previousMap===this.worlds.location(id)?previousPlayer:null);
      const changed = forcePresentation || this.appliedPresentation === null || presentation && presentation.revision !== this.appliedPresentation;
      if (!changed) {
        for(const name of ['KinkyDungeonDrawState','KinkyDungeonCurrentFilter','KinkyDungeonTargetingSpell','KinkyDungeonTargetingSpellItem','KinkyDungeonTargetingSpellWeapon'])delete state[name];
        if(previousMap===this.worlds.location(id)&&['Game','JourneyMap'].includes(previousState)&&['Game','JourneyMap'].includes(state.KinkyDungeonState)){
          delete state.KinkyDungeonState;
          if((previousState==='JourneyMap'||previousDraw==='JourneyMap')&&previousGame.JourneyX===state.KDGameData.JourneyX&&previousGame.JourneyY===state.KDGameData.JourneyY){
            state.KDGameData.JourneyTarget=clone(previousGame.JourneyTarget);state.KDGameData.UseJourneyTarget=previousGame.UseJourneyTarget;
          }
        }
      }
      else if (presentation) {
        state.KinkyDungeonState=presentation.state==='Save'?'Game':presentation.state??state.KinkyDungeonState;
        state.KinkyDungeonDrawState = presentation.drawState ?? 'Game';
        state.KinkyDungeonCurrentFilter = presentation.inventoryFilter ?? 'All';
      }
      this.restore(this.personal, state);
      // Resolve variants against this snapshot's tables. Only the decoded
      // guest copy is filtered. Every new snapshot retries missing definitions.
      if(!this.isHost)this.filterGuestItems(state.KinkyDungeonInventory);
      this.restorePath(id);
      this.appliedPresentation = presentation?.revision ?? 0;
      this.characters.set(id, this.character()); this.roster = clone(view.party);
      this.publicRoster = clone(view.party); this.interactions.localView = view.interactions ? clone(view.interactions) : null;
      for (const player of this.roster) if (player.id !== id) this.characters.set(player.id, { KinkyDungeonPlayerEntity: { id: -player.id, player: true, x: player.x, y: player.y, visual_x: player.x, visual_y: player.y, leash: clone(player.leash) } });
      for (const enemy of this.world.KDMapData.get().Entities) binding('KDUnPackEnemy', true).get()(enemy);
      this.syncPlayers(); this.refresh();
      const C=binding('KinkyDungeonPlayer')?.get();if(C){binding('KDRefreshCharacter')?.get()?.set?.(C,true);binding('KinkyDungeonCheckClothesLoss')?.set(true);binding('KinkyDungeonDressPlayer')?.get()?.(C,false,true);}
    }
    restoreSnapshot(snapshot) {
      this.restore(this.world,unpack(snapshot.world));
      this.characters=new Map(Object.entries(snapshot.characters).map(([id,wire])=>[Number(id),this.fromWire(wire)]));
      this.settings={individualMovement:true,...snapshot.settings};this.cosmetics=clone(snapshot.cosmetics||{});
      this.active=1;this.restore(this.personal,this.characters.get(1));
      if(snapshot.maps)this.worlds.restore(snapshot);else{this.worlds.maps.clear();this.worlds.locations.clear();const key=this.worlds.store();for(const id of this.characters.keys())this.worlds.locations.set(id,key);}
      this.restorePath(this.active);
      this.interactions.load(snapshot.cooperation);this.syncPlayers();this.refresh();
    }
    refresh() {
      for (const name of ['KDUpdateEnemyCache', 'KDUpdateFog', 'KinkyDungeonUpdateLightGrid', 'KDRefresh', 'KDRefreshSpellCache', 'KDRefreshCharacter']) {
        const b = binding(name); if (b && typeof b.get() === 'boolean') b.set(true);
      }
      const cache = binding('KDPathCache'); if (cache) cache.set(new Map());
      const damage = binding('KinkyDungeonGetPlayerWeaponDamage'); if (damage) damage.get()();
    }
    journeyInput(data){
      const game=this.personal.KDGameData.get(),target=game.JourneyTarget;
      return game.UseJourneyTarget&&target?{...data,ktJourney:{x:target.x,y:target.y}}:data;
    }
    guardInput(type,data){
      const get=name=>binding(name)?.get(),player=this.personal.KinkyDungeonPlayerEntity.get(),game=this.personal.KDGameData.get();
      const reject=message=>{this.lastInputRejection=message;this.interactions.event([this.active],'Action rejected: '+message,false);return false;};
      const remote=this.active!==this.localId;
      if(data.ktJourney){
        const target=data.ktJourney,current=game.JourneyMap?.[game.JourneyX+','+game.JourneyY];
        if(type!=='movestairs'||!game.UseJourneyTarget||!get('KDGetAltType')?.(get('MiniGameKinkyDungeonLevel'))?.requireJourneyTarget||!get('KinkyDungeonStairTiles')?.includes(get('KinkyDungeonMapGet')?.(player.x,player.y))||!game.JourneyMap?.[target.x+','+target.y]||!current?.Connections?.some(c=>c.x===target.x&&c.y===target.y))return reject('Choose a connected destination while standing on the journey-choice stairs');
        game.JourneyTarget={x:target.x,y:target.y};game.UseJourneyTarget=true;delete data.ktJourney;
      }
      if(['tightenNPCRestraint','releaseNPC','ransomNPC','freeNPCRestraint','addNPCRestraint'].includes(type))data.player=player.id;
      if(['spellChoice','spellCastFromBook','toggleSpell'].includes(type)){
        const spells=this.personal.KinkyDungeonSpells?.get()||[],index=type==='toggleSpell'?this.personal.KinkyDungeonSpellChoices?.get()?.[data.i]:data.CurrentSpell;
        if(!Number.isInteger(index)||index<0||index>=spells.length||!spells[index])return reject('That spell is not learned.');
      }
      if(type==='switchWeapon'&&data.weapon&&data.weapon!=='Unarmed'&&!get('KinkyDungeonInventoryGetWeapon')?.(data.weapon))return reject('That weapon is not owned.');
      if(type==='tryCastSpell'){
        let spell=get('KinkyDungeonFindSpell')?.(data.spellname,true);
        const learned=new Set((this.personal.KinkyDungeonSpells?.get()||[]).map(s=>s.name));
        let permitted=spell&&(learned.has(spell.name)||spell.upcastFrom&&learned.has(spell.upcastFrom));
        if(data.targetingSpellItem){
          const name=data.targetingSpellItem.name,owned=get('KinkyDungeonInventoryGetConsumable')?.(name),definition=owned&&get('KDConsumable')?.(owned);
          const quantity=data.spellname==='useConsumable'?this.personal.KinkyDungeonTargetingSpell?.get()?.quantity||1:definition?.useQuantity??1;
          if(!definition||!Number.isInteger(quantity)||quantity<0||!(owned.quantity>=Math.max(1,quantity)))return reject('That targeting item is not owned.');
          if(data.spellname==='useConsumable')spell=this.consumableTarget(owned,quantity);
          if(!spell||!(data.spellname==='useConsumable'?definition.itemEffect:definition.type==='targetspell'&&definition.spell===spell.name))return reject('That item cannot cast this spell.');
          data.spell=spell;data.targetingSpellItem=definition;this.personal.KinkyDungeonTargetingSpellItem?.set(definition);this.personal.KinkyDungeonTargetingSpellWeapon?.set(null);permitted=true;
        }else if(data.targetingSpellWeapon){
          const name=this.personal.KinkyDungeonPlayerWeapon?.get(),owned=get('KinkyDungeonInventoryGetWeapon')?.(name),damage=this.personal.KinkyDungeonPlayerDamage?.get();
          if(!spell||!owned||![name,damage?.name].includes(data.targetingSpellWeapon.name)||damage?.special?.spell!==spell.name)return reject('That weapon special is not available.');
          data.targetingSpellWeapon=damage;this.personal.KinkyDungeonTargetingSpellWeapon?.set(damage);this.personal.KinkyDungeonTargetingSpellItem?.set(null);permitted=true;
        }
        if(!permitted&&get('KDBondageSpell')?.name!==data.spellname)return reject('That spell is not available to this character.');
        if(!Number.isFinite(data.tx)||!Number.isFinite(data.ty)||data.tx<0||data.ty<0||data.tx>=this.world.KDMapData.get().GridWidth||data.ty>=this.world.KDMapData.get().GridHeight)return reject('That spell target is outside this map.');
        data.player=player;
        delete data.enemy;
      }
      if(type==='inventoryAction'){
        data.player=player;data.container=get('KDInventoryActionContainer')?.(player);
        if(data.action){
          const actions=get('KDInventoryAction');if(typeof data.action!=='string'||!actions||!Object.hasOwn(actions,data.action))return reject('Unknown inventory action.');
          const name=data.item?.name;
          data.item=typeof name==='string'?(data.item?.type===get('Restraint')?get('KinkyDungeonInventoryGetWorn')?.(name):get('KinkyDungeonInventoryGetSafe')?.(name,data.container)):null;
          if(!data.item)return reject('That item is not available in this inventory.');
        }
      }
      if(type==='equip'||type==='equipRestraintGeneric'){
        const container=get('KDInventoryActionContainer')?.(player);let owned,definition;
        if(type==='equip'){
          owned=get('KinkyDungeonInventoryGetLoose')?.(data.inventoryVariant||data.name,container);
          if(!owned||!(owned.quantity>0))return reject('That restraint is not owned.');
          definition=get('KDRest')?.(owned.name);if(!definition?.Group)return reject('Unknown restraint.');
          data.name=owned.name;data.inventoryVariant=owned.name!==definition.name?owned.name:undefined;data.curse=owned.curse;data.events=owned.events||[];data.faction=owned.faction;
        }else{
          const recipes=get('KDGenericRestraintRawCache'),recipe=recipes&&Object.hasOwn(recipes,data.name)?recipes[data.name]:null;
          owned=recipe&&get('KinkyDungeonInventoryGetLoose')?.(recipe.raw,container);definition=get('KDRest')?.(data.name);
          if(!recipe||!definition?.Group||!owned||!(owned.quantity>=recipe.count))return reject('The required binding materials are not owned.');
          data.item=owned;data.quantity=recipe.count;data.duration=1;data.events=definition.events||[];data.curse=undefined;data.faction=owned.faction;data.inventoryVariant=undefined;
        }
        data.container=container;data.group=definition.Group;data.currentItem=get('KinkyDungeonGetRestraintItem')?.(definition.Group)?.name;
      }
      if(type==='recycleBuild'){
        if(!['Summit','PerkRoom'].includes(this.world.KDMapData.get().RoomType))return reject('Crafting requires a recycler facility.');
        const recipe=(get('KDListRecyclerCats')?.()||[]).flatMap(cat=>cat.items||[]).find(item=>item.name===data.selectedItem?.name);
        if(!recipe||recipe.prereq&&!recipe.prereq())return reject('That crafting recipe is not available.');
        data.selectedItem=recipe;
      }
      if(type==='heart'){
        const coords=typeof data.targetTile==='string'?data.targetTile.split(',').map(Number):[],tile=get('KinkyDungeonTilesGet')?.(data.targetTile),stat=get('KDStat')?.[data.type];
        if(!['AP','SP','MP','WP'].includes(data.type)||!stat||tile?.Type!=='Tablet'||tile?.Name!=='Heart'||coords.length!==2||!coords.every(Number.isInteger)||Math.max(Math.abs(coords[0]-player.x),Math.abs(coords[1]-player.y))>1.5)return reject('No stat tablet is available here.');
        const maximum=stat.getMax(player);if(maximum>=(get('KDMaxStat')||40))return reject('That stat is already at its maximum.');
        data.amount=2.5-(maximum>=20?0.5:0)-(maximum>=30?1:0);
      }
      if(type==='pickup'){
        // Another player may have taken the item earlier in this round.
        const map=this.world.KDMapData.get();
        if(data.x>=map.GridWidth||data.y>=map.GridHeight||Math.max(Math.abs(data.x-player.x),Math.abs(data.y-player.y))>1)
          return reject('Move next to the item to pick it up.');
        if(!map.GroundItems?.some(item=>item.x===data.x&&item.y===data.y))return reject('That item is no longer here.');
      }
      if(type==='orb'){
        const reps=this.personal.KinkyDungeonGoddessRep?.get();
        if(!Number.isInteger(data.x)||!Number.isInteger(data.y)||Math.max(Math.abs(data.x-player.x),Math.abs(data.y-player.y))>1.5||get('KinkyDungeonMapGet')?.(data.x,data.y)!=='O'||!reps||!Object.hasOwn(reps,data.shrine))return reject('No spell orb is available here.');
        data.Amount=1;const privilege=get('KDEntityBuffedStat')?.(player,'DivinePrivilege')||0,mult=get('KinkyDungeonMultiplicativeStat')?.(privilege)||1;
        data.Rep=Math.abs(data.Rep-0.9*mult)<1e-8?0.9*mult:mult;
      }
      if(['aid','rescue','penance','champion'].includes(type)){
        const reps=this.personal.KinkyDungeonGoddessRep?.get();if(!reps||!Object.hasOwn(reps,data.rep))return reject('Unknown goddess.');
        data.value=reps[data.rep];
        if(type==='aid'&&!get('KinkyDungeonCanAidMana')?.(data.rep,data.value)||type==='rescue'&&this.personal.KinkyDungeonRescued?.get()?.[data.rep]||type==='penance'&&!get('KinkyDungeonCanPenance')?.(data.rep,data.value))return reject('That goddess help is not available.');
      }
      if(remote&&type==='dialogue'){
        if(!game.CurrentDialog||data.dialogue!==game.CurrentDialog||data.click!==true)return reject('That dialogue is not active.');
        const prefix=game.CurrentDialogStage?game.CurrentDialogStage+'_':'',key=typeof data.dialogueStage==='string'&&data.dialogueStage.startsWith(prefix)?data.dialogueStage.slice(prefix.length):null;
        const options=get('KDGetDialogue')?.()?.options,option=options&&Object.hasOwn(options,key)?options[key]:null,gagged=get('KDDialogueGagged')?.()||false;
        if(!option||option.prerequisiteFunction&&!option.prerequisiteFunction(gagged,player)||option.greyoutFunction&&!option.greyoutFunction(gagged,player)||option.gagRequired&&!gagged||option.gagDisabled&&gagged)return reject('That dialogue choice is not available.');
        data.enemy=game.CurrentDialogMsgID||undefined;data.speaker=game.CurrentDialogMsgSpeaker;data.personality=game.CurrentDialogMsgPersonality;
      }
      if(remote&&type==='talk'){
        const enemy=this.world.KDMapData.get().Entities.find(e=>e.id===data.id);
        if(!enemy)return reject('That NPC is not here.');
        const allowed=[enemy.specialdialogue,enemy.Enemy?.specialdialogue];if(get('KDIsImprisoned')?.(enemy))allowed.push(enemy.prisondialogue||'PrisonerJailBug');if(get('KDAllied')?.(enemy)||get('KDHostile')&&!get('KDHostile')(enemy))allowed.push('GenericAlly');
        if(!allowed.includes(data.d)||!data.moveTo&&Math.max(Math.abs(enemy.x-player.x),Math.abs(enemy.y-player.y))>1.5)return reject('That NPC conversation is not available.');
      }
      if(['doattack','docapture'].includes(type)){
        const cost=get('KDAttackCost')?.(undefined,!remote)?.attackCost;
        if(!Number.isFinite(cost)||cost>0)return reject('Cannot calculate this attack cost.');
        data.attackCost=cost;if(!get('KinkyDungeonHasStamina')?.(Math.abs(cost),true))return reject('Not enough stamina to attack.');
      }
      if(type==='tick'&&data.sleep&&remote){if(!(game.SleepTurns>0))return reject('This character is not resting.');data.ktAuto='sleep';}
      return true;
    }
    beginAutomatic(kind) {
      const game=this.personal.KDGameData.get();
      if(kind==='sleep'){
        if(!(game.SleepTurns>0))return false;
        game.SleepTurns--;
        if(binding('KinkyDungeonAggressive')?.get()?.()){
          const total=this.personal.KinkyDungeonTotalSleepTurns;if(total)total.set(total.get()+1);
        }
        if(this.personal.KinkyDungeonStatStamina?.get()>=this.personal.KinkyDungeonStatStaminaMax?.get()&&this.personal.KinkyDungeonStatWill?.get()>=this.personal.KinkyDungeonStatWillMax?.get())game.SleepTurns=0;
        binding('KDIncreaseOfferFatigue')?.get()?.(-1);
      }else if(kind==='play'){
        if(!(game.PlaySelfTurns>0))return false;
      }else if(kind==='freeze'){
        const freeze=this.personal.KinkyDungeonStatFreeze;if(!(freeze?.get()>0))return false;
        freeze.set(freeze.get()-1);game.BalancePause=true;
      }else if(kind==='slow'){
        if(!(game.SlowMoveTurns>0))return false;
        game.SlowMoveTurns--;game.BalancePause=true;
      }
      return true;
    }
    finishAutomatic(kind) {
      const game=this.personal.KDGameData.get();
      if(kind==='play'){game.PlaySelfTurns--;game.BalancePause=true;}
      if(kind==='sleep'&&game.SleepTurns===0){
        const data={interrupt:false,kneelTurns:1};binding('KinkyDungeonSendEvent')?.get()?.('sleepEnd',data);
        binding('KDChangeStamina')?.get()?.('','','',0);binding('KDChangeWill')?.get()?.('','','',0);game.KneelTurns=data.kneelTurns;
      }else if(kind==='play'&&game.SleepTurns===0)binding('KDChangeStamina')?.get()?.('','','',0);
    }
    resolve(batch) {
      this.setRoster(batch.players);
      this.interactions.beginRound(batch.round);
      const tick = this.tick?.get(); let delta = batch.timed ? 1 : 0;
      const actionTimes = new Map();
      this.stairActions=new Set(batch.actions.filter(a=>['move','movestairs'].includes(a.input.type)).map(a=>a.playerId));
      try {
        this.collecting = true;
        for (const action of batch.actions) {
        this.withPlayer(action.playerId, () => {
          this.elapsed = 0;
          const input = core.validateInput(action.input,true);
          if(input.type==='ktIdle'){this.personal.KinkyDungeonLastAction?.set('Wait');actionTimes.set(action.playerId,0);return;}
          this.interactions.support.onAction(action.playerId,input);
          ensure(input.type === 'ktInteract' || Object.hasOwn(this.inputTypes, input.type), 'Unsupported input in this KD build');
          if (!this.interactions.allowInput(action.playerId, input)) { delta = Math.max(delta, this.elapsed); return; }
          if (input.type === 'ktInteract') this.interactions.process(action.playerId, input.data, batch.round);
          else {
            if (input.type === 'tick') this.personal.KinkyDungeonLastAction?.set('Wait');
            const data=clone(input.data);
            if(!this.guardInput(input.type,data)){if(input.type==='tryCastSpell')this.clearTargeting();return;}
            if(['move','movestairs'].includes(input.type)&&this.personal.KinkyDungeonState?.get()==='JourneyMap')this.personal.KinkyDungeonState.set('Game');
            if(core.entityInputs.has(input.type)){
              const id=data.enemy?.id;
              data.enemy=this.world.KDMapData.get().Entities.find(e=>e.id===id)||this.personal.KDGameData.get()?.Party?.find(e=>e.id===id);
              if(!data.enemy)return;
              if(input.type==='onMe')data.player=this.personal.KinkyDungeonPlayerEntity.get();
            }
            // These stock counters change in the renderer, outside the input
            // handler. Replay that step for guests in their host-owned state.
            const automatic=action.playerId!==this.localId?data.ktAuto:null;
            if(automatic&&!this.beginAutomatic(automatic))return;
            this.process(input.type, data);
            // Stock clears targeting in its click handler after enqueueing the
            // cast. Replay that presentation step for the host-owned actor too.
            if(input.type==='tryCastSpell')this.clearTargeting();
            if(automatic)this.finishAutomatic(automatic);
          }
          delta = Math.max(delta, this.elapsed); actionTimes.set(action.playerId, this.elapsed);
        });
        }
        this.interactions.syncCarried();
        this.interactions.tickCarries(delta);
        this.collecting = false; this.running = true;
        this.worlds.maintenance.clear(); this.worlds.visited=new Set(batch.actions.map(a=>this.worlds.location(a.playerId)));
        // Each player's personal effects tick, while the shared enemy/bullet/tile
        // systems run once. All characters experience the same elapsed round time.
        for (let i = 0; delta > 0 && i < batch.actions.length; i++) {
          const id=batch.actions[i].playerId;
          this.suppressWorld = batch.actions.slice(i+1).some(a=>this.sameMap(a.playerId,id));
          if (this.tick && tick !== undefined) this.tick.set(tick);
          this.withPlayer(batch.actions[i].playerId, () => {
            // A menu-only input still experiences the party's elapsed time as a
            // wait. Stock otherwise cancels Offhand using a stale last action.
            if (delta > 0 && (actionTimes.get(this.active) || 0) === 0) this.personal.KinkyDungeonLastAction?.set('Wait');
            // Offscreen floors never receive a browser draw. Build their stock
            // light/vision grids before AI reads player light for detection.
            // Invalidate the light cache for the selected player position, since
            // stock large-map lighting is calculated around the current actor.
            binding('KDSparseLightCache')?.set({});
            binding('KDUpdateVision')?.get()?.();
            this.advance(delta, true);
          });
        }
      } finally { this.interactions.syncCarried(); this.collecting = false; this.running = false; this.suppressWorld = false; this.stairActions=null; this.syncPlayers(); this.refresh(); }
      return this.snapshot();
    }
    relocateOverlaps() {
      for (const p of this.localMembers().sort((a,b)=>(a.id===this.active?-1:b.id===this.active?1:a.id-b.id))) {
        if (this.interactions.passenger(p.id)) continue;
        const entity = this.entity(p.id), tile = this.freeTile(entity, p.id);
        Object.assign(entity, tile, { visual_x: tile.x, visual_y: tile.y });
      }
    }
    dispose() {
      for (const undo of this.hooks.reverse()) undo(); this.hooks = [];
      const models=binding('KDCurrentModels')?.get();
      for(const C of this.renderCharacters.values())if(C!==this.originalCharacter){const model=models?.get(C);for(const info of model?.Containers?.values()||[]){info.Mesh.destroy();info.RenderTexture.destroy(true);info.Container.destroy({children:true});}models?.delete(C);binding('KDRefreshCharacter')?.get()?.delete?.(C);}
      this.renderCharacters.clear();
      this.players.set(this.originalPlayers);binding('KinkyDungeonPlayer')?.set(this.originalCharacter);if(this.originalDefault)binding('KDGetDressList')?.get()?.() && (binding('KDGetDressList').get()().Default=this.originalDefault); this.applied = false;
    }
  }
  const api = { StockAdapter, guestPosition };
  root.KinksTogetherAdapter = api;
})(globalThis);

/* Kinks Together. Copyright (c) 2026. SPDX-License-Identifier: MIT */
(function(root){
  'use strict';
  function isolateControls(node,read,write){
    node.style.userSelect='none';
    const release=()=>{
      read('KinkyDungeonGameKey')?.keyPressed?.fill(false);
      const times=read('KDLastKeyTime');if(times)for(const key of Object.keys(times))delete times[key];
      for(const name of ['KinkyDungeonKeybindingCurrentKey','KinkyDungeonKeybindingCurrentKeyRelease'])write(name,'');
      write('KinkyDungeonLastMoveTimerStart',0);write('mouseDown',false);
    };
    // A key/mouse press may have started on the canvas. Clear held input when
    // focus enters our controls, and on releases that cannot bubble to stock.
    node.addEventListener('focusin',release);
    for(const type of ['keydown','keyup','wheel','mousedown','mouseup','click','mousemove','contextmenu'])node.addEventListener(type,event=>{
      if(['keydown','keyup','mousedown','mouseup'].includes(type))release();
      event.stopPropagation();
    });
  }
  class GameMenu {
    constructor({read,write,api,partyMenu,hostDialog,address,name,room,password,saves,onError=()=>{}}){Object.assign(this,{read,write,api,partyMenu,hostDialog,address,name,room,password,saves,onError});this.pendingHost=false;this.worlds=[];this.worldError='';}
    syncTheme(){
      const next=root.KDUIThemes?.status?.().theme||'original';if(next===this.theme)return;
      this.theme=next;
      // Match Dungeon UI Themes 0.4.0 (MIT); leave its ZIP unchanged.
      const palettes={rope:['#211e1a','#332d25','#806e4f','#c5a36c','#eee6d5'],clean:['#171923','#252838','#484c61','#ac9be1','#edeef5']};
      const p=palettes[next];
      if(!this.themeStyle){this.themeStyle=root.document.createElement('style');this.themeStyle.id='kt-ui-theme';root.document.body.append(this.themeStyle);}
      this.themeStyle.textContent=p?`
        #kt-host-dialog>div,#kt-connection-dialog>div{background:${p[0]}!important;color:${p[4]}!important;border-color:${p[2]}!important;font-family:${next==='clean'?'"Roboto Regular",sans-serif':'"Inconsolata Medium",monospace'}!important}
        #kt-host-dialog button,#kt-host-dialog input,#kt-host-dialog select,#kt-connection-dialog button,#kt-connection-dialog input{background:${p[1]}!important;color:${p[4]}!important;border:1px solid ${p[2]}!important;border-radius:4px;font-family:inherit}
        #kt-host-dialog button:hover,#kt-connection-dialog button:hover{border-color:${p[3]}!important}
        #kt-host-dialog strong,#kt-connection-dialog h2,#kt-host-dialog summary{color:${p[3]}!important}
      `:'';
    }
    install(){
      const draw=this.read('DrawButtonKDEx'),run=this.read('KinkyDungeonRun'),render=this.read('KDRender');
      if(!draw||!run||!render)return;
      const read=this.read;
      this.syncTheme();
      const themed=()=>this.theme==='rope'||this.theme==='clean';
      const primary=['GameContinue','GameStart','LoadGame','KTMultiplayer','GameToggles','KDExitButton'];
      const drawMenuButton=(id,action,enabled,x,y,w,h,...rest)=>{
        const index=primary.indexOf(id);
        if(themed()&&read('KinkyDungeonState')==='Menu'&&index>=0&&read('DrawButtonKDExTo')){
          // Bypass the theme's five-button layout while retaining its surface,
          // font and hover renderers. This works with either mod load order.
          return read('DrawButtonKDExTo')(read('kdcanvas'),id,action,enabled,780,350+index*72,440,64,...rest);
        }
        return draw(id,action,enabled,x,y,w,h,...rest);
      };
      const specialButton=(id,action,enabled,x,y,w,h,...rest)=>{
        if(read('KinkyDungeonState')==='Menu'){
          if(id==='GameStart')this.newWorldAction=action;
          if(!themed()&&x===825&&y>=600&&y<=840)y+=80;
        }
        if (read('KinkyDungeonState')==='Game' && read('KinkyDungeonDrawState')==='Restart') {
          if (this.partyMenu.page) {
            if (id==='returnbutton') this.partyMenu.render(draw, action);
            if (['returnbutton','quit','jailCapture','chechperks','GameToggles','ConsentToggles'].includes(id)) return;
          }
          if (id==='returnbutton') {
            draw('KTWorldMultiplayer', () => {
              this.partyMenu.open('Multiplayer');
              return true;
            }, true, x, y, 260, h, this.partyMenu.label(), rest[1], '');
            y-=200;
          } else if (id==='chechperks') {
            x=1265;
            y=550;
            w=260;
          } else if (id==='quit' && this.api.connected) {
            rest[0]='Save and leave multiplayer';
            action=()=>{
              if (!this.leaving) {
                this.leaving=true;
                this.api.leave().then(()=>{
                  this.write('KinkyDungeonState','Menu');
                  this.partyMenu.close();
                }).catch(error=>{
                  this.worldError=error.message;
                  this.onError(error);
                  this.partyMenu.open('Multiplayer');
                }).finally(()=>{this.leaving=false;});
              }
              return true;
            };
          }
        }
        const result=drawMenuButton(id,action,enabled,x,y,w,h,...rest);
        if(id==='LoadGame'&&read('KinkyDungeonState')==='Menu')drawMenuButton('KTMultiplayer',()=>{this.open();return true;},true,825,600,350,64,'Multiplayer',read('KDBaseWhite')||'#fff','');
        return result;
      };
      // Most buttons need no layout changes. Forward optional mod arguments
      // without collecting and spreading them twice on each frame.
      this.write('DrawButtonKDEx',function(id,action,enabled,x,y,w,h){
        const state=read('KinkyDungeonState');
        if(state==='Menu'||(state==='Game'&&read('KinkyDungeonDrawState')==='Restart')||arguments.length<7)
          return specialButton.apply(undefined,arguments);
        return draw.apply(undefined,arguments);
      });
      const character=read('DrawCharacter');if(character)this.write('DrawCharacter',(...args)=>{
        if(themed()&&['KinksTogetherMultiplayer','KinksTogetherWorlds'].includes(read('KinkyDungeonState')))return;
        return character(...args);
      });
      const color=()=>read('KDBaseWhite')||'#fff';
      const title=text=>read('DrawTextKD')(text,1000,230,color(),read('KDTextGray2')||'#333');
      const button=(id,label,y,call,enabled=true)=>draw(id,()=>{Promise.resolve().then(call).catch(error=>{this.worldError=error.message;});return true;},enabled,themed()?780:825,y,themed()?440:350,64,label,color(),'');
      render.KinksTogetherMultiplayer=()=>{
        title('Multiplayer');
        button('KTHostNew','Host new world',350,()=>{this.pendingHost=true;this.newWorldAction();},!!this.newWorldAction);
        button('KTHostSaved','Host saved world',430,()=>this.savedWorlds());
        button('KTJoinMenu','Join game',510,()=>this.joinDialog());
        button('KTBackMenu','Back',670,()=>this.write('KinkyDungeonState','Menu'));
        if(this.worldError)read('DrawTextFitKD')(this.worldError,1000,770,1000,'#ffc5ad','#222',20);
      };
      render.KinksTogetherWorlds=()=>{
        title('Host saved world');
        if(this.worldLoading)read('DrawTextKD')('Loading saved worlds…',1000,330,color(),'#333');
        else if(!this.worlds.length&&!this.worldError)read('DrawTextKD')('No saved multiplayer worlds yet.',1000,330,color(),'#333');
        const page=this.worldPage||0;
        for(const [i,world] of this.worlds.slice(page*5,page*5+5).entries())button('KTWorld'+world.slot,'Slot '+world.slot+' · '+world.name+' · '+world.players+' players',330+i*80,()=>{
          this.startSavedWorld(world);
        });
        if(page>0)button('KTWorldPrevious','Previous',750,()=>{this.worldPage--;});
        if((page+1)*5<this.worlds.length)button('KTWorldNext','Next',830,()=>{this.worldPage++;});
        button('KTWorldBack','Back',910,()=>this.open());
        if(this.worldError)read('DrawTextFitKD')(this.worldError,1000,250,1000,'#ffc5ad','#222',20);
      };
      this.partyMenu.close();
      this.hiddenMeshes=new Map();
      this.write('KinkyDungeonRun',(...args)=>{
        this.syncTheme();
        const menu=['Menu','KinksTogetherMultiplayer','KinksTogetherWorlds'].includes(read('KinkyDungeonState'));
        if(menu){for(const model of read('KDCurrentModels')?.values()||[])for(const info of model.Containers.values())if(info.Zoom<0.5&&!this.hiddenMeshes.has(info.Mesh)){this.hiddenMeshes.set(info.Mesh,info.Mesh.visible);info.Mesh.visible=false;}}
        else {for(const [mesh,visible] of this.hiddenMeshes)if(!mesh.destroyed)mesh.visible=visible;this.hiddenMeshes.clear();}
        const result=run(...args),state=read('KinkyDungeonState');
        if (this.partyMenu.page && (state!=='Game' || read('KinkyDungeonDrawState')!=='Restart')) this.partyMenu.close();
        if(this.pendingHost&&state==='Menu')this.pendingHost=false;
        if(this.pendingHost&&state==='Game'&&read('KDLoadingFinished')&&read('KinkyDungeonDrawState')==='Game'&&!read('KDGameData')?.CurrentDialog){
          this.pendingHost=false;try{this.hostDialog();}catch(error){this.worldError=error.message;}
        }
        return result;
      });
    }
    open(){if(this.api.connected)throw new Error('Leave the current party before returning to multiplayer setup');this.worldError='';this.partyMenu.close();this.write('KinkyDungeonState','KinksTogetherMultiplayer');}
    startSavedWorld(world){
      if(this.read('KDSaveBusy')||this.read('KDSaveQueue')?.length)throw new Error('Wait for the current save to finish, then load this world again.');
      this.write('KDSaveSlot',world.slot);root.localStorage.setItem('KinkyDungeonSave',world.code);this.pendingHost=true;this.read('KinkyDungeonStartNewGame')(true);this.write('KinkyDungeonDrawState','Game');
    }
    async savedWorlds(){
      this.worldError='';this.worlds=[];this.worldPage=0;this.worldLoading=true;this.write('KinkyDungeonState','KinksTogetherWorlds');
      try{
        const slots=await this.saves.savedSlots();
        const worlds=slots.map((code,index)=>{
          if(!code)return null;
          try{const data=root.KinksTogetherSaves.readSaveData(this.read,code);if(data.KinksTogether?.version!==2)return null;return {slot:index+1,code,name:data.KDGameData?.PlayerName||'World',players:data.KinksTogether.snapshot.party.length};}catch{return null;}
        });this.worlds=worlds.filter(Boolean);
      }catch(error){this.worldError=error.message;}finally{this.worldLoading=false;}
    }
    form(title){
      if(root.document.getElementById('kt-connection-dialog'))return null;
      const overlay=root.document.createElement('div');overlay.id='kt-connection-dialog';root.document.body.append(overlay);
      Object.assign(overlay.style,{position:'fixed',inset:'0',zIndex:'2147483647',background:'#000b',display:'grid',placeItems:'center',font:'20px monospace',color:'#eee'});
      const box=root.document.createElement('div');Object.assign(box.style,{padding:'24px',width:'520px',maxWidth:'90vw',background:'#3e485d',border:'1px solid #e9b84b',borderRadius:'6px',maxHeight:'90vh',overflow:'auto'});overlay.append(box);
      const heading=root.document.createElement('h2');heading.textContent=title;box.append(heading);
      isolateControls(overlay,this.read,this.write);
      const field=(label,value,type='text')=>{const row=root.document.createElement('label');row.style.display='block';row.style.margin='10px 0';row.textContent=label;const input=root.document.createElement('input');input.value=value;input.type=type;Object.assign(input.style,{display:'block',width:'100%',boxSizing:'border-box',font:'inherit',padding:'6px',background:'#242a36',color:'#eee',border:'1px solid #e9b84b'});row.append(input);box.append(row);return input;};
      const button=(label,call)=>{const b=root.document.createElement('button');b.textContent=label;Object.assign(b.style,{margin:'8px 8px 0 0',font:'inherit',padding:'8px 16px',background:'#242a36',color:'#eee',border:'1px solid #e9b84b'});b.onclick=call;box.append(b);return b;};
      return {overlay,box,field,button};
    }
    joinDialog(advanced=false){
      const f=this.form('Join game');if(!f)return;
      const hint=root.document.createElement('p');
      hint.textContent=advanced?'Paste the full invitation including # and the key. Ask the host for the room code and password.':'Paste everything from Copy invite, including # and the key. If you also have a room code, choose Join with room code.';
      f.box.append(hint);
      if(!advanced) {
        const ip=f.field('Host invitation',this.lastHostIP||'');
        ip.id='kt-join-ip';
        ip.placeholder='Paste the complete invitation';
        ip.autocomplete='off';
        const error=root.document.createElement('p');
        error.style.color='#ffc5ad';
        error.setAttribute('role','status');
        f.box.append(error);
        const join=f.button('Join game',async()=>{
          join.disabled=true;
          error.textContent='';
          try {
            const hostIP=ip.value.trim();
            await this.api.joinDirect(hostIP,()=>{
              if(this.read('KinkyDungeonState')!=='Game')this.guestWorld();
            });
            this.lastHostIP=hostIP;
            this.partyMenu.close();
            f.overlay.remove();
          } catch(e) {
            if(!this.api.connected)this.onLeave();
            error.textContent=e.transportFailure?'Could not reach the host. Check the LAN or VPN address and confirm the game is open.':e.message==='This host requires an advanced invitation'?'Choose Join with room code below. Ask the host for the room code and password.':e.message;
          } finally {
            join.disabled=false;
          }
        });
        join.id='kt-join-direct';
        ip.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();join.click();}};
        f.button('Join with room code',()=>{if(!join.disabled){
          if(ip.value.trim())this.address.value=ip.value.trim();
          f.overlay.remove();this.joinDialog(true);
        }});
        f.button('Cancel',()=>{if(!join.disabled)f.overlay.remove();});
        ip.focus();
        return;
      }
      const name=f.field('Your name',this.name.value),address=f.field('Full invitation',this.address.value),room=f.field('Room code',this.room.value),password=f.field('Room password',this.password.value,'password');
      const error=root.document.createElement('p');error.style.color='#ffc5ad';f.box.append(error);
      const join=f.button('Join game',async()=>{
        join.disabled=true;error.textContent='';
        try{this.name.value=name.value;this.address.value=address.value.trim();this.room.value=room.value.trim();this.password.value=password.value;
          await this.api.join(()=>{if(this.read('KinkyDungeonState')!=='Game')this.guestWorld();});this.partyMenu.close();f.overlay.remove();
        }catch(e){if(!this.api.connected)this.onLeave();error.textContent=e.message;}finally{join.disabled=false;}
      });
      f.button('Back',()=>{if(!join.disabled){this.lastHostIP=address.value.trim();f.overlay.remove();this.joinDialog();}});
      f.button('Cancel',()=>{if(!join.disabled)f.overlay.remove();});name.focus();
    }
    guestWorld(){
      if(this.read('KDSaveBusy')||this.read('KDSaveQueue')?.length)throw new Error('Wait for the current save to finish, then join again.');
      this.guest={slot:this.read('KDSaveSlot'),save:this.read('KinkyDungeonSaveGame'),latest:root.localStorage.getItem('KinkyDungeonSave'),loaded:this.saves.loaded,partySlot:this.saves.slot};
      this.write('KinkyDungeonSaveGame',()=>undefined);
      try{this.read('KinkyDungeonStartNewGame')();this.write('KinkyDungeonDrawState','Game');}catch(error){this.onLeave();throw error;}
    }
    onLeave(){
      if(!this.guest)return;const guest=this.guest;this.guest=null;
      this.write('KinkyDungeonSaveGame',guest.save);this.write('KDSaveSlot',guest.slot);this.saves.loaded=guest.loaded;this.saves.slot=guest.partySlot;
      if(guest.latest===null)root.localStorage.removeItem('KinkyDungeonSave');else root.localStorage.setItem('KinkyDungeonSave',guest.latest);
      this.open();
    }
  }
  root.KinksTogetherMenu={GameMenu,isolateControls};
})(globalThis);

/* Kinks Together. Copyright (c) 2026. SPDX-License-Identifier: MIT */
(function (root) {
  'use strict';
  if (root.KinksTogether) return;
  const { ensure, prepareInput, clone, VERSION } = root.KinksTogetherCore;
  const { StockAdapter } = root.KinksTogetherAdapter;
  let session = null, adapter = null, pollTimer = null, busy = false, queued = false, pendingSave = null, pendingImport = null, connecting = false, pendingPublication = null;
  let pendingInput=null,pollFlight=null,leaving=false,leaveFlight=null;
  const identifier=name=>typeof name==='string'&&/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(name);
  const read=name=>{
    try{
      // Read live KD bindings on every button without building two functions.
      if(name==='KinkyDungeonState')return KinkyDungeonState;
      if(name==='KinkyDungeonDrawState')return KinkyDungeonDrawState;
      if(identifier(name))return new Function('return '+name)();
    }catch{return undefined;}
  };
  const write=(name,value)=>{if(!identifier(name))return;try{new Function('value',name+'=value')(value);}catch{}};
  let saveError=null,inputError=null;
  let embeddedRelay=null,localStarting=false,menus=null;
  let externalCreateToken='';
  const saves=new root.KinksTogetherSaves.HostSaves(read,write,error=>{saveError=error.message;show('Party save failed: '+error.message);});saves.onSaved=()=>{saveError=null;};saves.install();
  const soloSend=read('KDSendInput');if(soloSend)write('KDSendInput',(...args)=>{if(saves.loaded&&!session){show('Open Menu, Multiplayer, then Host this world to resume.');return '';}return soloSend(...args);});
  let lastSnapshot = -1, rosterKey = '', sequence = 0, solo = null, generation = 0, initialized = false, paused = false, lastError = null;
  const address={value:'http://127.0.0.1:7788'}, name={value:'Player'};
  const room={value:''}, password={value:''}, individualMovement={checked:true};
  const turnRates=[500,750,1000,1500,2000,3000,5000,10000];
  const speedLabel=ms=>ms===1000?'1 turn per second':ms===500?'2 turns per second':'1 turn every '+ms/1000+'s';
  let selectedTurnMs,changingSpeed=false;
  async function setTurnSpeed(ms){
    const current=session;
    ensure(current?.host&&!paused&&!leaving,'Only the active host can change turn speed');
    ensure(turnRates.includes(ms)&&!changingSpeed,'Choose a valid turn speed');
    changingSpeed=true;
    try{
      const result=await request('/clock',{turnMs:ms},current);
      if(current===session){
        current.settings=adapter.settings={...result.settings};
        partyMenu.notify(speedLabel(ms));
      }
    }finally{changingSpeed=false;}
  }
  function element(tag,text,parent) {
    const node=document.createElement(tag);
    if (text) node.textContent=text;
    parent.append(node);
    return node;
  }
  function button(text,action,parent) {
    const node=element('button',text,parent);
    node.style.margin='4px 4px 0 0';
    node.onclick=()=>Promise.resolve().then(action).catch(error=>show(error.message));
    return node;
  }
  let partyStatus='';
  function show(text) { partyStatus=text; }
  async function request(path, data = {}, target = session) {
    ensure(target, 'No multiplayer session');
    const {keyPair,channel,readReply,decodePacket,parsePacket}=root.KinksTogetherCore;
    const options={method:'POST',redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(10000)};
    const payload=JSON.stringify({version:VERSION,room:target.room,...data});
    const create=path==='/create'?target.createToken:null;
    let wire;
    if(target.pin){
      const pair=await keyPair();
      wire=await channel(pair,target.pin,path);
      options.headers={'content-type':'application/octet-stream','x-kt-public':pair.pin};
      options.body=await wire.seal(JSON.stringify([Date.now(),target.token||null,create||null])+'\n'+payload,'request');
    }else{
      const origin=new URL(target.url);
      ensure(origin.protocol==='https:'||origin.hostname==='127.0.0.1','Use the complete host invitation or HTTPS');
      options.headers={'content-type':'application/json',...(target.token?{authorization:'Bearer '+target.token}:{}),...(create?{'x-kt-create-key':create}:{})};
      options.body=payload;
    }
    let result;
    try{
      const response=await fetch(target.url+path,options);
      if(response.status>=500||response.status===429){
        await response.body?.cancel();
        throw Object.assign(Error('Relay temporarily unavailable (HTTP '+response.status+')'),{transportFailure:true});
      }
      ensure(response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()===(wire?'application/octet-stream':'application/json'),'Unexpected relay format');
      const limit=path==='/poll'?32*1024*1024:path==='/asset/get'?512*1024:256*1024;
      const bytes=await readReply(response,limit);
      result=parsePacket(wire?await wire.open(bytes,'response:'+response.status):decodePacket(bytes),path,true);
    }catch(error){if(['TypeError','AbortError','TimeoutError'].includes(error.name))error.transportFailure=true;throw error;}
    if (!result.ok) { const error = new Error(result.error || 'Relay request failed'); error.code = result.code; throw error; } return result;
  }
  function endpoint(value){
    const url=new URL(value);
    if(root.location?.protocol==='https:'&&url.protocol==='http:'&&url.hostname!=='127.0.0.1')
      throw new Error('This web page needs an HTTPS relay. Ask the host for the HTTPS invitation.');
    ensure(['http:','https:'].includes(url.protocol)&&!url.username&&!url.password&&url.pathname==='/'&&!url.search,'Use a relay address');
    const pin=url.hash.slice(1);
    if(pin&&!root.crypto?.subtle)throw new Error('Open KD over HTTPS or on 127.0.0.1 to use encrypted invitations.');
    ensure(!pin||/^04[0-9a-f]{128}$/.test(pin),'Invalid host invitation');
    ensure(pin||url.protocol==='https:'||url.hostname==='127.0.0.1','Paste the complete invitation from the host');
    return {url:url.origin,pin};
  }
  function base(){return {...endpoint(address.value),name:name.value.trim()};}
  function stash(target) {
    // Persist before reserving a character. Storage errors abort admission.
    localStorage.setItem('KinksTogether:' + target.url + ':' + target.room, JSON.stringify({ token: target.token, name: target.name, id: target.id }));
  }
  function prepare() {
    ensure(!session, 'Leave the current party first');
    const a = new StockAdapter(); ensure(a.ready(), 'Start or load a dungeon and close game menus first');
    return a;
  }
  function directOrigin(input) {
    const match=/^(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?$/.exec(input.trim());
    ensure(match, 'Enter a host IPv4 address, such as 192.168.1.25');
    const octets=match[1].split('.').map(Number);
    ensure(octets.every(value=>value<=255), 'Enter a valid host IPv4 address');
    const port=match[2] ? Number(match[2]) : 7788;
    ensure(port>=1 && port<=65535, 'Enter a valid port from 1 to 65535');
    return new URL('http://'+octets.join('.')+':'+port).origin;
  }
  async function connect(host,{direct=false,hostIP,beforeJoin}={}) {
    ensure(!session && !connecting, 'Leave the current party before connecting again');
    connecting = true;
    try { return await connectCore(host,{direct,hostIP,beforeJoin}); } finally { connecting = false; }
  }
  const archiveName=name=>typeof name==='string'&&name.length<=200&&/^[^\\/:*?"<>|\x00-\x1f]+\.zip$/i.test(name);
  async function archiveHash(blob){
    return root.KinksTogetherProfile.hashBytes(new Uint8Array(await blob.arrayBuffer()));
  }
  async function localMods(){
    const mods=[];
    for(const entry of read('KDModLoadOrder')||[]){
      const file=entry.mod,name=file?.name||entry.name;
      if(!archiveName(name)||!file?.size||typeof file.arrayBuffer!=='function')continue;
      const hash=await archiveHash(file);
      mods.push({name,hash,size:file.size});
    }
    return {mods};
  }
  function differences(host,local){
    ensure(Array.isArray(host)&&host.length<=256&&host.every(m=>m&&archiveName(m.name)&&/^[a-f0-9]{64}$/.test(m.hash)&&Number.isSafeInteger(m.size)&&m.size>0),'Invalid host mod list');
    const missing=host.filter(m=>!local.some(x=>x.hash===m.hash));
    const extra=local.filter(m=>!host.some(x=>x.hash===m.hash));
    return {missing,extra,changed:host.length!==local.length||host.some((m,i)=>local[i]?.hash!==m.hash)};
  }
  function modDialog(title,message,choices){
    return new Promise(resolve=>{
      const d=document.createElement('dialog');
      d.style.cssText='background:#25242b;color:#fff;border:1px solid #aa9470;padding:22px;max-width:min(580px,85vw);max-height:85vh;font:17px monospace;white-space:pre-wrap;overflow:auto;overflow-wrap:anywhere';
      const h=document.createElement('strong');h.textContent=title;d.append(h);
      const p=document.createElement('p');p.textContent=message;d.append(p);
      const finish=value=>{d.close();d.remove();resolve(value);};
      d.oncancel=e=>{e.preventDefault();finish('leave');};
      for(const [value,label,disabled] of choices){
        const b=document.createElement('button');b.textContent=label;b.disabled=!!disabled;b.type='button';
        b.style.cssText='display:block;width:100%;padding:10px;margin-top:8px;font:inherit;color:inherit;background:#39383c;border:1px solid #aa9470;cursor:pointer';
        if(disabled)b.style.opacity='.45';
        b.onclick=()=>finish(value);d.append(b);
      }
      root.KinksTogetherMenu.isolateControls(d,read,write);
      document.body.append(d);d.showModal();d.querySelector('button:not(:disabled)')?.focus();
    });
  }
  async function checkMods(target,password,host){
    if(!host)return;
    const {mods}=await localMods(),{missing,extra,changed}=differences(host,mods);
    if(!changed)return;
    const labels=[];
    if(missing.length)labels.push('Missing or different on your side\n'+missing.map(m=>m.name).join('\n'));
    if(extra.length)labels.push('Only on your side or different\n'+extra.map(m=>m.name).join('\n'));
    if(!missing.length&&!extra.length)labels.push('The mod load order differs.');
    const action=await modDialog('Mod mismatch',[...labels,'Get missing mods from a trusted source before rejoining.'].join('\n\n'),
      [['leave','Leave immediately'],['accept','Accept missing assets and join']]);
    if(action!=='accept')throw Error('Left before joining');
  }
  async function connectCore(host,{direct,hostIP,beforeJoin}) {
    const mine = ++generation;
    const target = hostIP===undefined ? base() : endpoint(hostIP.includes("://")?hostIP:directOrigin(hostIP));
    target.direct = direct;
    let invitation;
    if(hostIP!==undefined) {
      invitation=await request('/direct',{gameVersion:read('TextGet')('KDVersionStr')},target);
      target.room=invitation.room;
    }
    const roomPassword=direct ? '' : password.value;
    let campaign;
    if(!host){
      if(!invitation)target.room=room.value.trim();
      campaign=await request('/campaign',{password:roomPassword},target);
      await checkMods(target,roomPassword,campaign.mods);
      ensure(generation===mine,'Connection cancelled');
      beforeJoin?.();
    }
    const a = prepare();
    const profile=await root.KinksTogetherProfile.identity(localStorage);
    const loaded=host?saves.loaded:null;
    const startingSnapshot=loaded?.snapshot||pendingSave;
    if (host) {
      target.createToken=embeddedRelay?.createToken||externalCreateToken;
      target.campaignId=loaded?.campaignId||pendingImport?.campaignId||root.KinksTogetherProfile.secret();
      target.profileId=await profile.token('profile:'+target.campaignId);target.token=await profile.token(target.campaignId);target.room='creating';stash(target);
      const savedSettings=loaded?.settings||startingSnapshot?.settings;
      target.settings={individualMovement:individualMovement.checked,...savedSettings,
        turnMs:selectedTurnMs??(turnRates.includes(savedSettings?.turnMs)?savedSettings.turnMs:1000)};
      const saved=loaded?.identities||pendingImport?.identities||[];
      const identities=new Map(saved.map(p=>[p.id,p]));
      for(const [key] of Object.entries(startingSnapshot?.characters||{})){
        const id=Number(key);
        if(id!==1&&!identities.has(id))identities.set(id,{id,name:startingSnapshot.party?.find(p=>p.id===id)?.name||'Reserved '+id});
      }
      target.identities=[...identities.values()];
      const {mods}=await localMods();
      await saves.begin(!!loaded);
      const result = await request('/create', { mods, token: target.token, name: target.name, password: roomPassword, gameVersion: a.version, campaignId:target.campaignId, profileId:target.profileId, identities:target.identities, settings:target.settings }, target);
      target.settings=result.settings||target.settings;
      target.room = result.room; target.id = 1; target.round = 0; room.value = result.room;
      target.host = true; stash(target);
    } else {
      if(invitation) {
        target.room=invitation.room;
        target.campaignId=invitation.campaignId;
        target.name='Player '+(await profile.token('name:'+target.campaignId)).slice(0,8);
      } else {
        target.campaignId=campaign.campaignId;
      }
      target.profileId=await profile.token('profile:'+target.campaignId);target.token=await profile.token(target.campaignId);stash(target);
      let result;
      for (let retry = 0; ; retry++) {
        try { result = await request('/join', { token: target.token, profileId:target.profileId, name: target.name, password: roomPassword, gameVersion: a.version }, target);target.settings=result.settings;break; }
        catch (error) {
          if (retry >= 40 || !error.message.includes('Round is resolving')) throw error;
          show('Waiting for the current party turn to finish'); await new Promise(resolve => setTimeout(resolve, 250));
        }
      }
      target.id = result.playerId; target.round = result.round; target.host = target.id === 1;
      ensure(!target.host, 'Host reconnection requires the original host tab to remain open'); stash(target);
      if(direct) {
        address.value=target.url;
        room.value=target.room;
        name.value=target.name;
      }
    }
    ensure(generation === mine, 'Connection cancelled');
    solo = a.snapshot();a.settings={individualMovement:true,...target.settings};individualMovement.checked=a.settings.individualMovement;
    adapter = a; session = target; lastSnapshot = -1; rosterKey = ''; sequence = 0; queued = false;
    initialized = target.host; paused = false; lastError = null;inputError=null;
    try {
      if (target.host) {
        if (startingSnapshot) {
          a.restoreSnapshot(startingSnapshot);
          a.settings={...a.settings,...target.settings};
          if(startingSnapshot===pendingSave){pendingSave=null;pendingImport=null;}
        }
        a.characters.set(1, a.character());
      }
      a.install((type, data) => void submit(type, data).catch(error => { inputError=error.message;if (!paused) show(error.message); }), target.host,()=>!initialized||paused||queued||leaving);
      teammate.install(a);
      a.appearanceClient=new root.KinksTogetherAppearance.AppearanceClient(a,read,(path,data)=>request(path,data,target));
      a.appearanceClient.restore(loaded?.assets);a.appearances=clone(loaded?.appearances||{});
      a.requestSave=()=>void saves.flush().catch(error=>{saveError=error.message;show('Party save failed: '+error.message);});
      if(target.host && loaded){for(const [hash,png] of Object.entries(loaded.assets||{}))await request('/asset',{hash,png},target);await request('/appearance/restore',{appearances:loaded.appearances||{}},target);}
      pollTimer = setInterval(() => void poll(), 125);
      await poll();
      partyMenu.reset();
      teammate.message('Click a teammate to interact. Right-click yourself for requests.');
    } catch (error) { await leave(); throw error; }
  }
  async function submit(type, data) {
    ensure(session && adapter && initialized, 'Waiting for the host game state'); ensure(!leaving,'Leaving the party');ensure(!paused, 'Session is paused'); ensure(!queued, 'Action queued; waiting for the party');
    const input = prepareInput(type,data);
    queued = true;inputError=null;
    const current=session,submission={current,round:current.round,sequence:++sequence,input,retry:false};pendingInput=submission;
    const sending=request('/input',{round:submission.round,sequence:submission.sequence,input},current);submission.sending=sending;
    try {
      await sending;if(session===current&&pendingInput===submission)show('Action queued for the next turn');
    } catch (error) {
      if(session!==current||pendingInput!==submission)return;
      if(error.transportFailure){submission.retry=true;show('Checking whether the relay received your action');return;}
      pendingInput=null;queued=false;throw error;
    }
  }
  async function reconcileInput(result,current){
    const submission=pendingInput;if(!submission||submission.current!==current)return;
    if((result.sequence||0)>=submission.sequence){pendingInput=null;return;}
    // A poll may cross an in-flight input. The relay can hold it for the
    // following tick, so wait for a sequence acknowledgement across that edge.
    if(result.round>submission.round+(result.settings?.turnMs?1:0)){
      pendingInput=null;inputError='Your action did not reach the relay before the turn ended; choose it again';return;
    }
    if(!submission.retry||result.resolving)return;
    submission.retry=false;
    try{await request('/input',{round:submission.round,sequence:submission.sequence,input:submission.input},current);}
    catch(error){
      if(session!==current||pendingInput!==submission)return;
      if(error.transportFailure||/Replayed input|Stale round|previous round is still resolving/.test(error.message)){submission.retry=true;return;}
      pendingInput=null;inputError=error.message;
    }
  }
  async function publish(snapshot,data,current) {
    const {maps,locations,...manifest}=snapshot;
    if(maps){
      await request('/map/reset',{},current);
      manifest.mapRefs={};
      const base=root.KinksTogetherCore.unpack(snapshot.world);delete base.KDWorldMap;
      const needed=new Set(snapshot.party.filter(p=>p.connected).map(p=>p.mapId));
      for(const key of needed){
        const world=root.KinksTogetherCore.pack({...base,...root.KinksTogetherCore.unpack(maps[key]),KDWorldMap:{}});
        const hash=await root.KinksTogetherProfile.digest(JSON.stringify(world));
        await request('/map',{hash,world},current);manifest.mapRefs[key]=hash;
      }
      manifest.world=root.KinksTogetherCore.pack({});
    }
    return request('/snapshot',{...data,snapshot:manifest},current);
  }
  function commitSave(snapshot,current) {
    if(!current.host)return;
    const appearances=clone(adapter.appearances);
    for(const [id,a] of Object.entries(appearances))if(!adapter.appearanceClient.sources?.has(a.sprite)||!adapter.appearanceClient.sources?.has(a.portrait)){
      if(saves.committed?.appearances?.[id])appearances[id]=saves.committed.appearances[id];else delete appearances[id];
    }
    const sources={...saves.committed?.assets,...adapter.appearanceClient.save(appearances)},used=new Set(Object.values(appearances).flatMap(a=>[a.sprite,a.portrait]));
    const assets=Object.fromEntries(Object.entries(sources).filter(([hash])=>used.has(hash)));
    saves.commit({version:2,campaignId:current.campaignId,settings:adapter.settings,identities:current.identities||[],snapshot,assets,appearances});
  }
  async function saveParty(){
    ensure(session?.host,'Only the host saves the party');
    await pollFlight;
    ensure(!pendingPublication||paused,'The last turn is still syncing. Wait and retry saving after it is confirmed');
    // Keep the latest outfits on explicit save/leave without letting animated
    // portraits generate a native save every second. Never save an unpublished
    // turn or an in-flight roster update.
    if(saves.committed&&adapter?.appearanceClient&&!busy&&!pendingPublication)commitSave(adapter.snapshot(),session);
    await saves.flush();
  }
  async function poll() {
    if(!session||busy||leaving)return;
    const task=pollCore();pollFlight=task;
    try{await task;}finally{if(pollFlight===task)pollFlight=null;}
  }
  async function pollCore(){
    busy = true; const current = session;
    try {
      let result;
      try { result = await request('/poll', { snapshotRevision: lastSnapshot }, current); }
      catch(error){
        // This request only reads relay state. No local turn has started, so a
        // lost connection or temporary service failure can safely be retried.
        if(error.transportFailure){show('Connection interrupted; retrying relay');return;}
        throw error;
      }
      if (session !== current) return;
      await reconcileInput(result,current);if(session!==current)return;
      if(result.identities)current.identities=result.identities;
      if(result.settings&&!changingSpeed)current.settings=adapter.settings={...result.settings};
      adapter.appearances=clone(result.appearances||adapter.appearances||{});
      for(const [id,cosmetic] of Object.entries(result.cosmetics||{}))if(adapter.cosmetics[id]!==cosmetic){adapter.cosmetics[id]=cosmetic;}
      sequence = Math.max(sequence, result.sequence || 0);
      current.round = result.round;
      // Only this host can commit a round. An advanced relay round confirms
      // an earlier publication whose response was lost, without simulating again.
      if(current.host&&pendingPublication&&result.round===pendingPublication.data.round){
        commitSave(pendingPublication.snapshot,current);rosterKey=pendingPublication.data.rosterRevision;pendingPublication=null;
      }
      queued = !!pendingInput || result.ready.includes(current.id) || (result.resolving&&!result.settings?.turnMs);
      if (current.host) {
        const key = result.rosterRevision;
        if (result.batch) {
          if(!pendingPublication)pendingPublication={snapshot:adapter.resolve(result.batch),data:{purpose:'round',rosterRevision:result.batch.rosterRevision,round:result.batch.round+1}};
          ensure(pendingPublication.data.round===result.batch.round+1,'Unexpected pending publication round');
          const {snapshot,data}=pendingPublication;
          await publish(snapshot,data,current);commitSave(snapshot,current);pendingPublication=null;
          current.round = result.batch.round + 1; rosterKey = result.batch.rosterRevision;
          queued = !!pendingInput || result.ready.includes(current.id);
        } else if (key !== rosterKey) {
          adapter.setRoster(result.players);
          try {
            const snapshot=adapter.snapshot();
            const published=await publish(snapshot,{purpose:'roster',rosterRevision:key,round:current.round},current);commitSave(snapshot,current);
            rosterKey = key; queued = queued || published.resolving;
          } catch (error) {
            if(error.transportFailure){show('Connection interrupted; retrying party synchronization');return;}
            if (error.code !== 'ROSTER_CONFLICT') throw error;
            show('Party changed; synchronizing players'); return;
          }
        }
      } else if (result.view) {
        adapter.apply(result.view, current.id); lastSnapshot = result.snapshotRevision; initialized = true;
      }
      await adapter.appearanceClient.sync(adapter.appearances);
      void adapter.appearanceClient.update();
      teammate.sync();
      show(`${current.direct?'Direct game':'Room '+current.room} · round ${current.round}${queued ? ' · action queued' : ' · connected'}${current.host?' · save slot '+saves.slot:''}${saveError?' · SAVE FAILED: '+saveError:''}${adapter.appearanceClient.error?' · Outfit: '+adapter.appearanceClient.error:''}${inputError?' · Input: '+inputError:''}`);
    } catch (error) {
      if (session !== current) return;
      if(error.transportFailure&&pendingPublication){show('Turn resolved; retrying publication without replaying it');return;}
      // Simulation errors and semantic rejection still freeze the party. Only
      // transport failures of a retained complete snapshot can be recovered.
      clearInterval(pollTimer); pollTimer = null; paused = true; lastError = error.message + (error.stack?'\n'+error.stack:'');
      teammate.message('Session paused. Open Multiplayer settings.',false);
      show('Session paused: ' + error.message + '. Export the party save, then leave.');
    } finally { busy = false; }
  }
  async function leave(){
    if(leaveFlight)return leaveFlight;
    leaving=true;const task=leaveCore();leaveFlight=task;
    try{await task;}finally{leaving=false;if(leaveFlight===task)leaveFlight=null;}
  }
  async function leaveCore() {
    await pendingInput?.sending?.catch(()=>{});
    await pollFlight;
    ensure(!pendingPublication||paused,'The last turn is still syncing. Wait and retry leaving after it is saved');
    if(session?.host){try{await saveParty();}catch(error){saveError=error.message;throw new Error('Party save failed; retry Save party before leaving: '+error.message);}}
    generation++; clearInterval(pollTimer); pollTimer = null;
    const old = session; session = null;pendingPublication=null;pendingInput=null;
    partyMenu.reset();
    teammate.reset();
    if (old) try { await request('/leave', {}, old); } catch { /* Local cleanup still runs. */ }
    if (adapter) {
      adapter.appearanceClient?.dispose();
      if (solo) {adapter.apply({world:solo.world,character:solo.characters['1'],party:[],presentation:solo.presentations?.['1']},1,true);if(solo.maps)adapter.worlds.restore(solo);}
      adapter.dispose();
      adapter.players.set([adapter.personal.KinkyDungeonPlayerEntity.get()]);
    }
    if(old?.host)saves.end();
    if(embeddedRelay){await root.kinksTogetherDesktop.stop();embeddedRelay=null;}
    adapter = null; solo = null; queued = false; show('Disconnected. Solo state restored.');menus?.onLeave();
  }
  function download() {
    ensure(session?.host && adapter, 'Only the host can export a party save');
    const payload = { format: 'kinks-together', version: 3, gameVersion: adapter.version,
      campaignId:session.campaignId, identities:(session.identities||[]).filter(p=>p.id!==1).map(({id,name,hash})=>({id,name,hash})),snapshot: adapter.snapshot() };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload)], { type: 'application/json' }));
    const link = element('a', '', document.body); link.href = url; link.download = 'kinks-together-save.json'; link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const upload = element('input', '', document.body); upload.type = 'file'; upload.accept = '.json'; upload.hidden = true;
  upload.onchange = async () => {
    try {
      ensure(!session, 'Leave the session before importing');
      const file = upload.files[0]; ensure(file && file.size <= 128 * 1024 * 1024, 'Invalid party save');
      const save = JSON.parse(await file.text());
      ensure(save.format === 'kinks-together' && [1,2,3].includes(save.version) && save.gameVersion === new StockAdapter().version && save.snapshot?.characters?.['1'], 'Incompatible party save');
      if(save.version===3)ensure(/^[0-9a-f]{64}$/.test(save.campaignId)&&Array.isArray(save.identities),'Missing character verifiers');
      pendingImport=save.version===3?save:null;
      pendingSave=save.snapshot;
      partyMenu.importMessage=save.version===3?'Party imported. Rejoin with the original profiles.':'Older save. Unverified guest seats stay locked.';
    } catch(error) {
      partyMenu.importMessage=error.message;
    } finally {
      upload.value='';
    }
  };
  async function hostLocal(options={port:7788,localOnly:false}){
    ensure(root.kinksTogetherDesktop,'Install the desktop relay integration to host automatically');
    ensure(!localStarting&&!connecting&&!session,'A party is already active or starting');prepare();
    const direct=options.directJoin===true;
    ensure(direct||options.localOnly||password.value.length>=12,'Choose a room password with at least 12 characters');
    localStarting=true;
    try{
      embeddedRelay=await root.kinksTogetherDesktop.start(options);address.value=embeddedRelay.url;
      await connect(true,{direct});
      partyMenu.open('Session');
    }catch(error){if(embeddedRelay){await root.kinksTogetherDesktop.stop().catch(()=>{});embeddedRelay=null;}throw error;}
    finally{localStarting=false;}
  }
  function hostDialog(){
    ensure(!session&&!connecting&&!localStarting,'Leave the current party first');prepare();
    if(document.getElementById('kt-host-dialog'))return;
    const overlay=element('div','',document.body);overlay.id='kt-host-dialog';
    Object.assign(overlay.style,{position:'fixed',inset:'0',zIndex:'2147483647',background:'#000a',display:'grid',placeItems:'center',color:'#eee',font:'16px sans-serif'});
    const box=element('div','',overlay);Object.assign(box.style,{background:'#3e485d',padding:'24px',border:'1px solid #e9b84b',borderRadius:'6px',width:'520px',maxWidth:'90vw',maxHeight:'90vh',overflow:'auto',font:'20px monospace'});
    element('strong','Host game',box);
    const rateRow=element('label','Turn speed  ',box);
    rateRow.style.cssText='display:block;margin-top:14px';
    const rate=element('select','',rateRow);rate.id='kt-host-speed';rate.style.font='inherit';
    const savedRate=saves.loaded?.settings?.turnMs??pendingSave?.settings?.turnMs;
    for(const ms of turnRates)element('option',speedLabel(ms),rate).value=String(ms);
    rate.value=String(turnRates.includes(savedRate)?savedRate:1000);
    element('p','Time keeps moving even if everyone waits or opens a menu.',box);
    const automatic=!!root.kinksTogetherDesktop;
    const connectionError=element('p','',box);
    connectionError.style.color='#ffc5ad';
    connectionError.setAttribute('role','status');
    if(automatic) {
      element('p','On the same LAN or VPN? Choose Host by invite, approve the network prompt, then Copy invite. Anyone who can reach this port can join. For a password use Advanced hosting.',box);
      const direct=button('Host by invite',async()=>{
        direct.disabled=true;
        connectionError.textContent='';
        try {
          selectedTurnMs=Number(rate.value);
          await hostLocal({port:7788,localOnly:false,directJoin:true});
          overlay.remove();
        } catch(e) {
          connectionError.textContent=e.message;
        } finally {
          direct.disabled=false;
        }
      },box);
      direct.id='kt-host-direct';
    }
    const settings=automatic?element('details','',box):box;
    if(automatic)element('summary','Advanced hosting (password or dedicated server)',settings);
    const mode=element('select','',settings);mode.id='kt-host-mode';mode.style.display='block';mode.style.margin='12px 0';
    for(const [value,label,disabled] of [['local','Host on this computer',!automatic],['external','Use a dedicated server',false]]){const option=element('option',label,mode);option.value=value;option.disabled=disabled;}
    mode.value=automatic?'local':'external';
    if(!automatic)element('p','Host through a dedicated relay. Ask the server operator for the relay invitation and private hosting key. Keep this game open during play.',settings);
    function input(label,id,value,type='text'){const row=element('label',label,settings);row.style.display='block';row.style.margin='10px 0';const node=element('input','',row);node.id=id;node.type=type;node.value=value;Object.assign(node.style,{display:'block',width:'100%',boxSizing:'border-box',font:'inherit',padding:'6px',background:'#242a36',color:'#eee',border:'1px solid #e9b84b'});return node;}
    const hostName=input('Your name','kt-host-name',name.value);
    const secret=input('Room password (12+ characters)','kt-host-password',password.value||root.KinksTogetherProfile.secret().slice(0,20));
    const relayAddress=input('Relay invitation including # and key','kt-host-url',address.value);
    const createKey=input('Server hosting key (from the dedicated server)','kt-host-create-key',externalCreateToken,'password');
    const port=input('Port (0 selects an available port)','kt-host-port','7788','number');port.min='0';port.max='65535';
    const localRow=element('label','',settings),localOnly=element('input','',localRow);localOnly.type='checkbox';element('span',' This computer only',localRow);
    const movementRow=element('label','',settings),movement=element('input','',movementRow);movement.type='checkbox';movement.checked=individualMovement.checked;element('span',' Allow individual movement between floors',movementRow);movementRow.style.display='block';
    const advanced=element('details','',settings);element('summary','Relay settings',advanced);advanced.append(port.parentElement,localRow);
    const note=element('p','The relay runs while the host game stays open.',settings);
    const relayHelp=element('p','Run node server.cjs <LAN IP> 7788 from the extracted relay folder. Paste both values printed by the relay above. Keep the hosting key private. Leave this game open to run the world.',settings);
    const error=element('p','',settings);error.style.color='#ffc5ad';error.id='kt-host-error';
    const start=button('Host game',async()=>{
      start.disabled=true;error.textContent='';
      try{selectedTurnMs=Number(rate.value);name.value=hostName.value;password.value=secret.value;individualMovement.checked=movement.checked;
        if(mode.value==='local')await hostLocal({port:Number(port.value),localOnly:localOnly.checked});else{address.value=relayAddress.value.trim();externalCreateToken=createKey.value.trim();await connect(true);partyMenu.open('Session');}
        overlay.remove();
      }catch(e){error.textContent=e.message;}finally{start.disabled=false;}
    },settings);start.id='kt-host-start';
    button('Cancel',()=>{if(!start.disabled&&!localStarting&&!connecting)overlay.remove();},box);
    mode.onchange=()=>{const local=mode.value==='local';advanced.hidden=!local;relayAddress.parentElement.style.display=local?'none':'block';createKey.parentElement.style.display=local?'none':'block';note.hidden=!local;relayHelp.hidden=local;};mode.onchange();
    if(automatic){
      const dedicated=button('Use a dedicated server',()=>{
        settings.open=true;mode.value='external';mode.onchange();relayAddress.focus();
      },box);
      box.insertBefore(dedicated,settings);
    }
    root.KinksTogetherMenu?.isolateControls(overlay,read,write);
    for(const b of box.querySelectorAll('button'))Object.assign(b.style,{font:'inherit',padding:'8px 16px',background:'#242a36',color:'#eee',border:'1px solid #e9b84b'});(automatic?box.querySelector('#kt-host-direct'):hostName).focus();
  }
  const interact = data => submit('ktInteract',data);
  const helpMethods=[
    ['Remove','Untie or unbuckle'],['Struggle','Assist a struggle'],
    ['Pick','Pick lock'],['Unlock','Use key'],['Cut','Cut restraint']
  ];

  // Use the same tile, camera and context controls as the dungeon. All actions
  // still go through the existing round and host-side interaction checks.
  class TeammateActions {
    reset(){
      if(this.state && read('KDContextStage')==='KTPlayer') this.dismiss();
      this.state=null;
      this.view=null;
      this.roster=null;
      this.lastEvent=null;
      this.catalog=null;
      this.inventory=null;
    }
    message(text,ok=true){
      read('KinkyDungeonSendTextMessage')?.(10,text,ok?'#e4d3ff':'#ffc5ad',4);
    }
    sync(){
      // Both hosts and guests publish a new roster with each committed snapshot.
      if(!initialized || !session || this.roster===adapter.publicRoster) return;
      const view=adapter.interactions.view(session.id);
      this.roster=adapter.publicRoster;
      const prior=this.view;
      this.view=view;
      this.inventory=null;
      adapter.requestPeers=new Set(view.incoming.map(r=>r.from));
      if(this.lastEvent!==null){
        for(const event of view.events) if(event.id>this.lastEvent) this.message(event.text,event.ok);
      }
      this.lastEvent=view.events.at(-1)?.id ?? this.lastEvent ?? 0;
      for(const r of view.incoming) if(!prior?.incoming.some(old=>old.id===r.id)){
        this.message(r.fromName+' · '+this.description(r)+' — click them or right-click yourself to answer.');
      }
    }
    install(a){
      this.reset();
      const menus=read('KDDrawGameContextMenu'),actions=read('KDGetContextActions');
      if(!menus?.Game || !actions?.Game || !read('KDDrawContextMenu')) return;
      const wrap=(obj,fn)=>{
        const original=obj.Game;
        const replacement=(...args)=>a.applied ? fn(original,...args) : original(...args);
        obj.Game=replacement;
        a.hooks.push(()=>{if(obj.Game===replacement)obj.Game=original;});
      };
      // The normal HUD, spell targeting and inspect/interaction modes take priority.
      a.hook('KinkyDungeonClickGame',original=>(...args)=>{
        if(this.playing() && !read('KDContextMenu') && !read('KinkyDungeonTargetingSpell')
          && !read('KinkyDungeonInspect') && !read('KDInteracting') && !read('KDFocusControls')
          && !read('KinkyDungeonShowInventory') && !read('KDModalArea') && !read('KinkyDungeonTargetTile')
          && !read('KDIsAutoAction')?.() && read('KDMouseInPlayableArea')?.()){
          const x=read('MouseX'),y=read('MouseY');
          const peers=this.at(x,y);
          if(peers.length){
            write('KinkyDungeonLastMoveTimerStart',0);
            write('KDContextX',x);write('KDContextY',y);
            this.select(peers);
            return true;
          }
        }
        return original(...args);
      });
      // Extend the original right-click list so ground pickup and other tile
      // actions remain available, even with a player standing on the item.
      wrap(actions,(original,draw,...args)=>{
        const result=original(draw,...args);
        if(!draw || !this.playing()) return result;
        const peers=this.at(read('KDContextX'),read('KDContextY'));
        const add=(key,label,fn)=>{
          if(result.options[0]==='None')result.options.shift();
          result.options.unshift(key);
          result.optionText[key]=label;
          result.optionActions[key]=fn;
        };
        if(peers.length) add('KTInteract',peers.length===1?'Interact · '+peers[0].name:'Choose teammate…',()=>this.select(peers));
        const self=this.self();
        if(self && self.x===read('KinkyDungeonTargetX') && self.y===read('KinkyDungeonTargetY')){
          const v=this.view;
          if(v.incoming.length+v.outgoing.length) add('KTRequests','Requests ('+(v.incoming.length+v.outgoing.length)+')',()=>this.open(null,'requests'));
          if(v.escape || v.carrying || v.carriedBy || v.holding.length) add('KTHeld','Carry and leash actions',()=>this.open(null));
        }
        return result;
      });
      wrap(menus,(original,draw,mx,my)=>{
        if(!draw || !this.state || read('KDContextStage')!=='KTPlayer') return original(draw,mx,my);
        if(!this.playing()){this.dismiss();return [];}
        return this.render(mx,my);
      });
      const cancels=read('KDCustomCancels');
      const escape=event=>{
        if(event.key!=='Escape' || !read('KDContextMenu') || read('KDContextStage')!=='KTPlayer')return;
        event.preventDefault();
        event.stopPropagation();
        this.dismiss();
      };
      root.addEventListener('keydown',escape,true);
      a.hooks.push(()=>root.removeEventListener('keydown',escape,true));
      if(Array.isArray(cancels)){
        const cancel={condition:()=>a.applied && read('KDContextMenu') && read('KDContextStage')==='KTPlayer',
          cancel:()=>{this.dismiss();read('KinkyDungeonGameKey').keyPressed[9]=false;return true;}};
        cancels.unshift(cancel);
        a.hooks.push(()=>{const i=cancels.indexOf(cancel);if(i>=0)cancels.splice(i,1);});
      }
    }
    playing(){
      return session && initialized && this.view && read('KinkyDungeonState')==='Game'
        && read('KinkyDungeonDrawState')==='Game' && !read('KDGameData')?.CurrentDialog;
    }
    self(){ return adapter.publicRoster.find(p=>p.id===session.id && p.connected); }
    visible(p,self){
      return p.connected && p.id!==session.id && p.mapId===self?.mapId && read('KinkyDungeonVisionGet')(p.x,p.y)>0;
    }
    at(x,y){
      const size=read('KinkyDungeonGridSizeDisplay'),self=this.self();
      const tx=(x-read('canvasOffsetX'))/size+read('KinkyDungeonCamXVis');
      const ty=(y-read('canvasOffsetY'))/size+read('KinkyDungeonCamYVis');
      return adapter.publicRoster.filter(p=>p.x===Math.floor(tx) && p.y===Math.floor(ty) && this.visible(p,self));
    }
    select(peers){
      if(peers.length===1)return this.open(peers[0].id);
      this.open(null,'choose');
      this.state.ids=peers.map(p=>p.id);
    }
    open(id,page='root'){
      this.state={id,page,offset:0,term:'',quantity:1};
      write('KDContextStage','KTPlayer');
      write('KDContextMenu',true);
    }
    dismiss(){
      this.state=null;
      write('KDContextMenu',false);
      write('KDContextStage','');
    }
    description(r){
      const incoming=r.to===session.id;
      return ({carry:incoming?'Carry you':'Carry them',leash:incoming?'Leash you':'Leash them',
        restrain:'Apply '+r.label+(r.cursed?' (cursed)':''),
        item:(incoming?'Give ':'Ask for ')+r.quantity+' × '+r.label,useItem:'Use '+r.label})[r.kind] || r.kind;
    }
    label(item){
      return item.label && !item.label.startsWith('[NotFound]') ? item.label : item.name.replace(/([a-z])([A-Z])/g,'$1 $2');
    }
    render(mx,my){
      const s=this.state,v=this.view,self=this.self(),current=session;
      const peer=adapter.publicRoster.find(p=>p.id===s.id && this.visible(p,self));
      if(!self || (s.id && !peer)){this.dismiss();return [];}
      const near=peer && Math.max(Math.abs(self.x-peer.x),Math.abs(self.y-peer.y))<=1;
      const can=near && self.canInteract;
      const locked=queued || paused || leaving;
      const requests=[...v.incoming,...v.outgoing].filter(r=>!s.id || r.from===s.id || r.to===s.id);
      const rows=[];
      const row=(text,fn,color)=>rows.push({text,fn,color});
      const hint=text=>row(text,null,'#ffcf72');
      const go=(page,props={})=>()=>{this.state={...s,page,offset:0,term:'',...props};};
      const back=(page='root')=>row('‹ Back',go(page));
      const act=(label,data,enabled=true)=>row(label,!locked && enabled ? ()=>{
        this.dismiss();
        interact(data).catch(e=>{if(session===current)this.message(e.message,false);});
      }:null);
      const target={targetId:s.id};
      const list=(entries,describe,choose,empty='No matching items')=>{
        const count=read('CommonIsMobile')?5:7;
        if(!entries.length)hint(empty);
        if(s.offset>=entries.length)s.offset=0;
        for(const item of entries.slice(s.offset,s.offset+count))row(describe(item),()=>choose(item));
        if(s.offset>0)row('‹ Previous',()=>{s.offset-=count;});
        if(s.offset+count<entries.length)row('Next ›  '+(1+s.offset/count)+' / '+Math.ceil(entries.length/count),()=>{s.offset+=count;});
      };
      let search=false;
      if(s.page==='choose'){
        hint('Choose teammate');
        for(const p of adapter.publicRoster)if(s.ids.includes(p.id) && this.visible(p,self))
          row(p.name+(p.carriedBy?' (carried)':''),()=>this.open(p.id));
        row('Close',()=>this.dismiss());
      }else if(s.page==='root'){
        hint(peer?peer.name:self.name);
        if(locked)hint(paused?'Session paused':'Action queued');
        if(requests.length)row('Requests ('+requests.length+')',go('requests'),'#ffcf72');
        if(v.carrying && (!peer || v.carrying===s.id)){
          act('Put passenger down',{op:'dropCarry'});
          if(v.captors.length)row('Hand to captor…',go('captors'));
        }
        if(v.carriedBy && (!peer || v.carriedBy===s.id))act('Struggle to get down',{op:'dropCarry'});
        if(v.escape && (!peer || v.escape.holder===s.id))act('Struggle free · '+v.escape.progress+'%',{op:'resist'});
        if(v.holding.some(p=>p.id!==v.carrying && (!peer || p.id===s.id)))act('Release held leashes',{op:'release'});
        if(peer && v.holding.some(p=>p.id===s.id))act('Hold firm',{op:'holdFirm',...target});
        if(peer && !near)hint('Move closer to interact');
        if(near && !v.carrying && !v.carriedBy){
          if(can)row('Give or use item…',go('items'));
          row('Ask for item…',go('ask'));
          if(can && peer.restraints.length)row(peer.allowHelp?'Help remove…':'Removal help off',peer.allowHelp?go('help'):null);
          if(can){
            act(v.guarding===s.id?'Guarding teammate':'Guard teammate',{op:'guard',...target},v.guarding!==s.id);
            if(!peer.carrying && !peer.carriedBy && !peer.leash && !self.leash)
              act(peer.carryAutoReason?'Carry teammate':'Ask to carry',{op:'carry',...target});
            if(peer.collared && !peer.leash)act('Ask to leash',{op:'leash',...target});
            if(peer.leash?.entity>0)act('Take leash from captor',{op:'takeLeash',...target});
          }else hint('Hands unavailable');
        }
        row('Close',()=>this.dismiss());
      }else if(s.page==='requests'){
        list(requests,r=>(r.to===session.id?r.fromName:'To '+r.toName)+' · '+this.description(r),r=>go('answer',{request:r.id})(),'No pending requests');
        if(peer)back();else row('Close',()=>this.dismiss());
      }else if(s.page==='answer'){
        const r=requests.find(r=>r.id===s.request);
        if(!r)hint('Request expired');
        else if(r.to===session.id){
          hint('From '+r.fromName);
          hint(this.description(r));
          if(r.kind==='carry'){hint('Can hand you to a captor');hint('May require a struggle to leave');}
          if(r.kind==='leash')hint('Limits movement to two tiles');
          if(r.harmful)hint('Harmful or mixed effects');
          if(r.area)hint('Area effect');
          act(r.kind==='item'?'Give requested item':'Accept',{op:'respond',requestId:r.id,accept:true});
          act('Decline',{op:'respond',requestId:r.id,accept:false});
        }else{
          hint('To '+r.toName);hint(this.description(r));
          act('Cancel request',{op:'cancel',requestId:r.id});
        }
        back('requests');
      }else if(s.page==='captors'){
        list(v.captors,c=>c.name,c=>go('handover',{captor:c.id})(),'No nearby captor');
        back();
      }else if(s.page==='handover'){
        const c=v.captors.find(c=>c.id===s.captor);
        if(c)act('Hand over to '+c.name,{op:'handOver',captorId:c.id});
        back('captors');
      }else if(!near){
        hint('Move closer to interact');back();
      }else if(s.page==='help' || s.page==='useOn'){
        const help=s.page==='help';
        hint(help?'Help '+peer.name:'Use on…');
        list(peer.restraints,item=>item.label+(item.lock?' · locked':'')+(item.cursed?' · cursed':''),
          item=>go(help?'methods':'confirmUse',{wornId:item.id})(),'No worn restraints');
        back(help?'root':'item');
      }else if(s.page==='methods'){
        const item=peer.restraints.find(i=>i.id===s.wornId);
        if(!item)hint('No longer worn');
        else{
          hint(item.label);
          for(const [method,name] of helpMethods)act(name,{op:'help',...target,restraintId:item.id,group:item.group,method},can && peer.allowHelp);
        }
        back('help');
      }else if(s.page==='ask' || s.page==='items'){
        const asking=s.page==='ask';
        const held=this.inventory ||= adapter.interactions.inventoryView(session.id);
        if(asking && !this.catalog){
          const all=new Map();
          for(const item of [...adapter.interactions.catalog(),...held])all.set(item.type+':'+item.name,item);
          this.catalog=Array.from(all.values()).sort((a,b)=>this.label(a).localeCompare(this.label(b)));
        }
        const items=asking?this.catalog:held;
        hint((asking?'Request from ':'Give to ')+peer.name);
        search=asking || items.length>7;
        if(search)hint(' ');
        if(s.source!==items || s.filter!==s.term){
          s.source=items;s.filter=s.term;
          s.matches=s.term?items.filter(i=>(this.label(i)+' '+i.name).toLowerCase().includes(s.term)):items;
        }
        list(s.matches,i=>this.label(i)+(asking?'':' × '+i.quantity),
          i=>go('item',{item:i,asking,quantity:1,origin:{term:s.term,offset:s.offset}})());
        back();
      }else{
        const item=s.asking?s.item:(this.inventory ||= adapter.interactions.inventoryView(session.id))
          .find(i=>i.name===s.item.name && i.type===s.item.type);
        if(!item)hint('Item no longer available');
        else{
          const data={...target,itemType:item.type,item:item.name};
          hint(this.label(item));
          if(s.page==='confirmUse'){
            const worn=peer.restraints.find(i=>i.id===s.wornId);
            if(worn)act('Use on '+worn.label,{op:'useItem',...data,quantity:1,restraintId:worn.id,group:worn.group},can);
            else hint('No longer worn');
          }else{
            const max=item.type==='weapon'?1:s.asking?100:Math.min(100,item.quantity);
            s.quantity=Math.min(max,s.quantity);
            if(max>1){
              row('− 1',s.quantity>1?()=>s.quantity--:null);
              row('+ 1',s.quantity<max?()=>s.quantity++:null);
              if(max>10)row('+ 10',s.quantity<max?()=>{s.quantity=Math.min(max,s.quantity+10);}:null);
            }
            act((s.asking?'Ask for '+s.quantity+' from ':'Give '+s.quantity+' to ')+peer.name,
              {op:s.asking?'requestItem':'give',...data,quantity:s.quantity},s.asking || can);
            if(!s.asking){
              if(item.type==='looserestraint' && !item.rawRestraint)act('Offer restraint',{op:'restrain',...data},can);
              if(item.use?.usable){
                if(item.use.harmful)hint('Harmful or mixed effects');
                if(item.use.area)hint('Area effect');
                if(item.use.requiresRestraint)row('Use on restraint…',go('useOn'));
                else act('Use on '+peer.name,{op:'useItem',...data,quantity:1},can);
              }else if(item.use?.reason)hint(item.use.reason);
            }
          }
        }
        if(s.page==='confirmUse')back('useOn');
        else row('‹ Back',go(s.asking?'ask':'items',s.origin));
      }
      const options=[],actions={},grey={},labels={},colors={};
      for(const [i,r] of rows.entries()){
        const key='KTPlayer'+i;
        options.push(key);labels[key]=r.text;grey[key]=!r.fn;
        if(r.color)colors[key]=r.color;
        actions[key]=()=>{
          if(current===session && this.state===s && read('KDContextMenu') && read('KDContextStage')==='KTPlayer')r.fn?.();
        };
      }
      read('KDDrawContextMenu')(true,mx,my,options,{},actions,grey,labels,colors,[]);
      if(search){
        const mobile=read('CommonIsMobile'),pad=mobile?10:5,h=mobile?64:40;
        const {Element:input,Created}=read('KDTextField')('KTItemFilter',read('KDContextXX')+pad+3,
          read('KDContextYY')+2*pad+h+2,read('KDContextW')-2*pad-6,h-4,'text',s.term,'60',mobile?24:18);
        if(Created){
          input.placeholder='Filter items';
          root.KinksTogetherMenu.isolateControls(input,read,write);
        }
        const term=input.value.trim().toLowerCase();
        if(term!==s.term){s.offset=0;s.term=term;}
      }
      return options;
    }
  }
  const teammate=new TeammateActions();

  class PartyMenu {
    constructor(){ this.reset(); }
    reset(){ this.close();this.selected={};this.notice='';this.importMessage=''; }
    label(){return 'Multiplayer';}
    open(page){
      this.page=page;
      if(read('KinkyDungeonDrawState')!=='Restart') read('KDGoToScreen')('Restart');
    }
    close(){
      this.page=null;
    }
    notify(text){
      this.notice=text;
      this.noticeUntil=Date.now()+4000;
    }
    text(value,x,y,w,size=25,color='#f0eee9'){
      this.drawText(String(value),x,y,w,color,'#222',size,'center');
    }
    button(id,label,x,y,w,call,enabled=true,active=false){
      const current=session;
      const page=this.page;
      const handle=()=>{
        if(current!==session || page!==this.page || !enabled) return true;
        try {
          Promise.resolve(call()).catch(error=>this.notify(error.message));
        } catch(error) { this.notify(error.message); }
        return true;
      };
      this.draw('KTParty'+id,handle,enabled,x,y,w,56,label,
        enabled ? (active?'#ffcf72':this.white) : '#939baa','',undefined,!enabled);
    }
    // Keep selections by their stable identity as the party and inventory change.
    picker(id,entries,x,y,w,empty){
      const index=Math.max(0,entries.findIndex(entry=>entry.key===this.selected[id]));
      const chosen=entries[index];
      this.selected[id]=chosen?.key;
      const step=delta=>{this.selected[id]=entries[(index+delta+entries.length)%entries.length].key;};
      this.button(id+'Prev','<',x,y,56,()=>step(-1),entries.length>1);
      this.text(chosen?.text||empty,x+w/2,y+28,w-140,26);
      this.button(id+'Next','>',x+w-56,y,56,()=>step(1),entries.length>1);
      return chosen?.value;
    }
    render(draw,resume){
      this.draw=draw;
      this.white=read('KDBaseWhite')||'#fff';
      this.drawText=read('DrawTextFitKD');
      const play=()=>{
        this.close();
        resume();
      };
      if(!session){
        this.text('Multiplayer',1250,290,550,36);
        this.button('Host','Host this world',975,350,550,()=>{play();hostDialog();});
        this.button('Join','Join game',975,425,550,()=>{play();menus.joinDialog();});
        this.button('Import','Import party save',975,500,550,()=>upload.click());
        this.button('Back','Back',975,610,550,()=>this.close());
        if(this.importMessage) this.text(this.importMessage,1250,710,860);
        return;
      }
      this.text('Multiplayer settings',1130,200,900,36);
      this.text(this.notice && Date.now()<this.noticeUntil ? this.notice : partyStatus,1130,250,1190,22,'#d0d7e2');
      const view=teammate.view;
      const left=session.host?535:853;
      const unlocked=!!view && !queued && !paused && !leaving;
      this.button('AllowHelp','Allow removal help · '+(view?.allowHelp?'On':'Off'),left,315,555,
        ()=>interact({op:'allowHelp',allow:!view.allowHelp}),unlocked);
      this.button('AllowItems','Allow helpful items · '+(view?.allowItems?'On':'Off'),left,390,555,
        ()=>interact({op:'allowItems',allow:!view.allowItems}),unlocked);
      this.button('Leave','Leave multiplayer',left,590,555,leave,!leaving);
      const ms=session.settings?.turnMs;
      if(ms&&session.host){
        const index=turnRates.indexOf(ms),canChange=!changingSpeed&&!paused&&!leaving;
        this.button('Slower','−',left,527,65,()=>setTurnSpeed(turnRates[index+1]),canChange&&index>=0&&index<turnRates.length-1);
        this.text(speedLabel(ms),left+278,555,410,22);
        this.button('Faster','+',left+490,527,65,()=>setTurnSpeed(turnRates[index-1]),canChange&&index>0);
      }else if(ms)this.text(speedLabel(ms),left+278,555,530,22);
      this.button('Back','Back to menu',535,730,555,()=>this.close());
      this.button('Resume','Return to game',1120,730,610,play);

      this.button('Refresh','Refresh outfit',left,465,555,async()=>{
        await adapter.appearanceClient.update(true);
        this.notify(adapter.appearanceClient.error || 'Outfit shared with the party');
      });
      if(session.host){
        this.button('Save','Save party',1120,315,294,async()=>{
          await saveParty();
          saveError=null;
          this.notify('Party saved in slot '+saves.slot);
        },!leaving);
        this.button('Export','Export party save',1436,315,294,download);
        const endpoints=embeddedRelay?.addresses?.length ? embeddedRelay.addresses : [session.url];
        const choices=endpoints.map(url=>{
          const parsed=new URL(url);
          const address=embeddedRelay?url:session.url+(session.pin?'#'+session.pin:'');
          return {key:url,text:parsed.host,value:address};
        });
        this.text('Host invitation',1425,416,600,26);
        const address=this.picker('Address',choices,1120,445,610);
        const copy=async value=>{
          try{
            await navigator.clipboard.writeText(value);
            this.notify('Copied to clipboard');
          }catch{
            const form=menus.form('Copy manually');
            if(!form)return;
            const field=form.field('Select and copy this value privately',value);
            field.readOnly=true;
            form.button('Done',()=>form.overlay.remove());
            field.focus();field.select();
          }
        };
        this.button('Copy','Copy invite',1120,517,610,()=>copy(address));
        if(!session.direct){
          this.text('Room '+session.room,1425,605,590,24);
          this.button('CopyRoom','Copy room code',1120,635,295,()=>copy(session.room));
          this.button('CopyPassword','Copy password',1435,635,295,()=>copy(password.value));
        }
      }
    }
  }
  const partyMenu=new PartyMenu();

  root.addEventListener('beforeunload',()=>{if(session)void request('/leave',{},session).catch(()=>{});});
  root.KinksTogether = { hostLocal, openHostDialog:hostDialog, host: (options={}) => {if(options.createKey!==undefined)externalCreateToken=String(options.createKey);return connect(true);}, join: beforeJoin => connect(false,{beforeJoin}), joinDirect: (hostIP,beforeJoin) => connect(false,{direct:true,hostIP,beforeJoin}), leave, wait: () => submit('tick', { delta: 1 }), interact, refreshAppearance:()=>adapter?.appearanceClient.update(true), saveParty, exportSave: download, get connected() { return !!session; }, get teammates() { return clone(adapter?.publicRoster || []); }, get inventory() { return session && initialized ? adapter.interactions.inventoryView(session.id) : []; }, get interactions() { return session && initialized ? adapter.interactions.view(session.id) : null; }, get diagnostics() { return {saveSlot:saves.slot,saveError,individualMovement:adapter?.settings.individualMovement,appearanceError:adapter?.appearanceClient?.error, playerId: session?.id, round: session?.round, initialized, paused, lastError, inputError }; } };
  if(root.KinksTogetherMenu){menus=new root.KinksTogetherMenu.GameMenu({read,write,api:root.KinksTogether,partyMenu,hostDialog,address,name,room,password,saves,onError:error=>{inputError=error.message;show(error.message);}});menus.install();root.KinksTogether.openMultiplayer=()=>menus.open();}
})(globalThis);
