# BetterTrade mixed-ingredient rehearsal

This package includes the earlier farm-to-shipment workflow and shared tracing. Use this bundle once if you have not applied the earlier bundles. Both Buyer and Supplier remain the trading roles.

## Import and start

From your BetterTrade checkout, fetch the branch from the extracted bundle. The bundle requires main commit `e930c511a3f0e7ed75e75845f495be520c2cea15`.

```powershell
$btBundle = 'C:\Downloads\BetterTrade_Mixed_Ingredients.bundle'
git bundle verify $btBundle
git fetch $btBundle feat/mixed-ingredient-production
git switch -c feat/mixed-ingredient-production FETCH_HEAD
npm ci
```

Use the [farm-to-shipment guide](FARM_TO_SHIPMENT_REHEARSAL.md) to configure a disposable local PostgreSQL database. Then run:

```powershell
npm run db:migrate
npm run demo:trace:seed --workspace=api -- --upstream
npm run dev
```

The seed creates local accounts without creating inventory. The browser and data remain local.

## Produce, release, and trade a synthetic lot

1. As Supplier, open **Batches → Record production → Receive supplier ingredient**. Receive **80 kg Cocoa preparation** with supplier lot **C-021** and no declared allergens for this synthetic receipt. Supply the attached synthetic cocoa plot JSON and leave plot evidence required. Use **GH** as the origin country.
2. Receive **20 kg Walnut pieces**, lot **W-074**, origin **US**, and enter **Walnut** in declared allergens. For this fixture, clear the plot-evidence requirement. Assign distinct supplier evidence references. The plot setting is based on the responsible operator's assessment, and changing it has no regulatory effect.
3. Select **Create product specification**. Enter product **CW-01**, recipe version **1**, name **Cocoa–Walnut Blend**, product code **1806** for this fixture, and market **Synthetic test**. Enter **Cocoa preparation, Walnut pieces** in label order, recipe weights **80, 20** in kg, and allergen **Walnut**. The weights represent recipe proportions. Use the finished product classification confirmed for any real product.
4. Select that specification, add the two holdings, enter production reference **RUN-001**, and record **100 kg output** and **0 kg loss**. BetterTrade checks the recipe proportions and actual allergen declarations before consuming stock and creating the finished lot.
5. On the finished batch, record label **LBL-01**, product reference **CW-01**, package reference **PACK-01**, pack size **1 kg**, and a synthetic review note. Enter the actual label ingredients in order. First leave allergens blank and confirm release is rejected. Then enter **Walnut** and release the batch. The marketplace and public profile publication reject an unreleased lot.
6. Use the normal marketplace to sell **60 kg** to one buyer and **25 kg** to another. In each Deal Room, choose **Use recorded production** and submit the evidence. The buyer sees the product, ingredients, declared allergens, and released label. Complete ordinary payment, fee and dispatch checks through the existing workflow.
7. In **Recall Center**, investigate or activate a synthetic recall on the walnut intake's material lot. Use the intake batch or lot identifier to find it. Check that the recall identifies **85 kg shipped to two buyers** and that **15 kg** remains available in the finished batch's holdings before recall. Affected stock is blocked after recall activation.

## Automated check

Point `TEST_DATABASE_URL` at a separate disposable PostgreSQL database containing a standalone `test` segment in its name. The test recreates that database's public schema. The synthetic test prepares approved fee and payment state before calling the real dispatch endpoint.

```powershell
npm run test:integration --workspace=api -- mixedIngredientProduction productionOrigin sharedOriginLineage shipmentPages
```

## Scope

The release covers one finished output and one packaging/label release record per batch. It verifies measured proportions, declared allergens, and the recorded label against the immutable product specification. It does not infer unintended cross-contact, verify the physical package, or file a compliance declaration. Multiple simultaneous outputs, by-product inventory and batch relabel/re-release require additional workflows.
