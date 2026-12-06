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

function fields(labels: Record<string, string>) {
  return Object.entries(labels).map(([key, label]) => (
    <label key={key} className="block">
      {label}
      <input name={key} className="form-input" required />
    </label>
  ));
}

export function FinishedSetup({
  onSaved,
  onNext,
  initialMode,
  initialIngredient,
}: {
  onSaved: () => void;
  onNext: () => void;
  initialMode?: 'intake' | 'spec';
  initialIngredient?: string;
}) {
  const [mode, setMode] = useState<'intake' | 'spec' | undefined>(initialMode);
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
  const [message, setMessage] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const get = (key: string) => String(data.get(key) ?? '');
    setError('');
    setMessage('');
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
        setMessage(
          data.has('plotRequired') && !plot && !get('sourcePlotId')
            ? 'Delivery saved. Field records are still missing.'
            : 'Delivery saved.',
        );
      } else {
        const ingredients = data.getAll('ingredientName').map((value) => String(value).trim());
        await api('POST', '/production/specifications', {
          productRef: get('productRef'),
          version: get('version'),
          name: get('name'),
          productCode: get('productCode'),
          market: get('market'),
          ingredients,
          ingredientGrams: data.getAll('ingredientWeight').map((value) => asGrams(String(value))),
          allergens: list(get('allergens')),
        });
        setMessage('Recipe saved.');
      }
      setMode(undefined);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2">
      {!mode && (
        <div className="space-y-3 rounded-xl border border-border p-5">
          {message && <p role="status">{message}</p>}
          <button type="button" className="btn btn-primary" onClick={onNext}>
            {initialMode === 'spec' ? 'Next · check ingredients' : 'Next · record batch'}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setMode(initialMode);
              setError('');
            }}
          >
            {initialMode === 'intake' ? 'Add another delivery' : 'Add another recipe'}
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {mode && (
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
                    defaultValue={initialIngredient}
                  />
                </label>
                <details className="rounded border border-border p-3">
                  <summary>Farm details and field records</summary>
                  <label className="block">
                    <input type="checkbox" name="plotRequired" defaultChecked /> This ingredient
                    needs field records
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
                      <textarea className="form-input" name="plot" />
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
                      <input className="form-input" name="ingredientName" required />
                    </label>
                    <label>
                      Weight {index + 1} (kg)
                      <input
                        className="form-input"
                        name="ingredientWeight"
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
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setRecipeRows(recipeRows - 1)}
                  >
                    Remove last row
                  </button>
                )}
              </>
            )}
            <label className="block">
              Allergens (separate with commas)
              <input name="allergens" className="form-input" />
            </label>
            <p className="text-xs">
              Leave blank only if your ingredient records say there are no allergens.
            </p>
            <button type="submit" className="btn btn-primary">
              {busy ? 'Saving…' : mode === 'intake' ? 'Save ingredient receipt' : 'Save recipe'}
            </button>
            <button type="button" className="btn ml-2" onClick={() => setMode(undefined)}>
              Cancel
            </button>
          </fieldset>
        </form>
      )}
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
        packSize: get('packSize'),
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
        <p>Released · Label {record.packing?.labelVersion}</p>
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
                  packSize: 'Pack size',
                  ingredients: 'Actual label ingredients, in order',
                  note: 'Review note',
                })}
                <label className="block">
                  Actual label allergens, comma separated
                  <input className="form-input" name="allergens" />
                </label>
                <label className="block">
                  Best-before date, if applicable
                  <input type="date" className="form-input" name="bestBefore" />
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
