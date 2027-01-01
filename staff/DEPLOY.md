# Owner / Staff backend deploy notes

Do **not** paste the whole repo `staff/Code.gs` over the live Apps Script project. Production has extra actions that the repo file does not fully contain.

Merge `staff/LIVE-BACKEND-PATCH.gs` into the live project, then add the `doPost` cases listed at the bottom of that file. Also merge the matching login, `changePassword`, role, cache, and session changes from repo `staff/Code.gs` if those live functions still use the old date gate, skip the current-password check, or treat a blank role as QA Labeler.

## Flip maintenance (leave ON until signed-in tests pass)

Maintenance stays ON in this release. Testers can still log in. Julius, Irizze, Maica/Jamaica, and Mimipot stay blocked while the switch is on. January 4, 2027 00:00 Asia/Manila is only a fallback auto-lift.

### Edward workspace
1. Open the Edward Apps Script project.
2. Project Settings → Script properties.
3. Set `MAINTENANCE_ON` to `false` to open staff dashboards, or `true` to keep maintenance on.
4. Optional: Owner dashboard → Staff Roles → **Open staff dashboards**.
5. Also set `staff/maintenance.json` → `"MAINTENANCE_ON": false` and wait for GitHub Pages to refresh, so the page banner matches if the backend is slow.

### REM workspace
1. First restore REM web-app access. The REM deployment currently returns HTTP 403 Access Denied. Only the REM Google account owner can fix that. Do not work around it.
2. After access is restored, repeat the same Script Property steps on the REM Apps Script project.
3. Optional: sign in as REM Owner and use the same dashboard switch.

## Password reset (final method)

Forgot password still emails a 6-digit code. The code expires in 15 minutes and is rate-limited. Change password inside the dashboard requires the current password. Passwords are stored only as salted hashes.

## Welcome emails

Run `sendWelcomeEmails(true)` first. That dry run logs staff names only and sends nothing. Do not run `sendWelcomeEmails(false)` until Edward asks.
