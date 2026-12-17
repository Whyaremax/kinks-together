/* Kinks Together. Copyright (c) 2026. SPDX-License-Identifier: MIT */
'use strict';
const path=require('node:path');
const {fileURLToPath}=require('node:url');
const os=require('node:os');
const {randomBytes}=require('node:crypto');
const {createRelay}=require('./relay.cjs');

// Never interpret a failed lock as permission to open a different save store.
function selectProfile(app){
  if(!app.requestSingleInstanceLock)return;
  if(app.isReady())throw new Error('Profile selection must happen before game startup.');
  const fs=require('node:fs');
  const primary=app.getPath('userData');
  const index=app.commandLine.hasSwitch('kt-player')?app.commandLine.getSwitchValue('kt-player'):'1';
  if(!/^[1-8]$/.test(index))throw new Error('Choose a local player number from 1 to 8.');
  if(index!=='1'){
    const legacy=process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA,'KD-Multiplayer-Guest-0611');
    let directory=primary+' - Player '+index;
    if(index==='2' && legacy && fs.existsSync(legacy) && !app.commandLine.hasSwitch('user-data-dir')
        && primary===path.join(app.getPath('appData'),app.name))directory=legacy;
    fs.mkdirSync(directory,{recursive:true});
    app.setPath('userData',directory);
    app.setPath('sessionData',directory);
  }
  if(!app.requestSingleInstanceLock())throw new Error('Cannot open the selected KD profile. Close other KD windows and retry. For a second local player use --kt-player=2. Each player has separate settings, costumes and saves.');
}

function install({app,ipcMain,dialog}){
  try{selectProfile(app);}catch(error){
    dialog.showErrorBox('Kinks Together profile',error.message);
    app.exit(1);
    return false;
  }
  const owners=new Map(),starting=new Map();
  const root=app.getAppPath();
  const pages=new Set([path.resolve(root,'index.html')]);
  // Rusted Kinks loads the game's index through a local wrapper.
  const metadata=path.join(root,'package.json');
  if(require('node:fs').existsSync(metadata) && ['rusted-kinks/main.cjs','kt-host/main.cjs'].includes(require(metadata).main))
    pages.add(path.resolve(root,'rk5514.html'));
  function owner(event){
    let file;try{file=fileURLToPath(event.senderFrame.url);}catch{}
    if(event.senderFrame!==event.sender.mainFrame||!pages.has(path.resolve(file||'.')))throw new Error('Relay controls are available only to the game window');
    return event.sender;
  }
  function info(relay){
    const port=relay.server.address().port,addresses=[];
    if(!relay.localOnly)for(const list of Object.values(os.networkInterfaces()))for(const address of list||[]){
      if(address.family==='IPv4'&&!address.internal)addresses.push('http://'+address.address+':'+port+'#'+relay.pin);
    }
    return {url:'http://127.0.0.1:'+port,addresses:[...new Set(addresses)],port,pin:relay.pin,localOnly:relay.localOnly,createToken:relay.createToken};
  }
  async function stop(id){
    if(starting.has(id))await starting.get(id).catch(()=>{});
    const relay=owners.get(id);if(!relay)return;
    owners.delete(id);relay.unwatch();
    relay.server.closeAllConnections();await new Promise(resolve=>relay.server.close(resolve));
  }
  ipcMain.handle('kt:relay:start',async(event,options)=>{
    const sender=owner(event),id=sender.id;
    if(!options||typeof options.localOnly!=='boolean'||!Number.isInteger(options.port)||options.port<0||options.port>65535||(options.port>0&&options.port<1024)||Object.keys(options).some(k=>!['port','localOnly','directJoin'].includes(k)))throw new Error('Choose port 0 (automatic) or a port from 1024 to 65535');
    if(options.directJoin!==undefined && typeof options.directJoin!=='boolean')throw new Error('Invalid direct join setting');
    if(starting.has(id))await starting.get(id);
    if(owners.has(id))return info(owners.get(id));
    const task=(async()=>{
      const directJoin = options.directJoin === true;
      if(!options.localOnly){
        const answer=await dialog.showMessageBox({
          type:'question',title:'Kinks Together',message:'Start multiplayer hosting on this computer?',
          detail:'Listen on all network interfaces on TCP port '+(options.port||'chosen automatically')+'. '+
            (directJoin?'Anyone who can reach the port can join without a password.':'Guests need your room code and password.')+
            ' Only host on a trusted network.',
          buttons:['Cancel','Start hosting'],defaultId:0,cancelId:0
        });
        if(answer.response!==1)throw Error('Hosting cancelled');
        owner(event);
      }
      const createToken = randomBytes(32).toString('hex');
      const transportKey=await require('./core.js').keyPair();
      const relay = createRelay({transportKey,requirePassword:!options.localOnly && !directJoin,directJoin,createToken,limits:{maxRooms:1}});
      relay.pin=transportKey?.pin;relay.localOnly=options.localOnly;relay.createToken=createToken;
      try{await new Promise((resolve,reject)=>{relay.server.once('error',reject);relay.server.listen(options.port,options.localOnly?'127.0.0.1':'0.0.0.0',()=>{relay.server.removeListener('error',reject);resolve();});});}
      catch(error){relay.server.close();throw new Error(error.code==='EADDRINUSE'?'That port is already in use. Choose another port or use 0 for automatic selection.':error.message);}
      try{owner(event);if(sender.isDestroyed())throw new Error('The game window was closed');}
      catch(error){relay.server.closeAllConnections();await new Promise(resolve=>relay.server.close(resolve));throw error;}
      const dispose=()=>void stop(id);
      const navigate=(_event,_url,inPlace,mainFrame)=>{if(mainFrame&&!inPlace)dispose();};
      sender.once('destroyed',dispose);sender.on('did-start-navigation',navigate);
      // Keep the host clock running when the guest window is in front.
      const wasThrottled=sender.getBackgroundThrottling?.();
      if(wasThrottled===true)sender.setBackgroundThrottling?.(false);
      relay.unwatch=()=>{
        sender.removeListener('destroyed',dispose);sender.removeListener('did-start-navigation',navigate);
        if(wasThrottled===true&&!sender.isDestroyed())sender.setBackgroundThrottling?.(true);
      };
      owners.set(id,relay);
      if(sender.isDestroyed()){owners.delete(id);relay.unwatch();relay.server.closeAllConnections();await new Promise(resolve=>relay.server.close(resolve));throw new Error('The game window was closed');}
      return info(relay);
    })();
    starting.set(id,task);try{return await task;}finally{starting.delete(id);}
  });
  ipcMain.handle('kt:relay:stop',async event=>{const sender=owner(event);await stop(sender.id);return true;});
  ipcMain.handle('kt:relay:status',event=>{const sender=owner(event),relay=owners.get(sender.id);return relay?info(relay):null;});
  app.on('before-quit',()=>{for(const relay of owners.values()){relay.unwatch();relay.server.closeAllConnections();relay.server.close();}owners.clear();});
  return {stop,owners};
}
module.exports={install,selectProfile};
