import { FinishedSetup, type SpecChoice } from './FinishedProducts';
import { useEffect, useState } from 'react';
import { api } from '../../api/http';

type Holding = { id: string; batchId: string; crop: string; quantityKg: number; source: string };
const types = [
  ['process', 'Process'],
  ['blend', 'Aggregate or blend'],
  ['package', 'Pack or split'],
  ['repack', 'Repack'],
] as const;
const grams = (kg: string) => (/^\d+(\.\d{1,3})?$/.test(kg) ? Math.round(Number(kg) * 1000) : NaN);

export default function ProductionForm({ onCreated }: { onCreated: (batchId: string) => void }) {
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
  const submit = async () => {
    const inputs = entries.map(({ holding, kg }) => ({ holdingId: holding.id, grams: grams(kg) }));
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
      <p>
        Select available harvest or processed stock. Each harvest input must be linked to one plot.
      </p>
      <FinishedSetup onSaved={() => setFilters({ ...filters, attempt: filters.attempt + 1 })} />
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
      {!loading && !stock.length && <p>No matching plot-linked stock is available.</p>}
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
                {row.source} · {row.crop} · {row.quantityKg} kg · {row.batchId.slice(0, 8)}
              </option>
            ))}
        </select>
      </label>
      {entries.map(({ holding, kg }) => (
        <div className="flex items-end gap-2" key={holding.id}>
          <label className="flex-1">
            {holding.source} · {holding.batchId.slice(0, 8)} (kg)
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
      {error && <p role="alert">{error}</p>}
      <div className="sticky bottom-0 bg-surface-dark py-2">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || !reference.trim() || !code || !entries.length}
          onClick={() => void submit()}
        >
          {busy ? 'Recording…' : 'Create processed batch'}
        </button>
      </div>
    </div>
  );
}
