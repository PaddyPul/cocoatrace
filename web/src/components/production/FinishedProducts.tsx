import { Link } from 'react-router-dom';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../../api/http';
import { farms, type FarmPlot } from '../../api/sources';
import FarmPicker from '../catalog/FarmPicker';

export const list = (value: string) =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
const asGrams = (value: string) =>
  /^\d+(\.\d{1,3})?$/.test(value) ? Math.round(Number(value) * 1000) : Number.NaN;
export type Spec = {
  productRef: string;
  version: string;
  name: string;
  productCode: string;
  market: string;
  ingredients: string[];
  ingredientGrams: number[];
  allergens: string[];
};
export type SpecChoice = { id: string; specification: Spec };
type FinishedRecord = {
  specification: Spec;
  released_at: string | null;
  packing: { labelVersion: string } | null;
};

function isFinishedRecord(value: unknown): value is FinishedRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Partial<FinishedRecord>;
  return Boolean(
    candidate.specification &&
      typeof candidate.specification.name === 'string' &&
      typeof candidate.specification.productRef === 'string' &&
      typeof candidate.specification.version === 'string' &&
      Array.isArray(candidate.specification.ingredients) &&
      Array.isArray(candidate.specification.allergens) &&
      (candidate.released_at === null || typeof candidate.released_at === 'string') &&
      (candidate.packing === null ||
        (typeof candidate.packing === 'object' &&
          typeof candidate.packing.labelVersion === 'string')),
  );
}

const fieldExamples: Record<string, string> = {
  supplier: 'e.g. Akwapim Spice Farm',
  supplierLot: 'e.g. GCT-GIN-A',
  country: 'e.g. GH',
  weight: 'e.g. 12.5',
  evidenceReference: 'e.g. DN-2026-001',
  productRef: 'e.g. GCT-RECIPE-01',
  version: 'e.g. 1',
  name: 'e.g. Ginger–Cinnamon Tea',
  productCode: 'e.g. 0902',
  market: 'e.g. Ghana',
  labelVersion: 'e.g. 1',
  labelProductRef: 'e.g. GCT-RECIPE-01',
  packageReference: 'e.g. GCT-PACK-01',
  ingredients: 'e.g. Ginger, Cinnamon',
  note: 'e.g. Label checked against recipe version 1',
};

function fields(labels: Record<string, string>) {
  return Object.entries(labels).map(([key, label]) => (
    <label key={key} className="block">
      {label}
      <input name={key} className="form-input" required placeholder={fieldExamples[key]} />
    </label>
  ));
}

