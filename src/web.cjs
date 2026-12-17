// SPDX-License-Identifier: MIT
'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {pipeline}=require('node:stream');
const types={'.html':'text/html','.css':'text/css','.js':'text/javascript','.wasm':'application/wasm',
 '.json':'application/json','.csv':'text/csv','.txt':'text/plain','.png':'image/png','.jpg':'image/jpeg',
 '.jpeg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml','.gif':'image/gif','.ttf':'font/ttf',
 '.woff':'font/woff','.woff2':'font/woff2','.otf':'font/otf','.ogg':'audio/ogg','.mp3':'audio/mpeg',
 '.wav':'audio/wav','.m4a':'audio/mp4','.bank':'application/octet-stream','.pack':'application/octet-stream','.zip':'application/zip'};
const dirs=new Set(['Backgrounds','DisplacementMaps','Fonts','Game','Music','Screens','Scripts','TextureAtlas','out']);
const files=new Set(['index.html','style.css','Icon.png','Logo.png']);
function webServer(game,kit=__dirname){
 const base=fs.realpathSync(path.join(game,'resources','app'));
 const html=fs.readFileSync(path.join(base,'index.html'),'utf8');
 if(!html.includes('out/main.js')||!html.includes('</body>'))throw Error('Expected the KD 5.5.14 game folder.');
 // Browser KD eagerly preloads atlases. Choose the smaller set only on a
 // fresh origin, before KD reads its settings. Never replace saved toggles.
 const defaults='<script>if(localStorage.getItem("KDToggles")===null)localStorage.setItem("KDToggles",JSON.stringify({MobileTextures:true}))</script>';
 const index=html.replace('</head>',defaults+'</head>').replace('Game/Locks/Red.png','Icon.png')
  .replace('</body>','<script src="/kt-web.js"></script></body>');
 const extras=new Map([['kt-web.js',path.join(kit,'kt-web.js')],['KinksTogether.zip',path.join(kit,'KinksTogether.zip')]]);
 for(const file of extras.values())fs.accessSync(file,fs.constants.R_OK);
 const server=http.createServer(async(req,res)=>{
  const fail=status=>{res.writeHead(status);res.end();};
  const host='127.0.0.1:'+server.address().port;
  if(req.headers.host!==host||req.headers.origin&&req.headers.origin!=='http://'+host)return fail(403);
  if(!['GET','HEAD'].includes(req.method))return fail(405);
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Security-Policy',"frame-ancestors 'none'");
  try{
   const name=decodeURIComponent(req.url.split('?')[0].slice(1))||'index.html';
   const parts=name.split('/'),type=types[path.extname(name).toLowerCase()];
   if(!type||parts.some(p=>!p||p.startsWith('.')||/[\\:\0]/.test(p)||/[. ]$/.test(p)))return fail(404);
   if(!files.has(name)&&!dirs.has(parts[0])&&!extras.has(name))return fail(404);
   res.setHeader('Content-Type',type);
   res.setHeader('Cache-Control',extras.has(name)||name==='index.html'?'no-store':'private, max-age=300');
   if(name==='index.html')return res.end(index);
   const file=extras.get(name)||await fs.promises.realpath(path.join(base,name));
   if(!extras.has(name)&&!file.startsWith(base+path.sep+parts[0]+path.sep)&&file!==path.join(base,name))return fail(404);
   const stat=await fs.promises.stat(file);
   if(!stat.isFile())return fail(404);
   if(name==='out/main.js'){
    // Local files can use KD's on-demand atlas loader. Only change the
    // known 5.5.14 preload decision in the response, preserving opt-in.
    const source=await fs.promises.readFile(file,'utf8');
    const force=/(function KDUpdateForcePreload\(\) \{\s*)if \(\(!KDGetAPI\(\) && !TestMode\)\)/;
    return res.end(source.replace(force,'$1if (false)'));
   }
   res.setHeader('Content-Length',stat.size);
   if(req.method==='HEAD')return res.end();
   pipeline(fs.createReadStream(file),res,()=>{});
  }catch{fail(404);}
 });
 return server;
}
if(require.main===module){
 const port=Number(process.argv[3]||7790);
 try{
  const server=webServer(process.argv[2]||process.cwd());
  server.on('error',error=>{console.error(error.message);process.exitCode=1;});
  server.listen(port,'127.0.0.1',()=>console.log('Open http://127.0.0.1:'+server.address().port+'/ in your browser. Keep this window open. Press Ctrl+C to stop.'));
 }catch(error){console.error('Run node web.cjs "path to your Kinky Dungeon folder".',error.message);process.exitCode=1;}
}
module.exports={webServer};
