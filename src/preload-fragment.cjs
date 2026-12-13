// Kinks Together exposes relay lifecycle only; mods do not receive Node.js access.
require('electron').contextBridge.exposeInMainWorld('kinksTogetherDesktop',{
  start:options=>require('electron').ipcRenderer.invoke('kt:relay:start',options),
  stop:()=>require('electron').ipcRenderer.invoke('kt:relay:stop'),
  status:()=>require('electron').ipcRenderer.invoke('kt:relay:status')
});
