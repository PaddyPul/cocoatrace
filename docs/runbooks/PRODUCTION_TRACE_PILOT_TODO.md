# Production and tracing pilot to-do

## Harvest entry

- [x] Add farm, field plot, crop and activity filters above Batches. Apply them across pages.
- [x] Sort batches by recorded date or weight across pages.
- [ ] Review the same controls across other record tables with substantial lists.

## Production

- [x] Give an existing recipe one action to choose lots. After saving a new recipe, open its ingredient step.
- [x] Let several holdings supply one ingredient. Show recipe targets and let the operator enter a smaller planned total.
- [x] Keep the exact lot and quantity in the draft and review. Block out-of-stock quantities, recipe mismatches and unbalanced output.
- [x] Add examples to text fields and separate the weight per pack from its unit.

## Trace & recall

- [x] Add a visible batch list with batch type filters and search by product, reference, farm or plot.
- [x] Open Trace & recall directly from a released batch.
- [ ] Rehearse source-to-buyer tracing after platform admin fee confirmation is available.

## Ginger–Cinnamon Tea replay

Use only mock stock in the development environment. Check available stock before recording another run.

1. Pick the Ginger–Cinnamon Tea recipe with 10 kg ginger and 2 kg cinnamon.
2. For a 12 kg batch, use 10 kg Ginger A and 2 kg Cinnamon A. Enter 13 kg output with zero loss and confirm Save batch is disabled. Correct output to 12 kg and save.
3. For a separate 6 kg batch, enter a 6 kg planned ingredient weight. Use 5 kg Ginger B and 1 kg Cinnamon A. Confirm the review names Ginger B, then save 6 kg output with zero loss.
4. To check multiple plots in a single batch, use two ginger lots totalling 5 kg plus 1 kg cinnamon for a separate 6 kg run, if stock allows.
5. On release, enter the weight of one pack and pick its unit. Use 12 and kg only if the entire first batch is one 12 kg pack.
6. In Trace & recall, open the finished lot and choose **Where did it come from?** Check lot, plot and weight for each ingredient.
7. Search for Ginger B or its field plot, select that harvest and choose **Where did it go?** Check the linked production batches. Buyer delivery can be verified once a dispatch is recorded.
