'use strict';
const {createRelay}=require('./relay.cjs');
const bind=process.argv[2]||'127.0.0.1';
const port=Number(process.argv[3]||7788);
async function main(){
const transportKey=await require('./core.js').keyPair();
const relay=createRelay({requirePassword:true,transportKey});
relay.server.listen(port,bind,()=>{
 console.log('Relay invitation','http://'+bind+':'+relay.server.address().port+'#'+transportKey.pin);
 console.log('Private hosting key (do not share with guests)',relay.createToken);
});
}
main().catch(error=>{console.error(error.message);process.exitCode=1});
