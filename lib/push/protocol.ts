import { createCipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign } from "node:crypto";

export type PushKeys = { publicKey: string; privateKey: string; subject: string };
export type BrowserSubscription = { endpoint: string; p256dh: string; auth: string };

/** Restrict outbound requests to known browser push services; never follow redirects. */
export function allowedPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname;
    return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash &&
      (host === "fcm.googleapis.com" || host === "android.googleapis.com" ||
       host === "updates.push.services.mozilla.com" || host === "push.services.mozilla.com" ||
       host === "web.push.apple.com" || host.endsWith(".push.apple.com") ||
       host.endsWith(".notify.windows.com"));
  } catch { return false; }
}

export function validSubscription(value: BrowserSubscription): boolean {
  try {
    const publicKey = Buffer.from(value.p256dh, "base64url");
    if (!allowedPushEndpoint(value.endpoint) || publicKey.length !== 65 || publicKey[0] !== 4 ||
        Buffer.from(value.auth, "base64url").length !== 16) return false;
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    ecdh.computeSecret(publicKey); // Reject malformed/off-curve points.
    return true;
  } catch { return false; }
}

const hmac = (key: Buffer, data: Buffer) => createHmac("sha256", key).update(data).digest();
const expand = (key: Buffer, info: Buffer, length: number) =>
  hmac(key, Buffer.concat([info, Buffer.from([1])])).subarray(0, length);

/** RFC 8291 + RFC 8188 single-record aes128gcm content coding. Separate ephemeral ECDH per delivery. */
export function encryptPush(subscription: BrowserSubscription, payload: string): Buffer {
  const client = Buffer.from(subscription.p256dh, "base64url");
  const auth = Buffer.from(subscription.auth, "base64url");
  const ecdh = createECDH("prime256v1");
  const server = ecdh.generateKeys();
  const secret = ecdh.computeSecret(client);
  const ikm = expand(hmac(auth, secret), Buffer.concat([Buffer.from("WebPush: info\0"), client, server]), 32);
  const salt = randomBytes(16);
  const prk = hmac(salt, ikm);
  const key = expand(prk, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = expand(prk, Buffer.from("Content-Encoding: nonce\0"), 12);
  const plaintext = Buffer.concat([Buffer.from(payload, "utf8"), Buffer.from([2])]);
  if (plaintext.length + 16 >= 4096) throw new Error("Push payload too large");
  const cipher = createCipheriv("aes-128-gcm", key, nonce);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(5);
  header.writeUInt32BE(4096, 0);
  header[4] = server.length;
  return Buffer.concat([salt, header, server, encrypted]);
}

export function validPushKeys(keys: PushKeys): boolean {
  try {
    const publicKey = Buffer.from(keys.publicKey, "base64url");
    const privateKey = Buffer.from(keys.privateKey, "base64url");
    if (publicKey.length !== 65 || publicKey[0] !== 4 || privateKey.length !== 32 ||
        !(/^mailto:[^\s@]+@[^\s@]+$/.test(keys.subject) || /^https:\/\/[^\s]+$/.test(keys.subject))) return false;
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(privateKey);
    return ecdh.getPublicKey().equals(publicKey);
  } catch { return false; }
}

export function vapidAuthorization(keys: PushKeys, endpoint: string): string {
  const publicKey = Buffer.from(keys.publicKey, "base64url");
  const key = createPrivateKey({ format: "jwk", key: {
    kty: "EC", crv: "P-256",
    x: publicKey.subarray(1, 33).toString("base64url"),
    y: publicKey.subarray(33, 65).toString("base64url"),
    d: keys.privateKey,
  } });
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const data = encode({ typ: "JWT", alg: "ES256" }) + "." + encode({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
    sub: keys.subject,
  });
  const signature = sign("sha256", Buffer.from(data), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return "vapid t=" + data + "." + signature + ", k=" + keys.publicKey;
}
