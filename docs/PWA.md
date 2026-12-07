# Installing Trackwise

Open the HTTPS deployment in a supported browser, sign in, and go to Settings → Profile → Install Trackwise. Use the native Install app button when available; otherwise follow the platform instructions.

- Android Chrome: Install app or Add to Home screen.
- iPhone/iPad Safari: Share → Add to Home Screen (enable Open as Web App if offered).
- Desktop Chrome/Edge: address-bar installation icon or browser Apps menu.
- macOS Safari (supported versions): File → Add to Dock.

The installed app launches the same origin and root route, which already redirects signed-in users to /home. Authentication and permissions remain server-enforced. No database changes, dependencies, APK or store account are required.

This change deliberately does not register a service worker or cache private workspace data. It supports online installation, not offline task editing or background push notifications. Browser support and cookie/session sharing vary by platform.

## Staging acceptance checklist

- Open /manifest.webmanifest and verify name, start URL, scope, standalone display and icon responses.
- Confirm installation in Android Chrome and desktop Chrome/Edge.
- Confirm Safari Add to Home Screen on iOS and Add to Dock on supported macOS.
- Launch using the installed icon while signed in and signed out; check correct redirects and existing access controls.
- Verify normal task editing, project navigation, theme, sign-out and notifications still work.
- Cancel the native prompt and verify the instructions remain accessible. Reopen in standalone mode and confirm the install action is hidden.
- Confirm staging and production stay separate by origin. Test updates by relaunching the app online.
