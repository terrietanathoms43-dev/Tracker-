"use client";

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

const InstallContext = createContext<{
  canPrompt: boolean;
  installed: boolean;
  busy: boolean;
  requestInstall: () => Promise<boolean>;
}>({ canPrompt: false, installed: false, busy: false, requestInstall: async () => false });

function standalone() {
  return window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function subscribeStandalone(callback: () => void) {
  const query = window.matchMedia("(display-mode: standalone)");
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

export function InstallProvider({ children }: { children: ReactNode }) {
  const [promptEvent, setPromptEvent] = useState<InstallPromptEvent | null>(null);
  const [installedThisSession, setInstalledThisSession] = useState(false);
  const [busy, setBusy] = useState(false);
  const runningStandalone = useSyncExternalStore(subscribeStandalone, standalone, () => false);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      // Keep the browser's own install UI available as well as the Settings action.
      setPromptEvent(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setPromptEvent(null);
      setInstalledThisSession(true);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  async function requestInstall() {
    if (!promptEvent || busy) return false;
    setBusy(true);
    setPromptEvent(null); // A native prompt can only be used once.
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice.outcome === "accepted") setInstalledThisSession(true);
      return choice.outcome === "accepted";
    } catch {
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <InstallContext.Provider value={{
      canPrompt: promptEvent !== null,
      installed: runningStandalone || installedThisSession,
      busy,
      requestInstall,
    }}>
      {children}
    </InstallContext.Provider>
  );
}

export function useInstallApp() {
  return useContext(InstallContext);
}
