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

export function playAlertSound(): boolean {
  if (!audio || audio.state !== "running") return false;
  const context = audio;
  for (const [index, frequency] of [660, 880].entries()) {
    const start = context.currentTime + index * 0.12;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.exponentialRampToValueAtTime(0.12, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.17);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(start);
    oscillator.stop(start + 0.18);
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
  }
  return true;
}

export async function enableDeviceAlerts() {
  if (!window.isSecureContext || !("Notification" in window) || !("serviceWorker" in navigator)) return false;
  if (await Notification.requestPermission() !== "granted") return false;
  await navigator.serviceWorker.register("/trackwise-alerts-sw.js", { scope: "/notifications/" });
  return true;
}

/** The service worker shows system notifications on mobile too; this is not a remote push subscription. */
export async function showDeviceAlert(id: string, href: string) {
  if (!("Notification" in window) || Notification.permission !== "granted" || !("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration("/notifications/");
  if (!registration?.active) return;
  await registration.showNotification("TrackWise", {
    body: "You have new activity. Open TrackWise to view it.",
    tag: "trackwise-" + id,
    data: { href },
  });
}
