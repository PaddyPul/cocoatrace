import { Link } from 'react-router-dom';
import { useAuthCtx } from '../auth/AuthProvider';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/http';

type Revision = {
  revision: number;
  decision: 'accepted' | 'changes_requested' | null;
  review_note: string | null;
  submitted_at: string;
};

type Plot = {
  id: string;
  producer?: string;
  plotCode?: string;
  locationEvidence?: string;
  landUseEvidence?: string;
  legalityEvidence?: string;
};
type OriginDraft = {
  plots: Plot[];
  productionPeriod?: string;
  activities?: { lotId: string; reference: string; kind: 'receipt' | 'process'; grams: number }[];
  finishedProduct?: {
    name: string;
    version: string;
    ingredients: string[];
    allergens: string[];
    packing: { labelVersion: string; packSize: string };
  };
};
const evidenceFields = [
  ['locationEvidence', 'Location evidence reference'],
  ['landUseEvidence', 'Land-use evidence reference'],
  ['legalityEvidence', 'Legal-production evidence reference'],
] as const;
type PlotImpact = {
  plotId: string;
  shipments: {
    shipmentId: string;
    contractId: string;
    recipient: string;
    quantityKg: string;
    dispatched: boolean;
  }[];
  stock: { remaining: string; reserved: string };
};
type Workspace = {
  shipmentId: string;
  contractTrace?: { batchId: string; quantityKg: number } | null;
  canSubmit: boolean;
  canReview: boolean;
  canViewImpact: boolean;
  stalePlots: string[];
  sharedPlots: Plot[];
  preparedEvidence: OriginDraft | null;
  history: Revision[];
  current:
    | (Revision & {
        evidence: OriginDraft;
        evidenceSha256: string;
        geolocation: unknown;
        assessment: { shipmentGrams: number; plotIds: string[]; blockers: string[] };
      })
    | null;
};

function EvidenceSummary({ evidence }: { evidence: OriginDraft }) {
  return (
    <div className="space-y-1">
      {evidence.productionPeriod && <p>Recorded source date range · {evidence.productionPeriod}</p>}
      {evidence.plots.map((plot) => (
        <p key={plot.id}>
          {plot.producer ?? 'Source farm'} · {plot.plotCode ?? plot.id}
        </p>
      ))}
      {Array.isArray(evidence.activities) &&
        evidence.activities.map((activity) => (
          <p key={activity.lotId}>
            {activity.kind === 'receipt' ? 'Source receipt' : 'Production'} · {activity.reference} ·{' '}
            {activity.grams / 1000} kg
          </p>
        ))}
    </div>
  );
}

