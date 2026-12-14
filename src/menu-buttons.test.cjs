'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');

// Run the installed button hook without starting a multiplayer session.
const source=fs.readFileSync(path.join(__dirname,'KinksTogether.js'),'utf8');
const start=source.indexOf("const draw=this.read('DrawButtonKDEx')");
const end=source.indexOf("const character=read('DrawCharacter')",start);
assert.ok(start>=0&&end>start);
const install=vm.runInNewContext('(function(){'+source.slice(start,end)+'})');
test('button state reads follow live lexical bindings even after late initialization',()=>{
  const first=source.indexOf('const identifier=name=>');
  const last=source.indexOf('const write=',first);
  assert.ok(first>=0&&last>first);
  const ctx=vm.createContext({},{codeGeneration:{strings:false}});
  const read=vm.runInContext(source.slice(first,last)+'read',ctx);
  assert.equal(read('KinkyDungeonState'),undefined);
  vm.runInContext("let KinkyDungeonState='Menu',KinkyDungeonDrawState='Game'",ctx);
  assert.equal(read('KinkyDungeonState'),'Menu');
  vm.runInContext("KinkyDungeonState='Game';KinkyDungeonDrawState='Restart'",ctx);
  assert.equal(read('KinkyDungeonState'),'Game');
  assert.equal(read('KinkyDungeonDrawState'),'Restart');
});
function fixture(){
  const calls=[],record=(...args)=>{calls.push(args);return args[0]};
  const kd={KinkyDungeonState:'Game',KinkyDungeonDrawState:'Game',DrawButtonKDEx:record,
    DrawButtonKDExTo:record,kdcanvas:{},KinkyDungeonRun(){},KDRender:{}};
  const ui={read:key=>kd[key],write:(key,v)=>kd[key]=v,syncTheme(){},partyMenu:{label:()=>'Multiplayer'}};
  install.call(ui);
  return {kd,ui,calls,draw:kd.DrawButtonKDEx};
}
test('game and inventory preserve return value, action and optional mod arguments',()=>{
  const {kd,draw,calls}=fixture();
  for(const state of ['Game','Inventory']){
    kd.KinkyDungeonDrawState=state;
    const args=['test',()=>true,false,12,34,56,78,'text','#fff',undefined,null,{},false];
    assert.equal(draw(...args),'test');
    assert.deepEqual(calls.pop(),args);
  }
  draw('short');
  assert.equal(calls.pop().length,7);
});
test('main menu retains the extra button and themed positions',()=>{
  const {ui,kd,draw,calls}=fixture();
  kd.KinkyDungeonState='Menu';
  const action=()=>true;
  draw('GameStart',action,true,825,600,350,64);
  assert.equal(ui.newWorldAction,action);
  assert.equal(calls.pop()[4],680);
  for(const theme of ['clean','rope']){
    ui.theme=theme;
    draw('LoadGame',action,true,825,600,350,64);
    assert.equal(calls.length,2);
    assert.deepEqual(calls.shift().slice(0,8),[kd.kdcanvas,'LoadGame',action,true,780,494,440,64]);
    const extra=calls.shift();
    assert.equal(extra[1],'KTMultiplayer');
    assert.equal(extra[5],566);
  }
});
test('pause menu opens settings and returns to ordinary buttons after resuming',()=>{
  const {ui,kd,draw,calls}=fixture();
  kd.KinkyDungeonDrawState='Restart';
  ui.partyMenu.open=page=>ui.partyMenu.page=page;
  draw('returnbutton',null,true,500,600,400,64,'Return','#ccc');
  assert.equal(calls[0][0],'KTWorldMultiplayer');
  assert.equal(calls[1][4],400);
  calls[0][1]();
  assert.equal(ui.partyMenu.page,'Multiplayer');
  assert.equal(draw('quit',null,true,500,600,400,64),undefined);
  kd.KinkyDungeonDrawState='Game';
  assert.equal(draw('quit',null,true,500,600,400,64),'quit');
  assert.equal(calls.length,3);
});
