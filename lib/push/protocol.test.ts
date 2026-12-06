import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { allowedPushEndpoint, encryptPush, validPushKeys, validSubscription, vapidAuthorization } from "./protocol";

const endpoint = "https://fcm.googleapis.com/fcm/send/example";

describe("Web Push protocol", () => {
  it("only accepts supported HTTPS provider hosts", () => {
    for (const value of [endpoint, "https://web.push.apple.com/Q/example", "https://updates.push.services.mozilla.com/wpush/v2/example"]) {
      expect(allowedPushEndpoint(value)).toBe(true);
    }
    for (const value of ["http://fcm.googleapis.com/a", "https://fcm.googleapis.com.evil.example/a",
      "https://127.0.0.1/a", "https://fcm.googleapis.com:444/a", "https://user@fcm.googleapis.com/a"]) {
      expect(allowedPushEndpoint(value)).toBe(false);
    }
  });

  it("encrypts an interoperable RFC 8291 record with a fresh key and salt", () => {
    const client = createECDH("prime256v1");
    const publicKey = client.generateKeys();
    const auth = randomBytes(16);
    const subscription = { endpoint, p256dh: publicKey.toString("base64url"), auth: auth.toString("base64url") };
    expect(validSubscription(subscription)).toBe(true);
    expect(validSubscription({ ...subscription, auth: "bad" })).toBe(false);
    const payload = JSON.stringify({ tag: "sample" });
    const record = encryptPush(subscription, payload);
    expect(encryptPush(subscription, payload).equals(record)).toBe(false);
    expect(record.readUInt32BE(16)).toBe(4096);
    const salt = record.subarray(0, 16);
    const server = record.subarray(21, 21 + record[20]);
    const ciphertext = record.subarray(21 + record[20]);
    const derive = (secret: Buffer, salt: Buffer, info: Buffer, size: number) =>
      Buffer.from(hkdfSync("sha256", secret, salt, info, size));
    const ikm = derive(client.computeSecret(server), auth, Buffer.concat([Buffer.from("WebPush: info\0"), publicKey, server]), 32);
    const key = derive(ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
    const nonce = derive(ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12);
    const decipher = createDecipheriv("aes-128-gcm", key, nonce);
    decipher.setAuthTag(ciphertext.subarray(-16));
    const plaintext = Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()]);
    expect(plaintext).toEqual(Buffer.concat([Buffer.from(payload), Buffer.from([2])]));
  });

  it("signs VAPID ES256 JWTs for the provider origin", () => {
    const pair = createECDH("prime256v1");
    const publicKey = pair.generateKeys();
    const keys = { publicKey: publicKey.toString("base64url"),
      privateKey: Buffer.concat([Buffer.alloc(32 - pair.getPrivateKey().length), pair.getPrivateKey()]).toString("base64url"),
      subject: "mailto:operator@example.com" };
    expect(validPushKeys(keys)).toBe(true);
    expect(validPushKeys({ ...keys, privateKey: "invalid" })).toBe(false);
    const authorization = vapidAuthorization(keys, endpoint);
    const jwt = authorization.split(",")[0].slice("vapid t=".length);
    const [header, payload, signature] = jwt.split(".");
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    expect(claims.aud).toBe(new URL(endpoint).origin);
    expect(claims.sub).toBe(keys.subject);
    expect(claims.exp).toBeGreaterThan(Date.now() / 1000);
    const key = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256",
      x: publicKey.subarray(1, 33).toString("base64url"), y: publicKey.subarray(33, 65).toString("base64url") } });
    expect(verify("sha256", Buffer.from(header + "." + payload), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))).toBe(true);
    expect(authorization.endsWith(", k=" + keys.publicKey)).toBe(true);
  });
});
