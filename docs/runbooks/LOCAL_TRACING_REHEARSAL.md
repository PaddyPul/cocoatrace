# Local tracing rehearsal

Use this rehearsal to test BetterTrade’s shared coffee lineage on your own computer before pushing any code. The seed command creates a supplier, three buyers and three draft shipment workspaces. It makes a fresh set each time and prints their logins and Deal Room paths.

## Import the bundle

From your existing BetterTrade checkout, point Git at the extracted bundle. The bundle is based on main commit `e930c511a3f0e7ed75e75845f495be520c2cea15` and includes both the shipment evidence release and the shared tracing update.

```powershell
$traceBundle = 'C:\Downloads\BetterTrade_Shared_Tracing.bundle'
git bundle verify $traceBundle
git fetch $traceBundle feat/shared-origin-tracing
git switch -c feat/shared-origin-tracing FETCH_HEAD
```

## Start the dev rehearsal

From the repository root, install dependencies and start local PostgreSQL. If you use BetterTrade’s Compose database, the service is `postgres`.

```powershell
npm ci
docker compose up -d --wait postgres
docker compose exec postgres createdb -U cocoa cocoatrace_trace_test
```

Create the database once. If you already have a disposable local database with a standalone `test` segment in its name, use that database instead. Update the credentials and port below for your own local PostgreSQL setup. Keep these variables in the PowerShell window you use to run the app.

```powershell
$env:APP_ENV = 'development'
$env:WEB_URL = 'http://localhost:3000'
$env:DATABASE_URL = 'postgresql://cocoa:cocoa_dev@localhost:15433/cocoatrace_trace_test'
$env:JWT_SECRET = 'bettertrade-local-tracing-rehearsal-only-2026'
npm run db:migrate
npm run demo:trace:seed --workspace=api
npm run dev
```

Open [BetterTrade local dev](http://localhost:3000). Use separate browser profiles or switch accounts between operations. The seed output gives each buyer’s URL and the local-only password. The app migration adds the shared origin ledger and indexes. Nothing is pushed or deployed by these commands.

## Trace two shipments and recall a shared plot

Use the fixture files from `api/test/fixtures/origin-evidence` or the root of the release ZIP.

1. **Reserve the shared lot.** Sign in as the supplier and open the first **120 kg** Deal Room, then the second. In each, use **Transport → Shipment origin evidence** to import and submit `karatina-split.json`. The same three receipts supply **300 kg**, processing records **30 kg loss**, and the shared output is **270 kg**. Each shipment reserves **120 kg**.
2. **Check for overbooking.** In the third Deal Room, import `karatina-overbook.json` and try to reserve **40 kg**. BetterTrade rejects it because just **30 kg** is unreserved.
3. **Check shared corrections.** Sign in to either buyer account and accept its evidence. As supplier, copy the other shipment’s revision into a draft, change Plot C’s `locationEvidence` field and submit. The first shipment now shows its prior Plot C evidence as stale. Copy that shipment’s revision with the current shared plots and submit it. As each buyer, accept the latest revision.
4. **Dispatch both shipments.** Sign in as supplier, open each shipment’s transport workspace and record **Loaded** for the FOB shipment. The local fixture has agreed after-delivery payment terms. The actual dispatch gate and membership rules still run.
5. **Trace the plot forward.** From either supplier Deal Room, select plot **C** in **Trace a contributing plot**. Verify both buyers appear with **120 kg dispatched** apiece, and **30 kg** remains in recorded stock. The importer can use its own shipment evidence or its shipment-specific package lot in **Recall Center** to trace back.
6. **Activate a plot recall.** From the supplier’s plot impact panel, open **plot recall review** and provide a unique test reference, reason and instructions. Activate the recall. Both buyers should be in the impact. Any later gated dispatch of this plot’s material is blocked. Use the recall workflow to manage the incident.

To repeat, run the seed command again. New organisation IDs keep the new scenario separate from previous rehearsals.

## Run the automated rehearsal

Use a **separate disposable database** or a separate PowerShell window. The integration harness recreates the named database’s public schema, including all existing local demo trades in it.

```powershell
docker compose exec postgres createdb -U cocoa cocoatrace_trace_ci_test
$env:TEST_DATABASE_URL = 'postgresql://cocoa:cocoa_dev@localhost:15433/cocoatrace_trace_ci_test'
npm run test:integration --workspace=api -- sharedOriginLineage shipmentPages
npm run typecheck
npm run check:authorization
npm run build --workspace=web
```

## Data boundaries

Use the same supplier-scoped plot ID, receipt reference and lot ID when referring to the same source or physical event. Physical event identities and quantities become immutable in the shared ledger. An identified receipt source cannot be silently reassigned. Correct plot evidence is versioned and stale shipment approvals are flagged. Dispatched allocations stay fixed and older evidence revisions remain in the shipment history.

The origin ledger tracks material entered through the new workflow. Legacy undocumented inventory and already dispatched shipments without shared origin links retain their existing trace path. For older origin-evidence drafts, resubmit before dispatch to enroll the snapshot. Mixed lots remain conservatively in scope when a contributing plot is recalled. Nominal affected quantity describes whole allocated material, including its unaffected ingredients. The workflow does not independently establish physical or regulatory truth.
