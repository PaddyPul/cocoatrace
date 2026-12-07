# Shipment origin evidence

BetterTrade’s Deal Room supports private shipment origin evidence. For the current shared ledger and two-shipment workflow, see [Local tracing rehearsal](LOCAL_TRACING_REHEARSAL.md). It is based on BetterTrade main commit `e930c511a3f0e7ed75e75845f495be520c2cea15`.

## Apply and run locally

From your existing BetterTrade checkout, fetch the branch from the Git bundle and check it out as a new local branch. The bundle requires the main commit above to be present.

```powershell
git bundle verify C:\Downloads\BetterTrade_Shipment_Origin_Evidence.bundle
git fetch C:\Downloads\BetterTrade_Shipment_Origin_Evidence.bundle feat/shipment-origin-evidence
git switch -c feat/shipment-origin-evidence FETCH_HEAD
npm ci
npm run db:migrate
npm run dev
```

Run the migration against your configured local BetterTrade PostgreSQL database. Migration 055 adds the evidence revision table. Exercise the two-party workflow on staging before opening it to customers.

## Rehearse the 240 kg Karatina shipment

1. Create or accept a **240 kg** trade and arrange its shipment using the existing workflow. Open **Deal Room → Transport → Shipment origin evidence** as the supplier.
2. Import and submit [karatina-unresolved.json](../../api/test/fixtures/origin-evidence/karatina-unresolved.json). It represents 300 kg across three receipt lines, 30 kg processing loss, 270 kg output and 240 kg allocated, with 30 kg of output outside the shipment. One receipt has no identified plot.
3. Open the same Deal Room as the buyer. Confirm that the missing source is visible and acceptance is disabled. Use **Request changes** and enter a reason.
4. Try recording an otherwise permissible dispatch milestone. The API returns `ORIGIN_EVIDENCE_HOLD` for a shipment with an unresolved or unaccepted current revision.
5. As supplier, upload [karatina-corrected.json](../../api/test/fixtures/origin-evidence/karatina-corrected.json). As buyer, review the three contributing plots and accept revision 2. Download the JSON evidence pack and plot GeoJSON. The existing transport, recall and payment requirements continue to govern dispatch.
6. On a new shipment, reuse the plot list, record new receipt and movement references, and allocate only the new shipment's quantities. The example references and coordinates are synthetic.

## Prepare an import from existing records

Export plot records to CSV, export spatial data as a GeoJSON FeatureCollection, and export this shipment's physical receipts, processing and allocations as JSON. The [preparation script](../../scripts/prepare-shipment-origin-evidence.py) joins these files locally without a third-party service. Name the exports `plots.csv`, `plots.geojson`, and `movements.json`. Run the script from that directory using its full path. It creates `shipment-evidence.json` and refuses to overwrite an existing file.

```powershell
python /path/to/cocoatrace/scripts/prepare-shipment-origin-evidence.py
```

CSV columns are `id,producer,country,hectares,locationEvidence,landUseEvidence,legalityEvidence`. Put the matching CSV ID in each GeoJSON Feature's `properties.plotId`. Use two-letter country codes and Point or Polygon geometries. A known plot with missing geometry can be imported for review.

The movements file takes `productCode`, `productionPeriod`, `activities` and `allocations` from the sample. Use integer grams and order events by dependency. A processing event consumes prior lot quantities and declares its output and loss. A split can be recorded as a processing event with zero loss. For a mixed lot, BetterTrade carries every contributing plot into each allocation drawn from it. Source evidence fields are document references. Keep files in the existing private trade-document workflow and ensure the buyer can open the referenced records.

## Operational boundaries

- The first supplier submission opts the shipment into the origin-evidence dispatch gate. Buyer acceptance applies to a single revision. A later submission requires a new decision. The legacy shipment path has no origin requirement to infer.
- The shared ledger reserves the supplier’s registered origin lots across shipments and feeds dispatch into the recall graph. The evidence remains a shipment snapshot under buyer review. Check the physical allocation and supporting records before approval; regulatory applicability and land-use verification remain operator tasks.
- Quantity validation expects the shipment to cover the contract quantity. The UI shows the latest 25 revision summaries. The API has its existing 100 KiB JSON request limit. This release targets single-shipment onboarding with existing customer data.
- Evidence sharing is limited to the two shipment parties through existing permissions. Points and documents should be shared only under the agreement with those parties.
- The JSON and GeoJSON exports support importer review and manual entry in TRACES. The importer can record the issued reference in the existing contract compliance field. Live TRACES filing, official lookup, Simplified Declaration workflows, production credentials and regulatory acceptance testing are outside this release. Check current EU requirements with the responsible operator before relying on the output for a live shipment.

## Verification commands

```powershell
npm run typecheck
npm test --workspace=api -- originEvidence transportWorkflow migrationIntegrity
npm run check:authorization
npm run build --workspace=web
npm run check:web-budget
```

For the PostgreSQL integration test, set `TEST_DATABASE_URL` to a disposable PostgreSQL database with a standalone `test` segment in its name and run:

```powershell
npm run test:integration --workspace=api -- shipmentPages
```

The test recreates the disposable database schema. It exercises both organisations, unrelated-organisation denial, unresolved origin holds, stale and concurrent updates, version-specific approval, and dispatch gate reactivation on correction.