function saveJson(filename: string, data: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ShipmentOriginEvidence({ shipmentId }: { shipmentId: string }) {
  const { canDo } = useAuthCtx();
  const [impact, setImpact] = useState<PlotImpact>();
  const path = `/shipments/${shipmentId}/origin-evidence`;
  const [data, setData] = useState<Workspace>();
  const [draft, setDraft] = useState('');
  const [structured, setStructured] = useState<OriginDraft>();
  const [draftRevision, setDraftRevision] = useState(0);
  const [note, setNote] = useState('');
  const [noteRevision, setNoteRevision] = useState<number>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const workspace = await api<Workspace>('GET', path);
    setData((previous) => {
      const before = previous?.current;
      const after = workspace.current;
      if (
        before &&
        (!after ||
          before.revision > after.revision ||
          (before.revision === after.revision && before.decision && !after.decision))
      )
        return previous;
      return workspace;
    });
  }, [path]);

  useEffect(() => {
    let active = true;
    api<Workspace>('GET', path).then(
      (workspace) => {
        if (active) setData(workspace);
      },
      (reason: Error) => {
        if (active) setError(reason.message);
      },
    );
    return () => {
      active = false;
    };
  }, [path]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action();
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to update shipment evidence.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    function refresh() {
      if (document.visibilityState === 'visible') void load().catch(() => {});
    }
    window.addEventListener('focus', refresh);
    const timer = window.setInterval(refresh, 15000);
    return () => {
      window.removeEventListener('focus', refresh);
      window.clearInterval(timer);
    };
  }, [load]);

  const current = data?.current;

  function review(decision: 'accepted' | 'changes_requested') {
    if (!current) return;
    void run(async () => {
      await api('POST', `${path}/review`, { revision: current.revision, decision, note });
      setNote('');
    });
  }

  return (
    <section
      className="rounded-2xl border border-white/10 p-4 space-y-3"
      id="shipment-origin-evidence"
      aria-label="Shipment origin evidence"
    >
      <h2 className="text-base font-semibold">Shipment origin evidence</h2>
      {error && <p role="alert">{error}</p>}
      {!data && (
        <button className="btn" disabled={busy} onClick={() => void run(load)}>
          Load evidence
        </button>
      )}
      {data && !current && <p>No origin evidence has been submitted for this shipment.</p>}
      {data?.contractTrace && canDo('batch.read') && (
        <Link
          className="btn"
          to={`/recalls?${new URLSearchParams({
            batch: data.contractTrace.batchId,
            quantity: String(data.contractTrace.quantityKg),
          })}`}
        >
          Trace the contracted {data.contractTrace.quantityKg} kg
        </Link>
      )}
      {data?.canReview && current && !current.decision && (
        <p role="status">
          Buyer action required. Review revision {current.revision} before dispatch.
        </p>
      )}
      {data?.canSubmit &&
        (!current || current.decision === 'changes_requested' || data.stalePlots.length > 0) && (
          <p role="status">
            Supplier action required. Submit current origin evidence for buyer review.
          </p>
        )}
      {current && (
        <>
          <p>
            Revision {current.revision} ·{' '}
            {current.decision === 'accepted'
              ? 'Buyer accepted'
              : current.decision === 'changes_requested'
                ? 'Changes requested'
                : 'Awaiting review'}
          </p>
          <p>
            {current.assessment.shipmentGrams / 1000} kg allocated ·{' '}
            {current.assessment.plotIds.length} identified plots
          </p>
          <EvidenceSummary evidence={current.evidence} />
          {current.evidence.finishedProduct && (
            <dl className="space-y-1">
              <div>
                <dt className="font-semibold">Finished product</dt>
                <dd>
                  {current.evidence.finishedProduct.name} · Recipe{' '}
                  {current.evidence.finishedProduct.version}
                </dd>
              </div>
              <div>
                <dt className="font-semibold">Ingredients</dt>
                <dd>{current.evidence.finishedProduct.ingredients.join(', ')}</dd>
              </div>
              <div>
                <dt className="font-semibold">Declared allergens</dt>
                <dd>{current.evidence.finishedProduct.allergens.join(', ') || 'None declared'}</dd>
              </div>
              <div>
                <dt className="font-semibold">Released label</dt>
                <dd>
                  {current.evidence.finishedProduct.packing.labelVersion} ·{' '}
                  {current.evidence.finishedProduct.packing.packSize}
                </dd>
              </div>
            </dl>
          )}
          {current.assessment.blockers.length > 0 && (
            <ul className="list-disc pl-5">
              {current.assessment.blockers.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
          {data.stalePlots.length > 0 && (
            <p role="status">
              Shared plot evidence changed for {data.stalePlots.join(', ')}. Dispatch requires an
              updated revision and buyer review.
            </p>
          )}
          {data.canViewImpact && current.assessment.plotIds.length > 0 && (
            <div className="space-y-2">
              <label className="block">
                Trace a contributing plot
                <select
                  className="form-select"
                  value={impact?.plotId || ''}
                  disabled={busy}
                  onChange={(event) => {
                    const plotId = event.target.value;
                    setImpact(undefined);
                    if (!plotId) return;
                    void run(async () => {
                      setImpact(
                        await api<PlotImpact>(
                          'GET',
                          `/shipments/${shipmentId}/origin-impact?${new URLSearchParams({ plotId })}`,
                        ),
                      );
                    });
                  }}
                >
                  <option value="">Select a plot</option>
                  {current.assessment.plotIds.map((plotId) => (
                    <option key={plotId}>{plotId}</option>
                  ))}
                </select>
              </label>
              {impact && (
                <>
                  <p>
                    {Number(impact.stock.remaining)} kg remaining in recorded lots, including{' '}
                    {Number(impact.stock.reserved)} kg reserved.
                  </p>
                  <ul className="list-disc pl-5">
                    {impact.shipments.map((shipment) => (
                      <li key={shipment.shipmentId}>
                        <Link
                          className="underline"
                          to={`/deal-room/${shipment.contractId}?tab=transport`}
                        >
                          {shipment.recipient} · {Number(shipment.quantityKg)} kg ·{' '}
                          {shipment.dispatched ? 'Dispatched' : 'Reserved'}
                        </Link>
                      </li>
                    ))}
                  </ul>
                  {canDo('recall.manage') && (
                    <Link
                      className="btn"
                      to={`/recalls?${new URLSearchParams({ originPlotId: impact.plotId })}`}
                    >
                      Open plot recall review
                    </Link>
                  )}
                </>
              )}
            </div>
          )}
          {current.review_note && <p>Buyer review note · {current.review_note}</p>}
          <div className="flex flex-wrap gap-2">
            <button
              className="btn"
              onClick={() =>
                saveJson(`origin-evidence-${shipmentId}-r${current.revision}.json`, {
                  shipmentId,
                  ...current,
                })
              }
            >
              Download evidence pack
            </button>
            <button
              className="btn"
              onClick={() =>
                saveJson(
                  `origin-plots-${shipmentId}-r${current.revision}.geojson`,
                  current.geolocation,
                )
              }
            >
              Download plot GeoJSON
            </button>
          </div>
          {data.canReview && !current.decision && (
            <div className="space-y-2">
              <label className="block">
                Review note
                <textarea
                  className="input block w-full"
                  value={noteRevision === current.revision ? note : ''}
                  maxLength={2000}
                  onChange={(event) => {
                    setNoteRevision(current.revision);
                    setNote(event.target.value);
                  }}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  className="btn"
                  disabled={
                    busy ||
                    noteRevision !== current.revision ||
                    !note.trim() ||
                    !!current.assessment.blockers.length ||
                    !!data.stalePlots.length
                  }
                  onClick={() => review('accepted')}
                >
                  Accept evidence
                </button>
                <button
                  className="btn"
                  disabled={busy || noteRevision !== current.revision || !note.trim()}
                  onClick={() => review('changes_requested')}
                >
                  Request changes
                </button>
              </div>
            </div>
          )}
          {data.history.length > 1 && (
            <details>
              <summary>Recent revision history</summary>
              <ol className="list-decimal pl-5">
                {data.history.map((entry) => (
                  <li key={entry.revision}>
                    Revision {entry.revision} · {new Date(entry.submitted_at).toLocaleString()} ·{' '}
                    {entry.decision?.replace('_', ' ') || 'unreviewed'}
                    {entry.review_note ? ` · ${entry.review_note}` : ''}
                  </li>
                ))}
              </ol>
            </details>
          )}
        </>
      )}
      {data?.canSubmit && (
        <details>
          <summary>Submit origin evidence</summary>
          <p>Submitting evidence requires buyer acceptance before the shipment can dispatch.</p>
          {current && (
            <button
              className="btn"
              type="button"
              disabled={busy}
              onClick={() => {
                setStructured(undefined);
                setDraft(JSON.stringify(current.evidence, null, 2));
                setDraftRevision(current.revision);
              }}
            >
              Copy current revision into draft
            </button>
          )}
          {current && data.stalePlots.length > 0 && (
            <button
              className="btn"
              type="button"
              disabled={busy}
              onClick={() => {
                setStructured(undefined);
                const shared = new Map(data.sharedPlots.map((plot) => [plot.id, plot]));
                setDraft(
                  JSON.stringify(
                    {
                      ...current.evidence,
                      plots: current.evidence.plots.map((plot) => shared.get(plot.id) ?? plot),
                    },
                    null,
                    2,
                  ),
                );
                setDraftRevision(current.revision);
              }}
            >
              Copy revision with current shared plots
            </button>
          )}
          {data.preparedEvidence && (
            <>
              <button
                className="btn"
                type="button"
                disabled={busy}
                onClick={() => {
                  if (!data.preparedEvidence) return;
                  setStructured(data.preparedEvidence);
                  setDraft(JSON.stringify(data.preparedEvidence, null, 2));
                  setDraftRevision(current?.revision ?? 0);
                }}
              >
                Use recorded production
              </button>
              {structured && <EvidenceSummary evidence={structured} />}
              {structured?.plots.map((plot) => (
                <fieldset key={plot.id} className="space-y-2">
                  <legend className="font-semibold">
                    {plot.producer || 'Plot'} · {plot.plotCode || plot.id}
                  </legend>
                  {evidenceFields.map(([key, label]) => (
                    <label className="block" key={key}>
                      {label}
                      <input
                        className="form-input"
                        disabled={busy}
                        maxLength={300}
                        value={plot[key] ?? ''}
                        onChange={(event) => {
                          const next = {
                            ...structured,
                            plots: structured.plots.map((row) =>
                              row.id === plot.id
                                ? { ...row, [key]: event.target.value || undefined }
                                : row,
                            ),
                          };
                          setStructured(next);
                          setDraft(JSON.stringify(next, null, 2));
                        }}
                      />
                    </label>
                  ))}
                </fieldset>
              ))}
            </>
          )}
          <details>
            <summary>Advanced evidence JSON</summary>
            <label className="block">
              Import evidence JSON
              <input
                className="block"
                type="file"
                accept=".json,application/json"
                disabled={busy}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  const base = current?.revision ?? 0;
                  event.target.value = '';
                  if (!file) return;
                  void run(async () => {
                    if (file.size > 100 * 1024)
                      throw new Error('Select an evidence file smaller than 100 KB.');
                    setStructured(undefined);
                    setDraft(await file.text());
                    setDraftRevision(base);
                  });
                }}
              />
            </label>
            <label className="block">
              Evidence JSON
              <textarea
                className="input block w-full font-mono"
                rows={8}
                value={draft}
                disabled={busy}
                onChange={(event) => {
                  if (!draft) setDraftRevision(current?.revision ?? 0);
                  setDraft(event.target.value);
                  setStructured(undefined);
                }}
              />
            </label>
            <button
              type="button"
              className="btn"
              disabled={busy || !draft.trim()}
              onClick={() => {
                try {
                  const parsed = JSON.parse(draft) as OriginDraft;
                  if (
                    !Array.isArray(parsed?.plots) ||
                    parsed.plots.some((plot) => !plot || typeof plot.id !== 'string')
                  )
                    throw new Error('Invalid plots');
                  setStructured(parsed);
                  setError('');
                } catch {
                  setError(
                    'Enter valid evidence JSON with a plots list before returning to the form.',
                  );
                }
              }}
            >
              Show references in form
            </button>
          </details>
          <button
            className="btn btn-primary"
            disabled={busy || !draft.trim()}
            onClick={() =>
              void run(async () => {
                let parsed: unknown;
                try {
                  parsed = JSON.parse(draft);
                } catch {
                  throw new Error('The evidence must be valid JSON.');
                }
                await api('POST', path, { baseRevision: draftRevision, evidence: parsed });
                setDraft('');
                setStructured(undefined);
              })
            }
          >
            Submit revision
          </button>
        </details>
      )}
    </section>
  );
}
