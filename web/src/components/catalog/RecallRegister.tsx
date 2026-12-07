import { useSearchParams } from 'react-router-dom';
import { useDiscardChanges } from '../shared/UnsavedChanges';
import { useEffect, useState } from 'react';
import { recalls } from '../../api';
import { useAuthCtx } from '../auth/AuthProvider';
import { fmtDate, StatusBadge } from '../shared/helpers';
import RecallResponsePanel from '../recalls/RecallResponsePanel';
import { useCatalogPage } from './useCatalogPage';
import PageNavigation from './PageNavigation';
export default function RecallRegister() {
  const { user } = useAuthCtx();
  const [params] = useSearchParams();
  const [search, setSearch] = useState(() => params.get('recallId') || ''),
    [status, setStatus] = useState('all'),
    [severity, setSeverity] = useState('all');
  const [openResponseId, setOpenResponseId] = useState<string | null>(null);
  const [responseDirty, setResponseDirty] = useState(false);
  const discard = useDiscardChanges(responseDirty);
  const [version, setVersion] = useState(0);
  const page = useCatalogPage(
    recalls.page,
    { search, status, severity, limit: '50' },
    { retainDuringRefresh: true },
  );
  const key = JSON.stringify([user?.id, version]);
  const [totals, setTotals] = useState<{ key: string; count: number; active_count: number } | null>(
      null,
    ),
    [totalError, setTotalError] = useState('');
  useEffect(() => {
    let active = true;
    setTotals(null);
    setTotalError('');
    recalls
      .summary()
      .then((value) => {
        if (
          ![value.count, value.active_count].every((n) => Number.isSafeInteger(n) && n >= 0) ||
          value.active_count > value.count
        )
          throw new Error('Invalid recall totals');
        if (active) setTotals({ ...value, key });
      })
      .catch(() => {
        if (active) setTotalError('Recall totals unavailable. Retry to refresh.');
      });
    return () => {
      active = false;
    };
  }, [key]);
  useEffect(() => setOpenResponseId(null), [search, status, severity, page.pageNumber, user?.id]);
  const refresh = () => {
    page.refresh();
    setVersion((v) => v + 1);
  };
  useEffect(() => {
    const refresh = () => {
      page.refresh();
      setVersion((v) => v + 1);
    };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [page.refresh]);
  const current = totals?.key === key ? totals : null;
  const items = page.items;
  return (
    <section aria-label="Recall register" aria-busy={page.loading}>
      <h2 className="text-base font-semibold">
        Recall notices — {current ? current.count.toLocaleString() : 'total unavailable'} recorded ·{' '}
        {current ? current.active_count.toLocaleString() : '—'} active
      </h2>
      <p className="mt-2 text-xs text-text-muted">
        Goods can stay on hold after a notice closes. Follow the instructions on the notice.
      </p>
      <div className="my-4 grid items-end gap-3 sm:grid-cols-[2fr_1fr_1fr_auto]">
        <label className="block text-sm">
          <span className="mb-1 block">Search notices</span>
          <input
            aria-label="Search recall notices"
            maxLength={80}
            className="form-input"
            value={search}
            onChange={(e) => {
              const value = e.target.value;
              discard(() => setSearch(value));
            }}
            placeholder="Search by name or code"
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block">Status</span>
          <select
            aria-label="Recall status"
            className="form-select"
            value={status}
            onChange={(e) => {
              const value = e.target.value;
              discard(() => setStatus(value));
            }}
          >
            {['all', 'draft', 'active', 'resolved'].map((value) => (
              <option key={value} value={value}>
                {value === 'all'
                  ? 'Any status'
                  : value === 'resolved'
                    ? 'Closed'
                    : value === 'active'
                      ? 'Active'
                      : 'Draft'}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block">Urgency</span>
          <select
            aria-label="Recall severity"
            className="form-select"
            value={severity}
            onChange={(e) => {
              const value = e.target.value;
              discard(() => setSeverity(value));
            }}
          >
            {['all', 'advisory', 'warning', 'critical'].map((value) => (
              <option key={value} value={value}>
                {value === 'all'
                  ? 'Any urgency'
                  : value === 'critical'
                    ? 'Urgent'
                    : value === 'warning'
                      ? 'Warning'
                      : 'Advisory'}
              </option>
            ))}
          </select>
        </label>
        {(page.error || totalError) && (
          <button className="btn" disabled={page.loading} onClick={refresh}>
            Retry recall notices
          </button>
        )}
      </div>
      {page.error && <p role="alert">Recall notices unavailable. {page.error}</p>}
      {totalError && <p role="alert">{totalError}</p>}
      {page.loading && !items.length ? (
        <p role="status">Loading recalls…</p>
      ) : page.error && !items.length ? null : !items.length ? (
        <p>No permitted recall notices match these filters.</p>
      ) : (
        <div className="space-y-3">
          {items.map((recall) => (
            <article
              key={recall.id}
              className={`rounded border p-5 ${recall.status === 'active' ? 'border-yellow-500/30 bg-yellow-500/5' : 'border-border bg-surface'}`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={recall.status} />
                    <span
                      className={`badge ${recall.severity === 'critical' ? 'badge-red' : recall.severity === 'warning' ? 'badge-amber' : 'badge-blue'}`}
                    >
                      {recall.severity}
                    </span>
                    <span className="font-mono text-[10px] text-text-muted">
                      {recall.reference_code}
                    </span>
                  </div>
                  <h2 className="mt-3 text-base font-semibold">{recall.title}</h2>
                  <p className="mt-1 text-xs text-text-secondary">{recall.reason}</p>
                </div>
                <button
                  className="btn btn-sm"
                  onClick={() =>
                    discard(() =>
                      setOpenResponseId(openResponseId === recall.id ? null : recall.id),
                    )
                  }
                >
                  {openResponseId === recall.id ? 'Close response' : 'Open response'}
                </button>
              </div>
              <div className="mt-4 rounded-sm bg-surface-darker p-3 text-xs">
                <span className="font-semibold">Instructions: </span>
                {recall.instructions}
              </div>
              <p className="mt-3 text-xs text-text-secondary">
                {recall.status === 'active'
                  ? 'Affected goods are on hold. Follow the instructions above. These goods cannot be sold, sent or transferred.'
                  : recall.status === 'resolved'
                    ? 'This notice is resolved. Check any holds before offering goods for sale again. Returned or destroyed goods stay blocked.'
                    : 'This notice is a draft. Follow your recall team’s instructions and check if any goods are on hold.'}
              </p>
              <div className="mt-3 flex flex-wrap gap-4 text-[10px] text-text-muted">
                <span>
                  {recall.affected_lot_count} affected lot
                  {recall.affected_lot_count === 1 ? '' : 's'}
                </span>
                <span>
                  {recall.batch_count} source batch{recall.batch_count === 1 ? '' : 'es'}
                </span>
                <span>Issued by {recall.issued_by}</span>
                <span>{fmtDate(recall.initiated_at)}</span>
              </div>
              {openResponseId === recall.id && (
                <RecallResponsePanel
                  recallId={recall.id}
                  onDirtyChange={setResponseDirty}
                  onChanged={() => {
                    void refresh();
                  }}
                />
              )}
            </article>
          ))}
        </div>
      )}
      <PageNavigation
        label="recall notices"
        page={{
          ...page,
          next: () => discard(() => page.next()),
          previous: () => discard(() => page.previous()),
        }}
      />
    </section>
  );
}
