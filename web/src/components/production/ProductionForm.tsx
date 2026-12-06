import { FinishedSetup, list, type SpecChoice } from './FinishedProducts';
import { useEffect, useState } from 'react';
import { api } from '../../api/http';

type Holding = {
  id: string;
  batchId: string;
  crop: string;
  quantityKg: number;
  source: string;
  plotCode?: string;
  supplierLot?: string;
  ingredient?: string;
  needsHarvestDeclaration?: boolean;
};
const types = [
  ['process', 'Process'],
  ['blend', 'Aggregate or blend'],
  ['package', 'Pack or split'],
  ['repack', 'Repack'],
] as const;
const grams = (kg: string) => (/^\d+(\.\d{1,3})?$/.test(kg) ? Math.round(Number(kg) * 1000) : NaN);

export default function ProductionForm({ onCreated }: { onCreated: (batchId: string) => void }) {
  const [tab, setTab] = useState('Overview');
  const [declarations, setDeclarations] = useState<
    Record<string, { name: string; allergens: string; confirmed: boolean }>
  >({});
  const [specs, setSpecs] = useState<SpecChoice[]>([]);
  const [finishedSpecId, setFinishedSpecId] = useState('');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({ search: '', attempt: 0 });
  const [stock, setStock] = useState<Holding[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [selected, setSelected] = useState<Record<string, { holding: Holding; kg: string }>>({});
  const [reference, setReference] = useState('');
  const [code, setCode] = useState('');
  const [eventType, setEventType] = useState('process');
  const [output, setOutput] = useState('');
  const [loss, setLoss] = useState('0');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setLoading(true);
    api<SpecChoice[]>('GET', '/production/specifications')
      .then((result) => {
        if (active) setSpecs(result);
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      });
    api<{ items: Holding[]; hasMore: boolean }>(
      'GET',
      `/production/inputs?${new URLSearchParams({ search: filters.search })}`,
    )
      .then((result) => {
        if (active) {
          setStock(result.items);
          setHasMore(result.hasMore);
          setError('');
        }
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filters]);

  const entries = Object.values(selected);
  const inputGrams = entries.reduce((sum, entry) => sum + (grams(entry.kg) || 0), 0);
  const weightsValid =
    entries.length > 0 &&
    entries.every(
      ({ kg, holding }) => grams(kg) > 0 && grams(kg) <= grams(String(holding.quantityKg)),
    ) &&
    grams(output) > 0 &&
    grams(loss) >= 0 &&
    inputGrams === grams(output) + grams(loss);
  const declarationsReady =
    !finishedSpecId ||
    entries.every(
      ({ holding }) =>
        !holding.needsHarvestDeclaration ||
        (declarations[holding.id]?.name.trim() && declarations[holding.id]?.confirmed),
    );
  const submit = async () => {
    const inputs = entries.map(({ holding, kg }) => {
      const declaration = declarations[holding.id];
      return {
        holdingId: holding.id,
        grams: grams(kg),
        ...(finishedSpecId && holding.needsHarvestDeclaration && declaration?.confirmed
          ? {
              harvestDeclaration: {
                name: declaration.name,
                allergens: list(declaration.allergens),
              },
            }
          : {}),
      };
    });
    if (
      !inputs.length ||
      inputs.some((input) => !(input.grams > 0)) ||
      !(grams(output) > 0) ||
      inputGrams !== grams(output) + grams(loss)
    ) {
      setError(
        'Enter positive input and output weights. Input weight must equal output plus loss.',
      );
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await api<{ batchId: string }>('POST', '/production/events', {
        reference,
        finishedSpecId: finishedSpecId || undefined,
        productCode: code,
        eventType,
        outputGrams: grams(output),
        lossGrams: grams(loss),
        inputs,
      });
      onCreated(result.batchId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record production.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      <nav aria-label="Production sections" className="flex flex-wrap gap-2">
        {['Overview', 'Ingredients', 'Recipes', 'Record batch'].map((section) => (
          <button
            key={section}
            type="button"
            className={section === tab ? 'btn btn-primary' : 'btn'}
            aria-pressed={section === tab}
            onClick={() => setTab(section)}
          >
            {section}
          </button>
        ))}
      </nav>
      {tab === 'Overview' && (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold">Production overview</h2>
          <p>
            {stock.length} available stock records · {specs.length} saved recipes
          </p>
          <p>
            Use Ingredients to receive stock. For a mixed batch, save a recipe, then select its
            inputs in Record batch.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setTab(stock.length ? 'Record batch' : 'Ingredients')}
          >
            {stock.length ? 'Record a batch' : 'Receive an ingredient'}
          </button>
        </div>
      )}
      {(tab === 'Ingredients' || tab === 'Recipes') && (
        <FinishedSetup
          key={tab}
          initialMode={tab === 'Ingredients' ? 'intake' : 'spec'}
          onSaved={() => setFilters((current) => ({ ...current, attempt: current.attempt + 1 }))}
        />
      )}
      <div hidden={tab !== 'Record batch'} className="space-y-4">
        <p>Select stock and enter how much of each ingredient you used.</p>
        <label className="block">
          Finished product specification
          <select
            className="form-select"
            value={finishedSpecId}
            disabled={busy}
            onChange={(event) => {
              setFinishedSpecId(event.target.value);
              const spec = specs.find((item) => item.id === event.target.value);
              if (spec) {
                setCode(spec.specification.productCode);
                setEventType('blend');
              }
            }}
          >
            <option value="">Same-commodity production</option>
            {specs.map(({ id, specification }) => (
              <option key={id} value={id}>
                {specification.name} · {specification.version}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          Find available inputs
          <input
            className="form-input"
            value={search}
            maxLength={100}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <button
          type="button"
          className="btn"
          disabled={loading || busy}
          onClick={() => setFilters({ search, attempt: filters.attempt + 1 })}
        >
          Search inputs
        </button>
        {loading && <p role="status">Loading available inputs…</p>}
        {!loading && !stock.length && (
          <p>
            No matching stock is ready. Check your search, receive an ingredient, or link an
            existing harvest to a field plot.
          </p>
        )}
        {hasMore && (
          <p>Showing 100 inputs. Search by farm, commodity or batch ID to narrow the list.</p>
        )}
        <label className="block">
          Add stock to this event
          <select
            className="form-select"
            value=""
            disabled={busy || loading}
            onChange={(event) => {
              const holding = stock.find((row) => row.id === event.target.value);
              if (holding)
                setSelected({
                  ...selected,
                  [holding.id]: { holding, kg: String(holding.quantityKg) },
                });
            }}
          >
            <option value="">Select a holding</option>
            {stock
              .filter((row) => !selected[row.id])
              .map((row) => (
                <option key={row.id} value={row.id}>
                  {row.ingredient ?? row.crop} · {row.source} · {row.quantityKg} kg ·{' '}
                  {row.supplierLot ?? row.plotCode ?? row.batchId.slice(0, 8)}
                </option>
              ))}
          </select>
        </label>
        {entries.map(({ holding, kg }) => (
          <div className="space-y-2 rounded border border-border p-3" key={holding.id}>
            <label className="flex-1">
              {holding.ingredient ?? holding.crop} · {holding.source} ·{' '}
              {holding.supplierLot ?? holding.plotCode ?? holding.batchId.slice(0, 8)} (kg)
              <input
                className="form-input"
                type="number"
                min="0.001"
                max={holding.quantityKg}
                step="0.001"
                value={kg}
                disabled={busy}
                onChange={(event) =>
                  setSelected({ ...selected, [holding.id]: { holding, kg: event.target.value } })
                }
              />
            </label>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                const next = { ...selected };
                delete next[holding.id];
                setSelected(next);
              }}
            >
              Remove
            </button>
            {finishedSpecId && holding.needsHarvestDeclaration && (
              <fieldset className="space-y-2" disabled={busy}>
                <legend>Declare this harvest ingredient</legend>
                <label className="block">
                  Ingredient name as written in the recipe
                  <input
                    className="form-input"
                    value={declarations[holding.id]?.name ?? ''}
                    onChange={(event) =>
                      setDeclarations({
                        ...declarations,
                        [holding.id]: {
                          ...declarations[holding.id],
                          allergens: declarations[holding.id]?.allergens ?? '',
                          name: event.target.value,
                          confirmed: false,
                        },
                      })
                    }
                  />
                </label>
                <label className="block">
                  Allergens, separated by commas
                  <input
                    className="form-input"
                    value={declarations[holding.id]?.allergens ?? ''}
                    onChange={(event) =>
                      setDeclarations({
                        ...declarations,
                        [holding.id]: {
                          ...declarations[holding.id],
                          name: declarations[holding.id]?.name ?? '',
                          allergens: event.target.value,
                          confirmed: false,
                        },
                      })
                    }
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={declarations[holding.id]?.confirmed ?? false}
                    onChange={(event) =>
                      setDeclarations({
                        ...declarations,
                        [holding.id]: {
                          ...declarations[holding.id],
                          name: declarations[holding.id]?.name ?? '',
                          allergens: declarations[holding.id]?.allergens ?? '',
                          confirmed: event.target.checked,
                        },
                      })
                    }
                  />{' '}
                  I checked the ingredient and allergen declaration. Blank allergens means none
                  declared.
                </label>
              </fieldset>
            )}
          </div>
        ))}
        <label className="block">
          Activity
          <select
            className="form-select"
            value={eventType}
            disabled={busy}
            onChange={(event) => setEventType(event.target.value)}
          >
            {types.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          Production reference
          <input
            className="form-input"
            value={reference}
            maxLength={100}
            disabled={busy}
            onChange={(event) => setReference(event.target.value)}
          />
        </label>
        <label className="block">
          Product code
          <input
            className="form-input"
            value={code}
            maxLength={8}
            inputMode="numeric"
            disabled={busy}
            onChange={(event) => setCode(event.target.value)}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label>
            Output (kg)
            <input
              className="form-input"
              type="number"
              min="0.001"
              step="0.001"
              value={output}
              disabled={busy}
              onChange={(event) => setOutput(event.target.value)}
            />
          </label>
          <label>
            Loss (kg)
            <input
              className="form-input"
              type="number"
              min="0"
              step="0.001"
              value={loss}
              disabled={busy}
              onChange={(event) => setLoss(event.target.value)}
            />
          </label>
        </div>
        <p>Total input {inputGrams / 1000} kg</p>
        {entries.length > 0 && !weightsValid && (
          <p role="status">
            Enter an output greater than zero. Output plus loss must equal the total input, and each
            input must be within available stock.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="py-2">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !reference.trim() || !code || !weightsValid || !declarationsReady}
            onClick={() => void submit()}
          >
            {busy ? 'Recording…' : 'Create processed batch'}
          </button>
        </div>
      </div>
    </div>
  );
}
