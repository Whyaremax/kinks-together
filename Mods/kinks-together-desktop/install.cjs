/* Kinks Together. Copyright (c) 2026. SPDX-License-Identifier: MIT */
'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const begin='// BEGIN KINKS TOGETHER DESKTOP',end='// END KINKS TOGETHER DESKTOP';
function strip(text,first=begin,last=end){
  const start=text.indexOf(first),finish=text.indexOf(last);
  if(start<0&&finish<0)return text;
  if(start<0||finish<start||text.indexOf(first,start+first.length)>=0)throw new Error('Desktop integration markers are inconsistent; restore the backup before installing');
  const prefix=text.slice(0,start);return prefix.replace(/\n$/,'')+text.slice(finish+last.length).replace(/^\r?\n/,'');
}
function install(gamePath,{uninstall=false,bundle=__dirname}={}){
  const chosen=path.resolve(gamePath),directory=fs.statSync(chosen).isDirectory()?chosen:path.dirname(chosen);
  let app=path.join(directory,'resources','app');
  if(fs.existsSync(path.join(directory,'package.json')))app=directory;
  if(!fs.existsSync(path.join(app,'package.json')))throw new Error('Choose the game executable or its folder. An unpacked resources/app directory is required; app.asar builds need unpacking first.');
  const metadata=JSON.parse(fs.readFileSync(path.join(app,'package.json'),'utf8'));
  if(!['electron.js','rusted-kinks/main.cjs'].includes(metadata.main)||metadata.type==='module')throw new Error('This desktop entrypoint is unsupported; expected the stock or Rusted Kinks CommonJS launcher');
  const main=path.join(app,'electron.js'),preload=path.join(app,'preload.js'),index=path.join(app,'index.html');
  const originalMain=fs.readFileSync(main,'utf8'),originalPreload=fs.readFileSync(preload,'utf8');
  const cleanMain=strip(originalMain),cleanPreload=strip(originalPreload);
  const htmlBegin='<!-- BEGIN KINKS TOGETHER DESKTOP -->',htmlEnd='<!-- END KINKS TOGETHER DESKTOP -->';
  const originalIndex=fs.readFileSync(index,'utf8'),cleanIndex=strip(originalIndex,htmlBegin,htmlEnd);
  if(!/<\/body>/i.test(cleanIndex))throw new Error('Unsupported game HTML entrypoint');
  if(!/nodeIntegration\s*:\s*false/.test(cleanMain)||!/contextIsolation\s*:\s*true/.test(cleanMain)||!cleanMain.includes('preload.js'))throw new Error('The launcher does not match the supported sandboxed desktop layout; no files changed');
  const destination=path.join(app,'kinks-together-desktop');
  const mainText=uninstall?cleanMain:cleanMain+'\n'+begin+'\nrequire("./kinks-together-desktop/bridge.cjs").install(require("electron"));\n'+end+'\n';
  const preloadText=uninstall?cleanPreload:cleanPreload+'\n'+begin+'\n'+fs.readFileSync(path.join(bundle,'preload-fragment.cjs'),'utf8')+'\n'+end+'\n';
  const indexText=uninstall?cleanIndex:cleanIndex.replace(/<\/body>/i,match=>'\n'+htmlBegin+'\n<script src="./kinks-together-desktop/KinksTogether.js"></script>\n'+htmlEnd+'\n'+match);
  new vm.Script(mainText,{filename:main});new vm.Script(preloadText,{filename:preload});
  if(!uninstall){
    const files=['bridge.cjs','relay.cjs','core.js','KinksTogether.js','version.txt'];for(const name of files)fs.accessSync(path.join(bundle,name));
    fs.mkdirSync(destination,{recursive:true});for(const name of files)fs.copyFileSync(path.join(bundle,name),path.join(destination,name));
    for(const file of [main,preload,index])if(!fs.existsSync(file+'.kinks-together-backup'))fs.copyFileSync(file,file+'.kinks-together-backup',fs.constants.COPYFILE_EXCL);
  }
  // Both files were validated before either is changed. Roll back this attempt
  // if writing the preload fails, preserving the user's pre-install contents.
  try{fs.writeFileSync(main,mainText);fs.writeFileSync(preload,preloadText);fs.writeFileSync(index,indexText);}
  catch(error){fs.writeFileSync(main,originalMain);fs.writeFileSync(preload,originalPreload);fs.writeFileSync(index,originalIndex);throw error;}
  if(uninstall&&fs.existsSync(destination)){
    for(const name of ['bridge.cjs','relay.cjs','core.js','KinksTogether.js','version.txt'])fs.rmSync(path.join(destination,name),{force:true});
    if(!fs.readdirSync(destination).length)fs.rmdirSync(destination);
  }
  return {app,uninstalled:uninstall};
}
module.exports={install,strip};
if(require.main===module){try{
  const args=process.argv.slice(2),uninstall=args.includes('--uninstall'),game=args.find(a=>a!=='--uninstall');
  if(!game)throw new Error('Usage: install.cjs GAME_EXECUTABLE_OR_FOLDER [--uninstall]. Close the game first.');
  const result=install(game,{uninstall});console.log((uninstall?'Removed':'Installed')+' desktop relay integration in '+result.app+'.');
  if(!uninstall)console.log('Restart the game. The main menu now includes Multiplayer; hosting starts the built-in relay. No separate Node.js installation or terminal is needed.');
}catch(error){console.error(error.message);process.exitCode=1;}}
