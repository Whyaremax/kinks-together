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
  const cryptoAPI=()=>root.crypto?.subtle?root.crypto:require('node:crypto').webcrypto;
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
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.KinksTogetherCore = api;
})(globalThis);
