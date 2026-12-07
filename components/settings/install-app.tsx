"use client";

import { useState } from "react";
import { Section } from "@/components/settings/section";
import { useInstallApp } from "@/components/pwa/install-provider";
import { Button } from "@/components/ui/button";
import { APP_NAME } from "@/lib/constants";

export function InstallApp() {
  const { canPrompt, installed, busy, requestInstall } = useInstallApp();
  const [showHelp, setShowHelp] = useState(false);

  return (
    <Section id="install-app" title={`Install ${APP_NAME}`} description="Open your workspace directly from your home screen or desktop.">
      <div className="grid gap-3 px-4 py-4 sm:px-5">
        {installed ? (
          <p role="status" className="text-base text-muted-foreground">The app is installed or already running in its own window.</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {canPrompt || busy ? (
                <Button type="button" disabled={busy} onClick={async () => {
                  const accepted = await requestInstall();
                  if (!accepted) setShowHelp(true);
                }}>{busy ? "Installing…" : "Install app"}</Button>
              ) : null}
              {canPrompt || busy ? (
                <Button type="button" variant="outline" aria-expanded={showHelp} onClick={() => setShowHelp(v => !v)}>
                  {showHelp ? "Hide installation instructions" : "Installation instructions"}
                </Button>
              ) : null}
            </div>
            {showHelp || (!canPrompt && !busy) ? (
              <div className="grid gap-2 text-sm text-muted-foreground">
                <p><strong>Android:</strong> In Chrome, open the browser menu, then choose Install app or Add to Home screen.</p>
                <p><strong>iPhone or iPad:</strong> In Safari, tap Share, then Add to Home Screen. Enable Open as Web App if offered.</p>
                <p><strong>Computer:</strong> In Chrome or Edge, use the install icon in the address bar or the browser’s Apps menu. On supported Macs, use Safari’s File → Add to Dock.</p>
                <p>Installation options vary by browser. If unavailable, open this website in a supported browser. An internet connection is required to use workspace features.</p>
              </div>
            ) : null}
          </>
        )}
      </div>
    </Section>
  );
}