export function FinishedSetup({
  onSaved,
  onNext,
  initialMode,
  initialIngredient,
}: {
  onSaved: (recipe?: { id: string; productCode: string }) => void;
  onNext: () => void;
  initialMode: 'intake' | 'spec';
  initialIngredient?: string;
}) {
  const mode = initialMode;
  const [recipeRows, setRecipeRows] = useState(2);
  const [farmId, setFarmId] = useState('');
  const [plots, setPlots] = useState<FarmPlot[]>([]);
  const [plotCursor, setPlotCursor] = useState<string | null>(null);
  const [nextPlotCursor, setNextPlotCursor] = useState<string | null>(null);
  const [plotError, setPlotError] = useState('');
  useEffect(() => {
    if (!farmId) return;
    let active = true;
    farms.plotsPage(farmId, { limit: '50', ...(plotCursor ? { cursor: plotCursor } : {}) }).then(
      (result) => {
        if (!active) return;
        setPlots((previous) => (plotCursor ? [...previous, ...result.items] : result.items));
        setNextPlotCursor(result.nextCursor);
        setPlotError('');
      },
      () => {
        if (active) setPlotError('Could not load plots for this farm.');
      },
    );
    return () => {
      active = false;
    };
  }, [farmId, plotCursor]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const get = (key: string) => String(data.get(key) ?? '');
    setError('');
    setBusy(true);
    try {
      if (mode === 'intake') {
        const plot = get('plot').trim();
        await api('POST', '/production/supplier-intakes', {
          ingredient: get('ingredient'),
          supplier: get('supplier'),
          supplierLot: get('supplierLot'),
          country: get('country').toUpperCase(),
          grams: asGrams(get('weight')),
          evidenceReference: get('evidenceReference'),
          allergens: list(get('allergens')),
          plotEvidenceRequired: data.has('plotRequired'),
          ...(plot ? { plot: JSON.parse(plot) } : {}),
          ...(get('sourcePlotId') ? { sourcePlotId: get('sourcePlotId') } : {}),
        });
      } else {
        const ingredients = data.getAll('ingredientName').map((value) => String(value).trim());
        const saved = await api<{ id: string }>('POST', '/production/specifications', {
          productRef: get('productRef'),
          version: get('version'),
          name: get('name'),
          productCode: get('productCode'),
          market: get('market'),
          ingredients,
          ingredientGrams: data.getAll('ingredientWeight').map((value) => asGrams(String(value))),
          allergens: list(get('allergens')),
        });
        onSaved({ id: saved.id, productCode: get('productCode') });
        return;
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2">
      {error && <p role="alert">{error}</p>}
      <form
        key={mode}
        className="space-y-4 border border-border rounded-xl p-5"
        onSubmit={(event) => void submit(event)}
      >
        <fieldset disabled={busy} className="space-y-2">
          <legend className="text-xl font-semibold">
            {mode === 'intake' ? 'Add a delivery from a supplier' : 'Make a recipe'}
          </legend>
          {mode === 'intake' ? (
            <>
              {fields({
                supplier: 'Supplier name',
                supplierLot: 'Batch number on the delivery',
                country: 'Country code (e.g. GH)',
                weight: 'How much arrived? (kg)',
                evidenceReference: 'Delivery note or supplier document number',
              })}
              <label className="block">
                Ingredient name
                <input
                  name="ingredient"
                  className="form-input"
                  required
                  placeholder="e.g. Ginger"
                  defaultValue={initialIngredient}
                />
              </label>
              <details className="rounded border border-border p-3">
                <summary>Farm details and field records</summary>
                <label className="block">
                  <input type="checkbox" name="plotRequired" defaultChecked /> This ingredient needs
                  field records
                </label>
                <FarmPicker
                  value={farmId}
                  owned
                  onChange={(farm) => {
                    setFarmId(farm?.id ?? '');
                    setPlots([]);
                    setPlotCursor(null);
                    setNextPlotCursor(null);
                    setPlotError('');
                  }}
                />
                {farmId && (
                  <label className="block">
                    Field plot
                    <select className="form-select" name="sourcePlotId" key={farmId}>
                      <option value="">Choose the field plot</option>
                      {plots.map((plot) => (
                        <option key={plot.id} value={plot.id}>
                          {plot.plot_code}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {nextPlotCursor && (
                  <button
                    className="btn"
                    type="button"
                    onClick={() => setPlotCursor(nextPlotCursor)}
                  >
                    Load more field plots
                  </button>
                )}
                {plotError && <p role="alert">{plotError}</p>}
                <details>
                  <summary>Advanced plot evidence</summary>
                  <label className="block">
                    Plot evidence JSON
                    <textarea
                      className="form-input"
                      name="plot"
                      placeholder="Paste the plot evidence JSON object, including its geometry."
                    />
                  </label>
                </details>
              </details>
            </>
          ) : (
            <>
              {fields({
                productRef: 'Recipe number',
                version: 'Version (use 1 for a new recipe)',
                name: 'What will you make?',
                productCode: 'Product code',
                market: 'Where will you sell it?',
              })}
              <p>Enter ingredients in label order, starting with the heaviest.</p>
              {Array.from({ length: recipeRows }, (_, index) => (
                <div className="grid gap-2 sm:grid-cols-2" key={index}>
                  <label>
                    Ingredient {index + 1}
                    <input
                      className="form-input"
                      name="ingredientName"
                      placeholder="e.g. Ginger"
                      required
                    />
                  </label>
                  <label>
                    Weight {index + 1} (kg)
                    <input
                      className="form-input"
                      name="ingredientWeight"
                      placeholder="e.g. 2.5"
                      inputMode="decimal"
                      required
                    />
                  </label>
                </div>
              ))}
              <button
                type="button"
                className="btn"
                disabled={recipeRows >= 50}
                onClick={() => setRecipeRows(recipeRows + 1)}
              >
                Add ingredient row
              </button>
              {recipeRows > 2 && (
                <button type="button" className="btn" onClick={() => setRecipeRows(recipeRows - 1)}>
                  Remove last row
                </button>
              )}
            </>
          )}
          <label className="block">
            Allergens (separate with commas)
            <input name="allergens" className="form-input" placeholder="e.g. Milk, Soy" />
          </label>
          <p className="text-xs">
            Leave blank only if your ingredient records say there are no allergens.
          </p>
          <button type="submit" className="btn btn-primary">
            {busy ? 'Saving…' : mode === 'intake' ? 'Save ingredient receipt' : 'Save recipe'}
          </button>
          <button type="button" className="btn ml-2" onClick={onNext}>
            Cancel
          </button>
        </fieldset>
      </form>
    </div>
  );
}

export function FinishedRelease({ batchId, canRelease }: { batchId: string; canRelease: boolean }) {
  const [record, setRecord] = useState<FinishedRecord>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api<unknown>('GET', `/production/finished/${batchId}`)
      .then((result) => {
        if (!active) return;
        if (result === null) {
          setRecord(undefined);
          setError('');
          return;
        }
        if (!isFinishedRecord(result)) {
          setRecord(undefined);
          setError('Finished product release returned an invalid response.');
          return;
        }
        setRecord(result);
        setError('');
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [batchId]);
  if (!record) return error ? <p role="alert">{error}</p> : null;
  const release = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const get = (key: string) => String(data.get(key) ?? '');
    setBusy(true);
    setError('');
    try {
      await api('POST', `/production/finished/${batchId}/release`, {
        labelVersion: get('labelVersion'),
        labelProductRef: get('labelProductRef'),
        packageReference: get('packageReference'),
        packSize: `${get('packWeight')} ${get('packUnit')}`,
        bestBefore: get('bestBefore') || undefined,
        note: get('note'),
        ingredients: list(get('ingredients')),
        allergens: list(get('allergens')),
      });
      setRecord({
        ...record,
        released_at: new Date().toISOString(),
        packing: { labelVersion: get('labelVersion') },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to release this batch.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="rounded border border-border p-4 space-y-2">
      <h2 className="font-semibold">Finished product release</h2>
      <p>
        {record.specification.name} · {record.specification.productRef} · Recipe{' '}
        {record.specification.version}
      </p>
      <p>Expected label ingredients: {record.specification.ingredients.join(', ')}</p>
      <p>
        Expected label allergens: {record.specification.allergens.join(', ') || 'None declared'}
      </p>
      {record.released_at ? (
        <div>
          <p>Released · Label {record.packing?.labelVersion}</p>
          <Link className="btn mt-2" to={`/recalls?batch=${encodeURIComponent(batchId)}`}>
            Trace this batch
          </Link>
        </div>
      ) : (
        <>
          <p>Awaiting package and label review.</p>
          {canRelease && (
            <form onSubmit={(event) => void release(event)}>
              <fieldset className="space-y-2" disabled={busy}>
                {fields({
                  labelVersion: 'Actual label version',
                  labelProductRef: 'Product reference on label',
                  packageReference: 'Packaging reference',
                  ingredients: 'Actual label ingredients, in order',
                  note: 'Review note',
                })}
                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    Weight per pack
                    <input
                      name="packWeight"
                      className="form-input"
                      type="number"
                      min="0.001"
                      step="any"
                      placeholder="e.g. 12"
                      required
                    />
                  </label>
                  <label className="block">
                    Unit
                    <select name="packUnit" className="form-select">
                      <option value="kg">kg</option>
                      <option value="g">g</option>
                    </select>
                  </label>
                  <p className="col-span-2 text-sm text-muted">
                    Enter the weight of one pack. For a single 12 kg pack, enter 12 and choose kg.
                  </p>
                </div>
                <label className="block">
                  Actual label allergens, comma separated
                  <input className="form-input" name="allergens" placeholder="e.g. Milk, Soy" />
                </label>
                <label className="block">
                  Best-before date, if applicable
                  <input type="date" className="form-input" name="bestBefore" />
                  <span className="text-sm text-muted">Use the date on the pack.</span>
                </label>
                <button className="btn btn-primary" type="submit">
                  {busy ? 'Reviewing…' : 'Release finished batch'}
                </button>
              </fieldset>
            </form>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
