"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { activeWorker, alertEnabled, disableDeviceAlerts, enableDeviceAlerts, getDeviceStatus, playAlertSound, setAlertEnabled, subscribeAlertPreferences, testDeviceAlert, unlockAlertSound, type DeviceStatus } from "@/lib/notification-alerts";
import { Section } from "./section";

export function DeviceNotificationPreferences({ userId }: { userId: string }) {
  const sound = useSyncExternalStore(subscribeAlertPreferences, () => alertEnabled(userId, "sound"), () => false);
  const [status, setStatus] = useState<DeviceStatus | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    void getDeviceStatus().then((value) => {
      if (!current) return;
      setStatus(value);
      // Warm up the worker before the user's opt-in gesture, especially on iOS.
      if (value.publicKey && "serviceWorker" in navigator && "PushManager" in window) void activeWorker().catch(() => {});
      try { setAlertEnabled(userId, "device", value.enabled); } catch { /* storage unavailable */ }
    }).catch(() => { if (current) setMessage("Could not check device notification settings."); });
    return () => { current = false; };
  }, [userId]);

  async function changeSound(enabled: boolean) {
    try {
      if (enabled && !await unlockAlertSound()) { setMessage("Sound is unavailable in this browser."); return; }
      setAlertEnabled(userId, "sound", enabled);
      setMessage("");
      if (enabled) playAlertSound();
    } catch { setMessage("This browser could not save your preference."); }
  }

  async function changeDevice(enabled: boolean) {
    setBusy(true);
    try {
      if (enabled) {
        if (!status?.publicKey) throw new Error("Device push is not configured.");
        await enableDeviceAlerts(status.publicKey);
      } else await disableDeviceAlerts();
      setStatus((value) => value ? { ...value, enabled } : value);
      try { setAlertEnabled(userId, "device", enabled); } catch { /* server preference is authoritative */ }
      setMessage(enabled ? "Device notifications enabled for this signed-in browser." : "Device notifications disabled.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not update device alerts."); }
    finally { setBusy(false); }
  }

  async function testPush() {
    setBusy(true);
    try {
      await testDeviceAlert();
      setMessage("The push service accepted the test. Check your device notifications.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Test failed.");
      const next = await getDeviceStatus().catch(() => null);
      if (next) {
        setStatus(next);
        try { setAlertEnabled(userId, "device", next.enabled); } catch { /* storage unavailable */ }
      }
    }
    finally { setBusy(false); }
  }

  async function testSound() {
    const played = await unlockAlertSound() && playAlertSound();
    setMessage(played ? "Test sound played." : "Sound is unavailable in this browser.");
  }

  return (
    <Section id="device-notifications" title="Live notifications" description="Receive alerts for new activity on this device, even when TrackWise is closed where your browser supports Web Push. Email preferences are unchanged.">
      <div className="divide-y">
        <div className="flex items-start justify-between gap-4 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <Label htmlFor="alert-sound">TrackWise chime</Label>
            <p className="mt-0.5 text-[13px] text-muted-foreground">Play the soft signature TrackWise chime for new notifications, including comments. If device notifications are off, a minimized tab may also play it while the browser keeps it active. Closed-window alerts use the notification sound configured on your device.</p>
            <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void testSound()}>Preview chime</Button>
          </div>
          <Switch id="alert-sound" checked={sound} onCheckedChange={(checked) => void changeSound(checked)} />
        </div>
        <div className="flex items-start justify-between gap-4 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <Label htmlFor="alert-device">Device notifications</Label>
            <p className="mt-0.5 text-[13px] text-muted-foreground">Show system alerts with activity titles and short previews even with the TrackWise window closed, on supported browsers. Previews may be visible on your lock screen; use your device’s notification privacy settings to hide them. On Windows, allow browser notifications and keep Chrome or Edge running in the background. On iPhone or iPad (iOS 16.4+), first add TrackWise to the Home Screen.</p>
            {status && !status.publicKey ? <p className="mt-1 text-[13px] text-muted-foreground">Push is not configured on this deployment.</p> : null}
            {status?.enabled ? <Button type="button" variant="outline" size="sm" className="mt-2" disabled={busy} onClick={() => void testPush()}>Send test notification</Button> : null}
          </div>
          <Switch id="alert-device" checked={status?.enabled ?? false} disabled={busy || !status?.publicKey} onCheckedChange={(checked) => void changeDevice(checked)} />
        </div>
      </div>
      {message ? <p role="status" className="px-4 pb-3 text-[13px] text-muted-foreground sm:px-5">{message}</p> : null}
    </Section>
  );
}
