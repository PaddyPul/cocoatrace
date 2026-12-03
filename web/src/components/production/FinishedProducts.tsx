import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../../api/http';

export const list = (value: string) =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
const asGrams = (value: string) =>
  /^\d+(\.\d{1,3})?$/.test(value) ? Math.round(Number(value) * 1000) : NaN;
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

function fields(labels: Record<string, string>) {
  return Object.entries(labels).map(([key, label]) => (
    <label key={key} className="block">
      {label}
      <input name={key} className="form-input" required />
    </label>
  ));
}

export function FinishedSetup({ onSaved }: { onSaved: () => void }) {
  const [mode, setMode] = useState<'intake' | 'spec'>();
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
        });
        setMessage('Ingredient lot received.');
      } else {
        const ingredients = list(get('ingredients'));
        await api('POST', '/production/specifications', {
          productRef: get('productRef'),
          version: get('version'),
          name: get('name'),
          productCode: get('productCode'),
          market: get('market'),
          ingredients,
          ingredientGrams: list(get('recipe')).map(asGrams),
          allergens: list(get('allergens')),
        });
        setMessage('Product specification saved.');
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
      <div className="flex flex-wrap gap-2">
        <button
          className="btn"
          type="button"
          disabled={busy}
          onClick={() => {
            setMode('intake');
            setError('');
          }}
        >
          Receive supplier ingredient
        </button>
        <button
          className="btn"
          type="button"
          disabled={busy}
          onClick={() => {
            setMode('spec');
            setError('');
          }}
        >
          Create product specification
        </button>
      </div>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      {mode && (
        <form
          key={mode}
          className="space-y-2 border border-border rounded p-3"
          onSubmit={(event) => void submit(event)}
        >
          <fieldset disabled={busy} className="space-y-2">
            <legend>
              {mode === 'intake' ? 'Supplier ingredient intake' : 'Product and recipe version'}
            </legend>
            {mode === 'intake' ? (
              <>
                {fields({
                  ingredient: 'Ingredient name',
                  supplier: 'Supplier name',
                  supplierLot: 'Supplier lot reference',
                  country: 'Origin country code',
                  weight: 'Received weight (kg)',
                  evidenceReference: 'Supplier evidence reference',
                })}
                <label className="block">
                  <input type="checkbox" name="plotRequired" defaultChecked /> Plot evidence
                  required for this intake
                </label>
                <label className="block">
                  Plot evidence JSON, if available
                  <textarea className="form-input" name="plot" />
                </label>
              </>
            ) : (
              fields({
                productRef: 'Product reference',
                version: 'Recipe version',
                name: 'Finished product name',
                productCode: 'Reviewed product code',
                market: 'Intended market',
                ingredients: 'Ingredients in label order, comma separated',
                recipe: 'Recipe weights in kg, in the same order',
              })
            )}
            <label className="block">
              Declared allergens, comma separated
              <input name="allergens" className="form-input" />
            </label>
            <p className="text-xs">
              Leave allergens blank only when the source declaration or specification confirms none.
            </p>
            <button type="submit" className="btn btn-primary">
              {busy ? 'Saving…' : 'Save record'}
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
  const [record, setRecord] = useState<{
    specification: Spec;
    released_at: string | null;
    packing: { labelVersion: string } | null;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api<typeof record>('GET', `/production/finished/${batchId}`)
      .then((result) => {
        if (active) setRecord(result ?? undefined);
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
      <p>Ingredients: {record.specification.ingredients.join(', ')}</p>
      <p>Declared allergens: {record.specification.allergens.join(', ') || 'None declared'}</p>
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
