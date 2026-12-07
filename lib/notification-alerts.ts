"use client";

export type AlertPreference = "sound" | "device";
const changeEvent = "trackwise:alert-preferences";
const key = (userId: string, preference: AlertPreference) => "trackwise.alerts." + userId + "." + preference;

export function alertEnabled(userId: string, preference: AlertPreference): boolean {
  try { return localStorage.getItem(key(userId, preference)) === "1"; } catch { return false; }
}

export function setAlertEnabled(userId: string, preference: AlertPreference, enabled: boolean) {
  localStorage.setItem(key(userId, preference), enabled ? "1" : "0");
  window.dispatchEvent(new Event(changeEvent));
}

export function subscribeAlertPreferences(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener(changeEvent, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(changeEvent, listener);
  };
}

let audio: AudioContext | undefined;

/** Called from a user gesture: browsers otherwise block audible playback. */
export async function unlockAlertSound() {
  if (!("AudioContext" in window)) return false;
  try {
    audio ??= new AudioContext();
    if (audio.state !== "running") await audio.resume();
    return audio.state === "running";
  } catch { return false; }
}

// TrackWise signature: a soft, resolved three-note motif with a warm bell timbre.
// A brief cooldown coalesces bursts without extending the sound or stacking voices.
let lastChimeAt = -Infinity;
export function playAlertSound(): boolean {
  if (!audio || audio.state !== "running") return false;
  const context = audio;
  if (context.currentTime - lastChimeAt < 1.2) return true;
  lastChimeAt = context.currentTime;
  const notes = [
    { frequency: 523.251, offset: 0, duration: 0.27, level: 0.075 },
    { frequency: 659.255, offset: 0.12, duration: 0.30, level: 0.065 },
    { frequency: 587.330, offset: 0.27, duration: 0.40, level: 0.055 },
  ];
  const origin = context.currentTime + 0.015;
  for (const note of notes) {
    const start = origin + note.offset;
    for (const [ratio, strength] of [[1, 1], [2, 0.12]]) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = note.frequency * ratio;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(note.level * strength, start + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + note.duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + note.duration + 0.01);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
    }
  }
  return true;
}

export type DeviceStatus = { publicKey: string | null; enabled: boolean };

export async function getDeviceStatus(): Promise<DeviceStatus> {
  const response = await fetch("/api/notifications/push", { cache: "no-store" });
  if (!response.ok) throw new Error("Unable to check push settings");
  return response.json();
}

async function pushRequest(data: object) {
  const response = await fetch("/api/notifications/push", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Could not save device settings");
}

function applicationKey(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

export async function activeWorker(): Promise<ServiceWorkerRegistration> {
  const registration = await navigator.serviceWorker.register("/trackwise-alerts-sw.js", { scope: "/" });
  if (registration.active) return registration;
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("Notification worker did not start")), 10_000)),
  ]);
}

/** Request browser permission directly in the click handler, before awaiting any network call. */
export async function enableDeviceAlerts(publicKey: string) {
  if (!window.isSecureContext || !("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
    throw new Error("Use a supported HTTPS browser. On iPhone or iPad, add TrackWise to the Home Screen first.");
  }
  if (await Notification.requestPermission() !== "granted") throw new Error("Notification permission was not granted.");
  const registration = await activeWorker();
  const key = applicationKey(publicKey);
  let subscription = await registration.pushManager.getSubscription();
  const previousKey = subscription?.options.applicationServerKey;
  if (subscription && (!previousKey || previousKey.byteLength !== key.byteLength ||
      new Uint8Array(previousKey).some((byte, i) => byte !== key[i]))) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const data = subscription.toJSON();
  try {
    await pushRequest({ action: "subscribe", endpoint: data.endpoint, p256dh: data.keys?.p256dh, auth: data.keys?.auth });
  } catch (error) {
    await subscription.unsubscribe().catch(() => {});
    throw error;
  }
}

export async function disableDeviceAlerts() {
  // Revoke server-side first even if the browser subscription has already disappeared.
  await pushRequest({ action: "unsubscribe" });
  if ("serviceWorker" in navigator) {
    const registration = await navigator.serviceWorker.getRegistration("/");
    const subscription = await registration?.pushManager.getSubscription();
    await subscription?.unsubscribe().catch(() => {});
  }
}

export async function testDeviceAlert() {
  await pushRequest({ action: "test" });
}
