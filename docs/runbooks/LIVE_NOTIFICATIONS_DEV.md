# Test live notifications in development

## Start BetterTrade

Use the same local database and test accounts you used for the production tracing pilot. From the repository root in PowerShell, after applying the patch:

```powershell
docker compose up -d postgres
npm run migrations:verify --workspace api
npm run db:migrate --workspace api
npm run dev
```

If the repository is a fresh checkout, install dependencies with `npm ci` first and create `.env` from `.env.example`. Keep `APP_ENV=development`, `DEMO_MODE=false`, `COOKIE_SECURE=false`, and the database URL pointed at your local PostgreSQL. The sample database listens on port 15433. Seed only a fresh disposable dev database with `npm run db:seed` if you need starter accounts. Use [http://localhost:3000](http://localhost:3000) for every test window so authentication cookies use the same hostname.

## Test buyer and supplier updates

1. Sign in as the buyer in a normal Chrome window and as the supplier in an incognito window or a separate profile. Use two separate cookie stores. Start with a fresh pending offer. Keep both windows visible.
2. On the buyer side, open **Notifications**. Open DevTools **Network**, filter for `notifications`, and look for `/api/notifications/stream`. A 200 stream that stays open or appears as Pending is expected. Its `ready` event means the database listener is active.
3. Accept the offer in the supplier window. The buyer should see the accepted-offer update and an unread-count change within a few seconds. The notice should open the right deal. Repeat with a buyer or supplier action that changes the next step.
4. Mark the notice as read. The badge should decrease. Open another tab for the same account and verify that marking it read propagates there. An unrelated account should receive no change event for that offer.
5. Leave the inbox open for one minute without making changes. After the initial read settles, look for an open stream and no repeating notification-page or summary fetches. The app runs one five-minute reconciliation to cover deadlines and interrupted delivery.
6. Turn the buyer tab offline while the supplier completes another action, then turn it back online. After the stream reconnects, the inbox should catch up. Switching back to a previously hidden tab also refreshes the current state.

An accepted offer can replace an earlier unread notice, so the count may stay the same even though the inbox changed. Use the notice title and deal link to confirm the new state. For cross-party testing, keep the buyer tab visible or use a second screen. A hidden tab releases its stream and catches up when you come back.

## Capture admin email locally

Start Mailpit in Docker. Both ports below bind to your machine only.

```powershell
docker run -d --name bettertrade-mailpit -p 127.0.0.1:8025:8025 -p 127.0.0.1:1025:1025 -e MP_SMTP_AUTH_ACCEPT_ANY=true -e MP_SMTP_AUTH_ALLOW_INSECURE=true axllent/mailpit:latest
```

Merge these settings into the root `.env` and restart the local API.

```dotenv
APP_ENV=development
DEMO_MODE=false
PUBLIC_WEB_URL=http://localhost:3000
EMAIL_DRIVER=smtp
EMAIL_FROM=identity@cocoatrace.test
SMTP_HOST=127.0.0.1
SMTP_PORT=1025
SMTP_USER=local-test
SMTP_PASSWORD=local-test
SMTP_SECURE=false
SMTP_REQUIRE_TLS=false
IDENTITY_EMAIL_ENABLED=true
ADMIN_TASK_EMAIL_ENABLED=true
ADMIN_TASK_EMAIL_RECIPIENTS=review-copy@example.test
```

Identity signup verification requires a dedicated `INVITATION_DELIVERY_KEY`. Keep the current key if one is set. In a fresh dev installation, generate a key with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` and paste it into that setting. Keep it out of Git.

1. Open [Mailpit](http://localhost:8025). Submit a new access application and click its applicant verification link in Mailpit. The application should enter **Pending review**. Within about a minute, look for **Registration awaiting approval** addressed separately to the active platform admin and the test copy address.
2. In a test deal with a payable platform fee, submit a payment reference as the paying party. Look for **Platform fee awaiting confirmation** addressed to the same recipients. Open its link as an admin and confirm it goes to the deal's fee page.
3. Check that successful delivery does not repeat on the next worker cycle. An admin who opens a task link while signed out should return to the task after signing in. Normal role and passkey checks still apply.

Mailpit captures messages locally. Existing pending registrations and payment submissions are eligible when you enable the worker, so run these steps against a dev database.

## Automated checks

With the dev web server running, launch the focused browser suite in a second PowerShell:

```powershell
npx playwright install chromium
$env:COCOATRACE_BROWSER_BASE_URL = 'http://localhost:3000'
npm run test:browser -- e2e/notifications.spec.ts
npm run test --workspace api -- src/modules/operations/adminTaskEmail.test.ts src/modules/notifications
npm run typecheck
```
