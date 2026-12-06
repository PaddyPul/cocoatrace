import { Factory, Package, Sprout, Truck } from 'lucide-react';
import type {
  MaterialLot,
  RecallImpactResult,
  TraceBackResult,
  TraceLotResult,
} from '../../domains/traceability/types';

const kg = (value: number | undefined) =>
  value === undefined ? 'Amount unavailable' : `${Number(value).toLocaleString()} kg`;

const stages = [
  { type: 'source', title: 'Starting materials', Icon: Sprout },
  { type: 'production', title: 'Made or processed', Icon: Factory },
  { type: 'packaging', title: 'Packed products', Icon: Package },
] as const;

export default function BatchJourney({
  batch,
  result,
}: {
  batch: MaterialLot;
  result: TraceBackResult | RecallImpactResult;
}) {
  const forward = result.direction === 'trace-forward';
  const lots = forward ? result.impactedLots : result.tracedLots;
  const shownStages = stages
    .map((stage) => {
      const entries = lots.filter((lot) => lot.lotType === stage.type);
      const sources = forward ? [] : result.sourceLots.filter((lot) => lot.lotType === stage.type);
      const rows: (MaterialLot & Partial<TraceLotResult>)[] = [
        ...entries.map((lot) => sources.find((source) => source.id === lot.id) ?? lot),
        ...sources.filter((source) => !entries.some((lot) => lot.id === source.id)),
      ];
      if (batch.lotType === stage.type && !rows.some((lot) => lot.id === batch.id))
        rows.push(batch);
      return { ...stage, rows };
    })
    .filter((stage) => stage.rows.length > 0);
  const lastBatches = forward ? result.leafLots : [];
  const largest = lastBatches.reduce((max, lot) => Math.max(max, lot.recallQuantityKg ?? 0), 0);
  const notes = [...new Set([...result.warnings, ...result.assumptions])];
  return (
    <section className="mt-6 border-t border-border pt-6" aria-label="Batch journey results">
      <h3 className="text-xl font-semibold">
        {forward ? 'What was made and who got it' : 'What went into this batch'}
      </h3>
      <p className="mt-1 text-sm text-text-secondary">
        {batch.productName} · {batch.lotCode}
        {!forward && ` · ${kg(result.queryQuantityKg)} checked`}
      </p>
      {result.exactness === 'estimated' && (
        <p className="mt-3 rounded-lg bg-yellow-500/10 p-3 text-sm text-yellow-200">
          Some amounts are estimates. Check the records before acting.
        </p>
      )}
      {result.warnings.length > 0 && (
        <p className="mt-3 text-sm text-yellow-200">
          Some records need a closer look. Open “How we worked this out” for details.
        </p>
      )}

      {forward && (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-border bg-surface-darker p-4">
              <p className="text-sm text-text-secondary">Affected at the last recorded step</p>
              <p className="mt-1 text-2xl font-semibold text-yellow-200">
                {kg(result.totals.leafRecallQuantityKg)}
              </p>
              <p className="mt-1 text-xs text-text-secondary">
                Counts the last batches in each path once.
              </p>
            </div>
            <div className="rounded-xl border border-border bg-surface-darker p-4">
              <p className="text-sm text-text-secondary">Affected goods already sent</p>
              <p className="mt-1 text-2xl font-semibold">
                {kg(result.totals.distributedRecallQuantityKg)}
              </p>
              <p className="mt-1 text-xs text-text-secondary">
                {result.totals.recipientCount}{' '}
                {result.totals.recipientCount === 1 ? 'business' : 'businesses'} received them.
                These amounts can overlap with the last recorded step.
              </p>
            </div>
          </div>
          <section className="mt-5" aria-labelledby="batch-recipients">
            <h4 id="batch-recipients" className="flex items-center gap-2 text-base font-semibold">
              <Truck size={18} aria-hidden="true" /> Who got it?
            </h4>
            {result.recipients.length ? (
              <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                {result.recipients.map((recipient) => (
                  <li
                    key={recipient.organizationId}
                    className="rounded-lg border border-border p-3"
                  >
                    <strong>{recipient.name}</strong>
                    <p className="text-sm text-text-secondary">
                      {kg(recipient.recallQuantityKg)} sent in {recipient.distributionCount}{' '}
                      {recipient.distributionCount === 1
                        ? 'recorded delivery'
                        : 'recorded deliveries'}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-sm text-text-secondary">
                No matching deliveries were found in the records.
              </p>
            )}
          </section>
        </>
      )}

      {!forward && (
        <div className="mt-4 rounded-xl border border-brand-400/30 bg-brand-500/10 p-4">
          <h4 className="font-semibold">What went in?</h4>
          <ul className="mt-2 space-y-1">
            {result.sourceLots.map((lot) => (
              <li key={lot.id} className="text-sm">
                <strong>
                  {kg(lot.quantityRequiredKg)} of {lot.productName}
                </strong>
                <span className="ml-2 text-text-secondary">{lot.lotCode}</span>
              </li>
            ))}
          </ul>
          {!result.sourceLots.length && (
            <p className="mt-1 text-sm">No starting materials were found in the records.</p>
          )}
        </div>
      )}

      {largest > 0 && (
        <figure className="mt-6 rounded-xl border border-border bg-surface-darker p-4">
          <figcaption className="font-semibold">Affected amounts in the last batches</figcaption>
          <ul className="mt-3 space-y-3">
            {lastBatches.map((lot) => (
              <li key={lot.id}>
                <div className="flex flex-wrap justify-between gap-x-3 text-sm">
                  <span>
                    {lot.productName} <span className="text-text-secondary">{lot.lotCode}</span>
                  </span>
                  <strong>{kg(lot.recallQuantityKg)}</strong>
                </div>
                <div className="mt-1 h-2 rounded-full bg-surface-light" aria-hidden="true">
                  <div
                    className="h-full rounded-full bg-brand-400"
                    style={{ width: `${((lot.recallQuantityKg ?? 0) / largest) * 100}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </figure>
      )}

      <h4 className="mt-6 text-base font-semibold">The journey</h4>
      <p className="mb-3 mt-1 text-sm text-text-secondary">
        Related batches, grouped by what happened to them.
      </p>
      <ol className="space-y-2">
        {shownStages.map(({ type, title, Icon, rows }) => (
          <li key={type}>
            <div className="rounded-xl border border-border bg-surface-darker p-4">
              <h5 className="flex items-center gap-2 text-sm font-semibold">
                <Icon className="text-brand-400" size={18} aria-hidden="true" /> {title}
              </h5>
              <ul className="mt-2 divide-y divide-border">{rowsForStage(rows, batch, forward)}</ul>
            </div>
          </li>
        ))}
      </ol>

      <details className="mt-5 rounded-lg border border-border p-3 text-sm">
        <summary className="cursor-pointer font-semibold">How we worked this out</summary>
        <p className="mt-2 text-text-secondary">
          These results use the records you can see. They do not show that a product is safe.
        </p>
        {notes.length > 0 && (
          <ul className="mt-2 list-disc space-y-1 pl-5 text-text-secondary">
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
        {forward && result.impactedDistributions.length > 0 && (
          <ul className="mt-3 space-y-1 text-text-secondary" aria-label="Delivery records">
            {result.impactedDistributions.map((delivery) => (
              <li key={delivery.id}>
                {delivery.distributionReference} · {delivery.recipientName} ·{' '}
                {kg(delivery.recallQuantityKg)} affected
              </li>
            ))}
          </ul>
        )}
      </details>
    </section>
  );
}

function rowsForStage(
  rows: (MaterialLot & Partial<TraceLotResult>)[],
  batch: MaterialLot,
  forward: boolean,
) {
  return rows.map((lot) => {
    const amount = forward ? lot.recallQuantityKg : lot.quantityRequiredKg;
    return (
      <li key={lot.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
        <div className="min-w-0">
          <strong className="break-words">{lot.productName}</strong>
          <p className="break-words text-xs text-text-secondary">
            {lot.lotCode}
            {lot.sourceLabel && ` · ${lot.sourceLabel}`}
            {lot.id === batch.id && ' · Batch you picked'}
          </p>
        </div>
        {amount !== undefined && (
          <span className={forward ? 'text-yellow-200' : 'text-text-primary'}>
            {kg(amount)}
            {forward ? ' affected' : ' used'}
            {lot.allocationConfidence === 'estimated' ? ' (estimate)' : ''}
          </span>
        )}
      </li>
    );
  });
}
