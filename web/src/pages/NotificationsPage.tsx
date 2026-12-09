import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Bell, CheckCircle2, Clock3 } from 'lucide-react';
import { notificationRefresh, publishNotificationCount } from '../api/notificationRefresh';
import { Link, Navigate } from 'react-router-dom';
import Layout from '../components/layout/Layout';
import { useAuthCtx } from '../components/auth/AuthProvider';
import { notifications, type NoticePage } from '../api/notifications';
export default function NotificationsPage() {
  const { user } = useAuthCtx();
  if (!user) return <Navigate to="/login" replace />;
  return <CurrentNotifications key={`${user.id}:${user.organizationId}`} />;
}
function CurrentNotifications() {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [page, setPage] = useState<NoticePage | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<{ currentCount: number; unreadCount: number } | null>(
    null,
  );
  const [pendingRead, setPendingRead] = useState<{ fingerprint: string; read: boolean } | null>(
    null,
  );
  const sequence = useRef(0);
  const refreshQueued = useRef(false);
  const inFlight = useRef(false);
  async function load(cursor?: string, quiet = false) {
    if (quiet && document.hidden) return;
    if (quiet && inFlight.current) {
      refreshQueued.current = true;
      return;
    }
    inFlight.current = true;
    const request = ++sequence.current;
    if (!quiet) {
      setBusy(true);
      setError('');
    }
    try {
      const next = await notifications.page(filter, cursor);
      if (request === sequence.current) {
        if (!quiet) setError('');
        setPage(next);
        setSummary(next);
        publishNotificationCount(next.unreadCount);
      }
    } catch (cause) {
      if (!quiet && request === sequence.current) {
        setPage(null);
        setError(cause instanceof Error ? cause.message : 'Notifications unavailable');
      }
    } finally {
      if (request === sequence.current) {
        inFlight.current = false;
        setBusy(false);
        if (refreshQueued.current) {
          refreshQueued.current = false;
          void load(undefined, true);
        }
      }
    }
  }
  useEffect(() => {
    void load();
    const refresh = () => void load(undefined, true);
    window.addEventListener(notificationRefresh, refresh);
    return () => {
      window.removeEventListener(notificationRefresh, refresh);
      sequence.current++;
      refreshQueued.current = false;
    };
  }, [filter]);
  async function toggle(fingerprint: string, read: boolean) {
    inFlight.current = true;
    sequence.current++;
    setPendingRead({ fingerprint, read });
    setBusy(true);
    setError('');
    try {
      await notifications.read(fingerprint, read);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Read receipt unavailable');
      setBusy(false);
    } finally {
      inFlight.current = false;
      setPendingRead(null);
      if (refreshQueued.current) {
        refreshQueued.current = false;
        void load(undefined, true);
      }
    }
  }
  return (
    <Layout currentPage="notifications">
      <div className="mx-auto max-w-4xl space-y-5">
        <section className="rounded-2xl border border-border bg-surface p-5 sm:p-7">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-emerald-500/10 p-3 text-emerald-500">
              <Bell size={21} aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-xl font-bold">Your activity</h2>
              <p className="text-sm text-text-muted">
                See what changed, what needs your attention, and what you’re waiting for.
              </p>
            </div>
          </div>
          <p className="mt-4 text-sm font-semibold" aria-live="polite">
            {summary
              ? `${summary.unreadCount} unread of ${summary.currentCount} current notices`
              : busy
                ? 'Checking for updates…'
                : 'Unread count unavailable'}
          </p>
        </section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm">
            Show notices{' '}
            <select
              className="rounded-lg border border-border bg-surface px-3 py-2"
              value={filter}
              disabled={busy}
              onChange={(event) => setFilter(event.target.value as 'all' | 'unread')}
            >
              <option value="all">All current notices</option>
              <option value="unread">Unread current notices</option>
            </select>
          </label>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void load()}>
            Refresh notifications
          </button>
        </div>
        {error && (
          <div role="alert">
            {error}{' '}
            <button type="button" disabled={busy} onClick={() => void load()}>
              Retry notifications
            </button>
          </div>
        )}
        {busy && <p role="status">Loading notifications…</p>}
        {page?.items.length === 0 && (
          <p>No {filter === 'unread' ? 'unread ' : ''}current notices.</p>
        )}
        {page?.items.map((item) => (
          <article
            key={item.fingerprint}
            className={`space-y-3 rounded-2xl border bg-surface p-5 ${item.read ? 'border-border' : 'border-emerald-500/60'}`}
          >
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
              {item.requiresAction ? (
                <ArrowRight size={14} aria-hidden="true" />
              ) : item.responsibleParty === 'other' ? (
                <Clock3 size={14} aria-hidden="true" />
              ) : (
                <CheckCircle2 size={14} aria-hidden="true" />
              )}
              <span>
                {item.responsibleParty === 'you'
                  ? 'Action required from you'
                  : item.responsibleParty === 'other'
                    ? 'Waiting on another party'
                    : 'No action required'}
              </span>
              {!item.read && (
                <span className="rounded-full bg-emerald-500/10 px-2 py-0.5">Unread</span>
              )}
            </div>
            <h2 className="text-lg font-semibold">{item.title}</h2>
            <p className="text-sm text-text-muted">{item.description}</p>
            <Link className="btn btn-sm" to={item.actionPath}>
              {item.actionLabel} <ArrowRight size={15} aria-hidden="true" />
            </Link>
            <label className="block text-xs text-text-muted">
              <input
                type="checkbox"
                checked={
                  pendingRead?.fingerprint === item.fingerprint ? pendingRead.read : item.read
                }
                disabled={busy}
                onChange={(event) => void toggle(item.fingerprint, event.target.checked)}
              />{' '}
              Mark “{item.title}” as read
            </label>
            {pendingRead?.fingerprint === item.fingerprint && (
              <p role="status">Saving read status…</p>
            )}
          </article>
        ))}
        {page?.hasMore && (
          <button type="button" disabled={busy} onClick={() => void load(page.nextCursor!)}>
            Next notices
          </button>
        )}
      </div>
    </Layout>
  );
}
