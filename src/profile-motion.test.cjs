// SPDX-License-Identifier: MIT
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {selectProfile}=require('./bridge.cjs');

function profile(primary,player,available){
  const paths={userData:primary,sessionData:primary};
  return {paths,isReady:()=>false,getPath:k=>paths[k],setPath:(k,v)=>{paths[k]=v;},
    commandLine:{hasSwitch:key=>key==='user-data-dir'||player!==undefined,getSwitchValue:()=>player},
    requestSingleInstanceLock:()=>available};
}
test('busy or invalid startup never switches the default profile',()=>{
  for(const player of [undefined,'1','0','9','']){
    const app=profile('primary',player,false);
    assert.throws(()=>selectProfile(app),/profile|player number/);
    assert.deepEqual(app.paths,{userData:'primary',sessionData:'primary'});
  }
});
test('a second player must opt in and uses the same directory after restart',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kt-profile-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const primary=path.join(dir,'KD');
  for(const player of ['2',undefined,'2']){
    const app=profile(primary,player,true);
    selectProfile(app);
    const expected=player?primary+' - Player 2':primary;
    assert.deepEqual(app.paths,{userData:expected,sessionData:expected});
  }
});

const src=fs.readFileSync(path.join(__dirname,'KinksTogether.js'),'utf8');
const start=src.indexOf('  function guestPosition('),end=src.indexOf('  class StockAdapter',start);
assert(start>0&&end>start);
const position=vm.runInNewContext(src.slice(start,end)+'guestPosition');
test('a new round cannot rewind a guest step or overwrite a host tile',()=>{
  let player={x:3,y:4,visual_x:3,visual_y:4};
  for(const progress of [0,.25,.75,1,1]){
    const next={x:4,y:3,visual_x:3,visual_y:4};
    player.visual_x=3+progress;player.visual_y=4-progress;
    position(next,player);
    assert.deepEqual(next,{x:4,y:3,visual_x:3+progress,visual_y:4-progress});
    player=next;
  }
});
test('first sync, map changes and teleports start at the destination',()=>{
  for(const previous of [null,undefined,{x:1,y:4,visual_x:1,visual_y:4}]){
    const next={x:7,y:4,visual_x:1,visual_y:4};
    position(next,previous);
    assert.equal(next.visual_x,7);assert.equal(next.visual_y,4);
  }
});
