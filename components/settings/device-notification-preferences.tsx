"use client";

import { useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { alertEnabled, enableDeviceAlerts, playAlertSound, setAlertEnabled, subscribeAlertPreferences, unlockAlertSound } from "@/lib/notification-alerts";
import { Section } from "./section";

export function DeviceNotificationPreferences({ userId }: { userId: string }) {
  const sound = useSyncExternalStore(subscribeAlertPreferences, () => alertEnabled(userId, "sound"), () => false);
  const device = useSyncExternalStore(subscribeAlertPreferences, () => alertEnabled(userId, "device"), () => false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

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
      if (enabled && !await enableDeviceAlerts()) {
        setMessage("Browser notifications are unavailable or permission was denied. Check your browser settings.");
        return;
      }
      setAlertEnabled(userId, "device", enabled);
      setMessage(enabled ? "Device alerts enabled while TrackWise remains open." : "");
    } catch { setMessage("Could not enable device alerts. Check your browser settings and try again."); }
    finally { setBusy(false); }
  }

  async function testSound() {
    const played = await unlockAlertSound() && playAlertSound();
    setMessage(played ? "Test sound played." : "Sound is unavailable in this browser.");
  }

  return (
    <Section id="device-notifications" title="Live notifications" description="Receive alerts for new activity while TrackWise is open. These settings apply to this browser and do not change email notifications.">
      <div className="divide-y">
        <div className="flex items-start justify-between gap-4 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <Label htmlFor="alert-sound">Notification sound</Label>
            <p className="mt-0.5 text-[13px] text-muted-foreground">Play a short chime for new notifications. Your browser may require a tap after reopening TrackWise.</p>
            <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void testSound()}>Test sound</Button>
          </div>
          <Switch id="alert-sound" checked={sound} onCheckedChange={(checked) => void changeSound(checked)} />
        </div>
        <div className="flex items-start justify-between gap-4 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <Label htmlFor="alert-device">Device notifications</Label>
            <p className="mt-0.5 text-[13px] text-muted-foreground">Show system alerts when TrackWise is in the background. Requires browser permission. Closed-app delivery is not supported yet.</p>
          </div>
          <Switch id="alert-device" checked={device} disabled={busy} onCheckedChange={(checked) => void changeDevice(checked)} />
        </div>
      </div>
      {message ? <p role="status" className="px-4 pb-3 text-[13px] text-muted-foreground sm:px-5">{message}</p> : null}
    </Section>
  );
}
