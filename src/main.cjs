// SPDX-License-Identifier: MIT
'use strict';
const electron=require('electron');
const path=require('node:path');
const fs=require('node:fs');
const root=electron.app.getAppPath();
const rusted=path.join(root,'rusted-kinks','main.cjs');
if(!require('./bridge.cjs').install(electron))return;
electron.app.whenReady().then(()=>{
  const session=electron.session.defaultSession;
  session.setPreloads([...session.getPreloads(),path.join(__dirname,'preload-fragment.cjs')]);
});
require(fs.existsSync(rusted)?rusted:path.join(root,'electron.js'));
