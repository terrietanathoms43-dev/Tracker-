import { createECDH } from "node:crypto";

// Run once per environment and keep the private key in that environment's secret configuration.
// Do not commit or share the output. Rotating keys requires browsers to subscribe again.
const key = createECDH("prime256v1");
key.generateKeys();
console.log("WEB_PUSH_PUBLIC_KEY=" + key.getPublicKey().toString("base64url"));
console.log("WEB_PUSH_PRIVATE_KEY=" + Buffer.concat([Buffer.alloc(32 - key.getPrivateKey().length), key.getPrivateKey()]).toString("base64url"));
