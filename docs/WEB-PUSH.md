# TrackWise Web Push — staging setup and device verification

## Enable on staging only

1. In the staging checkout, confirm DATABASE_URL / DATABASE_URL_DIRECT are the staging database, not production. Back it up using the existing runbook.
2. Apply the additive notification_push_subscriptions table with npm run db:push. This adds a session-linked subscription table and does not change existing notification data.
3. Generate a separate stable VAPID key pair for staging with node scripts/generate-web-push-keys.mjs. Store the output in staging's .env.local (do not commit or post it), and set WEB_PUSH_SUBJECT to a real operator mailto: address. Preserve the private key across redeployments.
4. Deploy the reviewed staging branch using the existing deployment process. The staging site must use HTTPS and BETTER_AUTH_URL must equal its public origin. Allow outbound HTTPS to browser push services.
5. Leave production configuration unchanged until staging review and explicit release approval.

If keys are missing or the table has not been applied, device push is shown as unavailable; existing inbox and email continue working. No notification text, task titles or body is sent in a lock-screen message; click opens the signed-in inbox. The open app still shows the specific task via its normal toast.

## Device acceptance checklist (not yet executed)

- Android Chrome: sign in, open Settings → Live notifications, enable Device notifications and accept the permission prompt. Press Send test notification; confirm OS notification and sound if permitted. Close the TrackWise tab (do not force-stop Chrome), generate an assignment from another account, verify delivery and tap to open inbox.
- iOS/iPadOS 16.4+: Safari → Share → Add to Home Screen, launch installed TrackWise, sign in, enable Device notifications by tapping the switch. Send a test, then background or close the app and generate a comment mention from another account. Verify delivery and notification tap.
- Desktop supported browser: verify permission denied, permission granted, test delivery, open-app notification count, foreground chime without push, and device toggle off.
- Multi-device: enable two signed-in devices, send one assignment and verify both receive it; sign out one and confirm it no longer receives newly generated notifications. Verify a removed workspace member receives no new workspace push. Test with separate accounts in staging only.
- Existing notification center, mark-read actions, email preferences, task approvals and comments must still behave normally.

## Limits

OS/browser permission, sound, network, battery and force-stop rules control actual delivery. The test endpoint confirms the push service accepted a message, not that a device displayed it. Push is best-effort after the existing notification transaction; the database inbox is authoritative. Transient network/provider 5xx failures receive one bounded retry; there is no durable retry queue yet. Expired/revoked sessions are excluded, and HTTP 404/410 subscriptions are deleted. If a subscription stops working, toggle it off/on to register again; rotating VAPID keys requires re-subscribing. Do not expose VAPID private keys or endpoint URLs in logs.
