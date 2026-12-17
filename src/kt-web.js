// SPDX-License-Identifier: MIT
(async()=>{
 'use strict';
 const note=document.createElement('div');
 Object.assign(note.style,{position:'fixed',top:'8px',left:'8px',zIndex:2147483646,padding:'10px',background:'#232331',color:'white',font:'16px sans-serif'});
 note.textContent='Loading Kinks Together…';
 document.body.append(note);
 try{
  // Use KD's normal mod loader, including any other selected browser mods.
  // Join the game's own autoload if it fires before the launcher.
  const load=KDGetModsLoad;
  let startup;
  async function install(execute){
   const response=await fetch('/KinksTogether.zip');
   if(!response.ok)throw Error('Cannot load KinksTogether.zip');
   const mod=new File([await response.blob()],'KinksTogether.zip',{type:'application/zip'});
   await load(false);
   await KDLoadMod([mod]);
   if(execute)await KDExecuteMods();
  }
  KDGetModsLoad=execute=>{
   if(!startup)startup=install(execute).finally(()=>{KDGetModsLoad=load;});
   return startup;
  };
  const limit=Date.now()+90000;
  while(typeof KDLoadingFinishedSet==='undefined'||!KDLoadingFinishedSet){
   if(Date.now()>limit)throw Error('Game startup timed out. Check the KD version and reload.');
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  if(!startup&&!KDExecuted){
   KDGetMods=true;
   KDGetModsLoad(true);
  }
  await startup;
  if(!KDExecuted)await KDExecuteMods();
  while(!window.KinksTogether&&Date.now()<limit)await new Promise(resolve=>setTimeout(resolve,100));
  if(!window.KinksTogether)throw Error('Check KinksTogether.zip in Mods and reload.');
  note.remove();
 }catch(error){note.textContent='Kinks Together • '+error.message;}
})();
