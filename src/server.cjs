'use strict';
const {createRelay}=require('./relay.cjs');
const fs=require('node:fs');
const bind=process.argv[2]||'127.0.0.1';
const port=Number(process.argv[3]||7788);
async function main(){
const [, , , ,certFile,keyFile,publicHost]=process.argv;
if(!!certFile!==!!keyFile||publicHost&&!certFile)throw Error('Pass both the certificate chain and private key for HTTPS.');
const tls=certFile?{certificate:fs.readFileSync(certFile),key:fs.readFileSync(keyFile)}:{};
const hostname=publicHost||bind;
if(!/^[a-zA-Z0-9.-]+$/.test(hostname))throw Error('Use an IPv4 address or DNS hostname without a port.');
const transportKey=await require('./core.js').keyPair();
const relay=createRelay({requirePassword:true,transportKey,...tls});
relay.server.on('error',error=>{console.error(error.message);process.exitCode=1;});
relay.server.listen(port,bind,()=>{
 console.log('Relay invitation',(certFile?'https://':'http://')+hostname+':'+relay.server.address().port+'#'+transportKey.pin);
 console.log('Private hosting key (do not share with guests)',relay.createToken);
});
}
main().catch(error=>{console.error(error.message);process.exitCode=1});
