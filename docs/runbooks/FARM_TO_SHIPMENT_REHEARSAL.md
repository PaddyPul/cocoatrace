# BetterTrade farm-to-shipment rehearsal

The package contains the upstream supplier workflow, shared tracing and shipment review on one branch. The two trading roles are **Supplier** and **Buyer**. Collection, processing, packing and production review are operational steps inside the supplier organisation. The app uses its existing team permissions for read and write access.

## Import once

In your existing BetterTrade repository, use the extracted Git bundle. The base is main commit `e930c511a3f0e7ed75e75845f495be520c2cea15`. This bundle already contains the two earlier tracing releases.

```powershell
$traceBundle = 'C:\Downloads\BetterTrade_Farm_To_Shipment.bundle'
git bundle verify $traceBundle
git fetch $traceBundle feat/farm-to-shipment
git switch -c feat/farm-to-shipment FETCH_HEAD
npm ci
```

## Start an isolated local rehearsal

Create the test database once. If you already have local PostgreSQL, use your own host, port and credentials. Keep the environment variables in the PowerShell session you use to start BetterTrade.

```powershell
docker compose up -d --wait postgres
docker compose exec postgres createdb -U cocoa cocoatrace_trace_test

$env:APP_ENV = 'development'
$env:WEB_URL = 'http://localhost:3000'
$env:DATABASE_URL = 'postgresql://cocoa:cocoa_dev@localhost:15433/cocoatrace_trace_test'
$env:JWT_SECRET = 'bettertrade-local-tracing-rehearsal-only-2026'

npm run db:migrate
npm run demo:trace:seed --workspace=api -- --upstream
npm run dev
```

Open [BetterTrade](http://localhost:3000). The seed prints fresh Supplier and Buyer logins with the local-only password. The upstream option creates accounts so you can test the normal workflow starting from a farm. Run the same command without `--upstream` to use the quick two-shipment scenario described in [Local tracing rehearsal](LOCAL_TRACING_REHEARSAL.md).

## Walk the normal workflow

1. Sign in as **Supplier**. Create a Kenyan farm and three plots. For the first test, give each plot a fictional latitude and longitude and an area below four hectares.
2. Open **Batches → Create Batch**. Create one harvest batch for each plot, weighing **80 kg**, **100 kg**, and **120 kg** respectively. Select its **Harvest plot** and use the same crop, such as coffee, on all three. Registering the harvest batch records the supplier’s available intake stock.
3. Open **Batches → Record production**. Select the three holdings. Enter a reference such as `KARATINA-MILL-01`, choose **Process**, set product code **090111**, enter **270 kg output** and **30 kg loss**, then create the processed batch. The event consumes the inputs and creates the output holding in the same transaction. Inputs already listed, reserved, committed or recalled cannot be consumed. The output appears in the existing Batches workflow.
4. Open the resulting batch and publish a listing for **270 kg**. The existing public-profile workflow can use the output batch separately according to its normal publishing requirements.
5. Sign in as **Buyer A**, find the listing and make a **120 kg** offer. As Supplier, accept it. Repeat with Buyer B using the listing continuation for the remaining stock. The standard deal, fee, payment and shipping workflows still apply.
6. As Supplier, open each Deal Room and select **Transport → Shipment origin evidence → Submit origin evidence → Use recorded production**. BetterTrade fills in the plot and physical movement history and allocates the contracted quantity. Add plot-specific evidence references and submit. For a real shipment these should point to supporting documents shared through the private evidence workflow. For polygon inputs, use the evidence JSON editor to provide plot geometry.
7. As each Buyer, review and accept your shipment’s evidence. Complete the applicable payment and dispatch checks through the normal trade workflow. Once dispatch is recorded, the Supplier can select a contributing plot and see its dispatched and reserved quantities by recipient.
8. To rehearse recall on synthetic material, open **plot recall review** from the Supplier’s trace view. Confirm that affected quantities include both shipments and the appropriate on-hand material.

## What the package covers

- This workflow models same-organisation production. A supplier can run collection, storage and processing with one account or with members of its existing team.
- Harvest batches are explicit, single-plot intakes for this production workflow. Use distinct harvest batches per plot before pooling the material. Legacy harvests without a plot link stay available through their original workflow and cannot be selected as traced inputs.
- Each event creates one output. To split or repack stock into several lots, record an output event for each measured quantity. The input quantities are consumed as each event is recorded.
- Independent processors, multi-company chain-of-custody recording, live regulatory filing, and automatic land-use verification are outside this local workflow. Existing trade roles and commercial controls still apply.

Run the PostgreSQL scenarios against a separate disposable test database:

```powershell
$env:TEST_DATABASE_URL = 'postgresql://cocoa:cocoa_dev@localhost:15433/cocoatrace_trace_ci_test'
npm run test:integration --workspace=api -- productionOrigin sharedOriginLineage shipmentPages
```

Create the CI database before running that command. The test harness recreates its public schema.
