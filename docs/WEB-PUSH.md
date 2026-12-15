# TrackWise Web Push — staging setup and device verification

## One-time guarded helper (VPS operator)

The deployment SSH key is deliberately restricted to the deploy gate; it cannot run setup commands. An authorised VPS operator should run these from the **existing staging checkout** (with npm dependencies installed), replacing the production directory and contact with real values. No secret values are printed.

```bash
git fetch origin feature/live-notification-alerts
git show origin/feature/live-notification-alerts:scripts/setup-staging-web-push.mjs | node --input-type=module - --production-dir /actual/production/checkout --subject mailto:operator@example.com
npm run db:backup
git show origin/feature/live-notification-alerts:scripts/setup-staging-web-push.mjs | node --input-type=module - --production-dir /actual/production/checkout --subject mailto:operator@example.com --apply
```

The preflight compares the staging and production checkout branches, remote, HTTPS origins, database targets and existing keys. The operator must independently confirm the database identity and review the backup before applying. The helper creates only the additive table and appends missing VAPID configuration to the staging secret file; it does not change production, merge or deploy. If you use the helper, the equivalent table creation and key generation in the manual steps below are already done. After green CI and required approval, squash-merge PR #48 into staging; the existing staging deployment workflow runs automatically.

## Enable on staging only

1. In the staging checkout, confirm DATABASE_URL / DATABASE_URL_DIRECT are the staging database, not production. Back it up using the existing runbook.
2. Apply the additive notification_push_subscriptions table with npm run db:push. This adds a session-linked subscription table and does not change existing notification data.
3. Generate a separate stable VAPID key pair for staging with node scripts/generate-web-push-keys.mjs. Store the output in staging's .env.local (do not commit or post it), and set WEB_PUSH_SUBJECT to a real operator mailto: address. Preserve the private key across redeployments.
4. Deploy the reviewed staging branch using the existing deployment process. The staging site must use HTTPS and BETTER_AUTH_URL must equal its public origin. Allow outbound HTTPS to browser push services.
5. Leave production configuration unchanged until staging review and explicit release approval.

If keys are missing or the table has not been applied, device push is shown as unavailable; existing inbox and email continue working. The encrypted push payload still contains only an opaque notification ID. The worker fetches the title, a short body preview and a same-site destination using the current signed-in session; the API checks the recipient and current workspace membership. If the preview is unavailable, the generic alert and inbox link remain. Device alerts may reveal task names or comment excerpts on the lock screen; users can hide previews using OS notification privacy settings. The open app shows titles and short descriptions as well.

## Device acceptance checklist (not yet executed)

- Android Chrome: sign in, open Settings → Live notifications, enable Device notifications and accept the permission prompt. Press Send test notification; confirm OS notification and sound if permitted. Close the TrackWise tab (do not force-stop Chrome), generate an assignment from another account, verify title/body and tap to open the relevant item.
- iOS/iPadOS 16.4+: Safari → Share → Add to Home Screen, launch installed TrackWise, sign in, enable Device notifications by tapping the switch. Send a test, then background or close the app and generate a comment mention from another account. Verify delivery and notification tap.
- Windows desktop (Edge and Chrome, separately): install TrackWise as a web app if desired, sign in, enable both TrackWise chime and Device notifications, and allow Windows notifications for the relevant app/browser. Test the signature sound and send a device test. From a second account post a comment, mention the recipient, and assign a task with the recipient window (1) visible, (2) minimized, (3) closed with the browser still running, and (4) with the browser's last window closed. Record each delivery and whether the OS plays a sound. Repeat after disabling push, then after signing out. Check Focus/Do not disturb, browser background settings and Windows volume. Do not treat provider acceptance as delivery.
- Multi-device: enable two signed-in devices, send one assignment and verify both receive it; sign out one and confirm it no longer receives newly generated notifications. Verify a removed workspace member receives no new workspace push. Test with separate accounts in staging only.
- Existing notification center, mark-read actions, email preferences, task approvals and comments must still behave normally.

## Signature chime and closed-window desktop sound

The open app plays an original, soft three-note TrackWise motif (about 0.7 seconds) with a short cooldown to coalesce bursts. It applies to all eligible incoming notification types, including comments and mentions. The sound preference is independent from the device push preference. With both enabled, a foreground notification may produce both the app chime and the system sound; this must be checked on real devices.

Closed-window delivery uses the existing push-only service worker and the native system notification center. It does not require a TrackWise tab to stay open, but the browser/OS must support background delivery. The standard Web Notifications API does not expose a portable custom sound field, and service workers cannot play Web Audio. Installing the PWA alone does not change that. For the exact TrackWise chime with every window closed, a separately installed native desktop/tray companion with an explicit background-running preference, authenticated notification delivery and sign-out/revocation handling would be required. No such companion is shipped in this PR.

## Limits

OS/browser permission, sound, network, battery and force-stop rules control actual delivery. The test endpoint confirms the push service accepted a message, not that a device displayed it. Push is best-effort after the existing notification transaction; the database inbox is authoritative. Transient network/provider 5xx failures receive one bounded retry; there is no durable retry queue yet. Expired/revoked sessions are excluded, and HTTP 404/410 subscriptions are deleted. If a subscription stops working, toggle it off/on to register again; rotating VAPID keys requires re-subscribing. Do not expose VAPID private keys or endpoint URLs in logs.

## Signature chime and Windows desktop acceptance

- Open TrackWise Settings > Live notifications > TrackWise chime > Preview chime. The branded sound is a soft three-note motif, approximately 0.7 seconds, with a short burst cooldown. Comments and mentions use the same notification pipeline as assignments.
- Test from a second staging account: add a comment to a task assigned to the first account, then repeat for a mention and an assignment. Confirm one in-app chime for an isolated alert, and no repetitive chime during a burst.
- With device notifications disabled, minimize the TrackWise window and repeat; the branded chime can play only if the browser keeps the page and audio active. Browser throttling and autoplay restrictions still apply.
- For a closed TrackWise window on Windows, enable Device notifications and Windows notification permissions for the browser or installed PWA. In Chrome or Edge, enable background operation if available, and verify the browser process stays running. Close the TrackWise window, send a comment from a different account, verify the system toast and sound, and click it to reopen the relevant item. Repeat with every browser window closed but the browser process still running.
- Standard Web Push does not support a custom sound file in a service worker. Closed-window alerts use the operating system sound, and a completely terminated Windows browser may not receive push. A separately installed, opt-in native desktop tray companion would be required for a branded chime after the web window closes without relying on the browser. Such a companion is not implemented here.
- Check for duplicate audible alerts with both toggles enabled while the app is visible; system and app audio can both play. Do not claim device verification until actually tested.

## Contextual preview acceptance

- Verify assignment, comment, mention, approval and status-change alerts show the existing notification title and available body, and the tap opens the relevant item. Test foreground, minimized and closed-window delivery.
- Test two accounts and a removed workspace member: another recipient's notification ID must return 404, and a signed-out session must return 401. Preview requests are not cached.
- Simulate offline/failed preview fetch and malformed payload; verify the generic alert and inbox destination still work. Verify test notifications remain identifiable and check OS lock-screen privacy settings.
