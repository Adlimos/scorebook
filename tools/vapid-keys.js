// Makes the key pair the worker signs notifications with (VAPID). Run once:  node tools/vapid-keys.js
// Then, in the worker folder:  npx wrangler secret put VAPID_PUBLIC_KEY   (paste the first value)
//                               npx wrangler secret put VAPID_PRIVATE_KEY  (paste the second value)
// Keep the private key to yourself: anyone with it could send notifications in the scorebook's name.
var crypto = require('crypto');
var ecdh = crypto.createECDH('prime256v1');
ecdh.generateKeys();
function b64u(b) { return b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
console.log('VAPID_PUBLIC_KEY  ' + b64u(ecdh.getPublicKey()));
var d = ecdh.getPrivateKey(); if (d.length < 32) d = Buffer.concat([Buffer.alloc(32 - d.length), d]);
console.log('VAPID_PRIVATE_KEY ' + b64u(d));
