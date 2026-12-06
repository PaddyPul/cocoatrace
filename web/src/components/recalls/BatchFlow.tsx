import { useId } from 'react';
import type {
  MaterialLot,
  RecallImpactResult,
  TraceBackResult,
} from '../../domains/traceability/types';

const cardWidth = 200;
const columnWidth = 278;
const rowHeight = 128;
const cardHeight = 106;
const headingHeight = 36;
const padding = 12;
const kg = (value: number) => `${value.toLocaleString()} kg`;

type Node = {
  id: string;
  batchId?: string;
  lotType?: MaterialLot['lotType'];
  name: string;
  code: string;
  amount: string;
  source?: string | null;
  picked?: boolean;
};
type Arrow = { id: string; from: string; to: string; label: string };

export default function BatchFlow({
  batch,
  result,
  onInspectInputs,
}: {
  batch: MaterialLot;
  result: TraceBackResult | RecallImpactResult;
  onInspectInputs?: (lot: MaterialLot) => void;
}) {
  const marker = useId();
  const forward = result.direction === 'trace-forward';
  const lots = forward ? result.impactedLots : result.tracedLots;
  const nodes = new Map<string, Node>();
  const levels = new Map<string, number>();
  const lastTraceStep = forward
    ? 0
    : lots.reduce((max, lot) => Math.max(max, lot.relationshipDepth), 0);
  for (const lot of lots) {
    const picked = lot.id === batch.id;
    nodes.set(lot.id, {
      id: lot.id,
      batchId: lot.batchId,
      lotType: lot.lotType,
      name: lot.productName,
      code: lot.lotCode,
      source: lot.sourceLabel,
      amount: forward
        ? `${kg(lot.recallQuantityKg ?? lot.quantityKg)} affected`
        : picked
          ? `${kg(result.queryQuantityKg)} checked`
          : `${kg(lot.quantityRequiredKg ?? lot.quantityKg)} traced here`,
      picked,
    });
    levels.set(lot.id, forward ? lot.relationshipDepth : lastTraceStep - lot.relationshipDepth);
  }
  const arrows: Arrow[] = (result.links ?? [])
    .filter((link) => nodes.has(link.from) && nodes.has(link.to))
    .map((link) => ({ ...link, label: `${kg(link.inputKg)} used` }));
  if (forward) {
    for (const delivery of result.impactedDistributions) {
      const level = levels.get(delivery.lotId);
      if (level === undefined) continue;
      const id = `delivery-${delivery.id}`;
      nodes.set(id, {
        id,
        name: delivery.recipientName,
        code: delivery.distributionReference,
        amount: `${kg(delivery.recallQuantityKg)} sent`,
      });
      levels.set(id, level + 1);
      arrows.push({
        id,
        from: delivery.lotId,
        to: id,
        label: `${kg(delivery.recallQuantityKg)} sent`,
      });
    }
  }

  const columns = new Map<number, Node[]>();
  for (const node of nodes.values()) {
    const level = levels.get(node.id) ?? 0;
    const column = columns.get(level) ?? [];
    column.push(node);
    columns.set(level, column);
  }
  const ordered = [...columns.entries()].sort(([a], [b]) => a - b);
  const bypass = arrows.some(
    (arrow) => (levels.get(arrow.to) ?? 0) - (levels.get(arrow.from) ?? 0) > 1,
  )
    ? 24
    : 0;
  const rows = ordered.reduce((max, [, column]) => Math.max(max, column.length), 0);
  const positions = new Map<string, { x: number; y: number }>();
  ordered.forEach(([, column], index) => {
    column.forEach((node, row) =>
      positions.set(node.id, {
        x: padding + index * columnWidth,
        y: headingHeight + bypass + (row + (rows - column.length) / 2) * rowHeight,
      }),
    );
  });

  if (!ordered.length) return null;

  return (
    <figure className="mt-5 rounded-2xl border border-border bg-surface-darker p-4">
      <figcaption className="text-base font-semibold">How these batches are linked</figcaption>
      <p className="mt-1 text-sm text-text-secondary">
        {arrows.length
          ? 'Follow the arrows to see what became what. Open the list below for the amount on each link.'
          : 'No connections are available to draw for this result.'}
      </p>
      <div
        tabIndex={0}
        role="region"
        aria-label="Batch flow diagram, scroll to see more"
        className="mt-3 overflow-auto rounded-lg border border-border"
      >
        <div
          className="relative"
          style={{
            width: (ordered.length - 1) * columnWidth + cardWidth + padding * 2,
            height: headingHeight + bypass + rows * rowHeight,
          }}
        >
          <svg
            className="pointer-events-none absolute inset-0 h-full w-full text-brand-400"
            aria-hidden="true"
          >
            <defs>
              <marker
                id={marker}
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto"
              >
                <path d="M 0 0 L 10 5 L 0 10 Z" fill="currentColor" />
              </marker>
            </defs>
            {arrows.map(({ id, from, to }) => {
              const start = positions.get(from)!;
              const end = positions.get(to)!;
              const x = start.x + cardWidth;
              const y = start.y + cardHeight / 2;
              const targetY = end.y + cardHeight / 2;
              const skippedColumn = (levels.get(to) ?? 0) - (levels.get(from) ?? 0) > 1;
              const path = skippedColumn
                ? `M ${x} ${y} H ${x + 12} V ${headingHeight + 8} H ${end.x - 14} V ${targetY} H ${end.x - 5}`
                : `M ${x} ${y} C ${x + 34} ${y}, ${end.x - 34} ${targetY}, ${end.x - 5} ${targetY}`;
              return (
                <path
                  key={id}
                  d={path}
                  stroke="currentColor"
                  strokeWidth="2"
                  fill="none"
                  markerEnd={`url(#${marker})`}
                />
              );
            })}
          </svg>
          {ordered.map(([level, column], index) => (
            <div key={level}>
              <p
                className="absolute top-2 text-xs font-semibold text-text-secondary"
                style={{ left: padding + index * columnWidth }}
              >
                {index === 0
                  ? forward
                    ? 'Where it starts'
                    : 'Starting materials'
                  : column.every((node) => node.id.startsWith('delivery-'))
                    ? 'Who got it'
                    : column.every((node) => node.picked)
                      ? 'Batch you picked'
                      : 'What came next'}
              </p>
              {column.map((node) => (
                <div
                  key={node.id}
                  className={`absolute flex flex-col justify-center rounded-xl border px-3 py-2 ${node.picked ? 'border-yellow-500/50 bg-[#302b1b]' : 'border-border bg-surface'}`}
                  style={{
                    left: positions.get(node.id)!.x,
                    top: positions.get(node.id)!.y,
                    width: cardWidth,
                    height: cardHeight,
                  }}
                >
                  <strong className="line-clamp-2 text-sm leading-tight" title={node.name}>
                    {node.name}
                  </strong>
                  <span className="truncate text-xs text-text-secondary" title={node.code}>
                    {node.code}
                  </span>
                  {node.source && (
                    <span className="line-clamp-2 text-xs text-text-secondary" title={node.source}>
                      {node.source}
                    </span>
                  )}
                  <span className="text-sm font-semibold">{node.amount}</span>
                  {forward && !node.picked && node.lotType === 'production' && onInspectInputs && (
                    <a
                      className="text-xs font-semibold text-brand-300 underline"
                      href={`/recalls?batch=${encodeURIComponent(node.batchId ?? node.id)}`}
                      onClick={(event) => {
                        event.preventDefault();
                        const lot = result.impactedLots.find(({ id }) => id === node.id);
                        if (lot) onInspectInputs(lot);
                      }}
                    >
                      What went into this batch?
                    </a>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      {arrows.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-semibold">
            Read the connections and amounts
          </summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-text-secondary">
            {arrows.map((arrow) => {
              const from = nodes.get(arrow.from)!;
              const to = nodes.get(arrow.to)!;
              return (
                <li key={arrow.id}>
                  {arrow.label} from {from.name} ({from.code}) → {to.name} ({to.code})
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </figure>
  );
}
