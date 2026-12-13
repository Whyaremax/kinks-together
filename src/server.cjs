'use strict';
const {createRelay}=require('./relay.cjs');
const bind=process.argv[2]||'127.0.0.1';
const port=Number(process.argv[3]||7788);
const relay=createRelay({requirePassword:true});
relay.server.listen(port,bind,()=>{
 console.log('Relay listening on',bind,relay.server.address().port);
 console.log('Private hosting key (do not share with guests)',relay.createToken);
});
