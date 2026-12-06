import { Truck } from 'lucide-react';
import BatchFlow from './BatchFlow';
import type {
  MaterialLot,
  RecallImpactResult,
  TraceBackResult,
} from '../../domains/traceability/types';

const kg = (value: number | undefined) =>
  value === undefined ? 'Amount unavailable' : `${Number(value).toLocaleString()} kg`;

export default function BatchJourney({
  batch,
  result,
  onInspectInputs,
  onReturnToForwardTrace,
}: {
  batch: MaterialLot;
  result: TraceBackResult | RecallImpactResult;
  onInspectInputs?: (lot: MaterialLot) => void;
  onReturnToForwardTrace?: () => void;
}) {
  const forward = result.direction === 'trace-forward';
  const directInputs = forward
    ? []
    : (result.links ?? [])
        .filter((link) => link.to === batch.id)
        .flatMap((link) => {
          const input = result.tracedLots.find((lot) => lot.id === link.from);
          return input
            ? [
                {
                  id: link.id,
                  label: `${kg(link.inputKg)} of ${input.productName}`,
                  code: input.lotCode,
                  source: input.sourceLabel,
                },
              ]
            : [];
        });
  const lastBatches = forward ? result.leafLots : [];
  const usedAtNextStep = forward
    ? result.links
        ?.filter((link) => link.from === batch.id)
        .reduce((sum, link) => sum + link.inputKg, 0)
    : undefined;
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
      {!forward && onReturnToForwardTrace && (
        <button type="button" className="btn mt-3" onClick={onReturnToForwardTrace}>
          Return to the original forward trace
        </button>
      )}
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

      <BatchFlow batch={batch} result={result} onInspectInputs={onInspectInputs} />

      {forward && (
        <>
          <p className="mt-3 text-sm text-text-secondary">
            Recorded batch weight · {kg(batch.quantityKg)}
            {usedAtNextStep !== undefined && ` · Used in linked production ${kg(usedAtNextStep)}`}.
            {batch.freeStockKg === undefined
              ? ' Stock available to your workspace is unknown.'
              : ` Available in your workspace when the batches were loaded · ${kg(batch.freeStockKg)}.`}
          </p>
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
          {directInputs.length > 0 && (
            <div className="mb-3">
              <h4 className="font-semibold">Went directly into this batch</h4>
              <ul className="mt-1 space-y-1 text-sm">
                {directInputs.map((input) => (
                  <li key={input.id}>
                    <strong>{input.label}</strong>{' '}
                    <span className="text-text-secondary">
                      {input.code}
                      {input.source ? ` · ${input.source}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <h4 className="font-semibold">Starting materials traced through those steps</h4>
          <ul className="mt-2 space-y-1">
            {result.sourceLots.map((lot) => (
              <li key={lot.id} className="text-sm">
                <strong>
                  {kg(lot.quantityRequiredKg)} of {lot.productName}
                </strong>
                <span className="ml-2 text-text-secondary">{lot.lotCode}</span>
                {lot.sourceLabel && (
                  <span className="ml-2 text-text-secondary">{lot.sourceLabel}</span>
                )}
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
