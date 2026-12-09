import BatchJourney from '../components/recalls/BatchJourney';
import WorkspaceDialog from '../components/shared/WorkspaceDialog';
import { useUnsavedChanges, useDiscardChanges } from '../components/shared/UnsavedChanges';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, GitBranch, PackagePlus, Plus, Sprout, Truck, X } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import RecallRegister from '../components/catalog/RecallRegister';
import ConfirmDialog from '../components/shared/ConfirmDialog';
import Layout from '../components/layout/Layout';
import { recalls as recallsApi, traceability } from '../api';
import type {
  MaterialLot,
  RecallImpactResult,
  TraceBackResult,
} from '../domains/traceability/types';
import { useToast } from '../components/shared/ToastProvider';
import { useAuthCtx } from '../components/auth/AuthProvider';

export default function RecallCenterPage() {
  const { toast } = useToast();
  const { canDo, user } = useAuthCtx();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const originPlotId = searchParams.get('originPlotId') || undefined;
  const requestedBatch = searchParams.get('batch') || '';
  const requestedQuantity = Number(searchParams.get('quantity'));
  const canManageRecalls = canDo('recall.manage');
  const canInvestigate = canDo('batch.read');
  const [traceError, setTraceError] = useState('');
  const [recallVersion, setRecallVersion] = useState(0);
  const [lots, setLots] = useState<MaterialLot[]>([]);
  const [lotLoading, setLotLoading] = useState(true);
  const [lotSearchDraft, setLotSearchDraft] = useState('');
  const [lotSearch, setLotSearch] = useState('');
  const [lotKind, setLotKind] = useState('');
  const [lotCursors, setLotCursors] = useState<(string | undefined)[]>([undefined]);
  const [lotNextCursor, setLotNextCursor] = useState<string | null>(null);
  const [lotRefresh, setLotRefresh] = useState(0);
  const [error, setError] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deadlineHours, setDeadlineHours] = useState('24');
  const [referenceCode, setReferenceCode] = useState('');
  const [activationReview, setActivationReview] = useState<{
    referenceCode: string;
    title: string;
    reason: string;
    instructions: string;
    severity: 'advisory' | 'warning' | 'critical';
    acknowledgementDeadlineHours: number;
    originPlotId?: string;
    lots: { lotId: string; quantityKg: number | undefined }[];
  } | null>(null);
  const [title, setTitle] = useState('');
  const [reason, setReason] = useState('');
  const [instructions, setInstructions] = useState(
    'Stop distribution and hold the affected lot. Contact the issuing organization for instructions.',
  );
  const [severity, setSeverity] = useState<'advisory' | 'warning' | 'critical'>('warning');
  const [recallLotId, setRecallLotId] = useState('');
  const [recallQuantity, setRecallQuantity] = useState('');
  const [traceMode, setTraceMode] = useState<'trace-back' | 'trace-forward'>('trace-forward');
  const [selectedLotId, setSelectedLotId] = useState('');
  const [traceQuantity, setTraceQuantity] = useState('');
  const [showTraceQuantity, setShowTraceQuantity] = useState(false);
  const [traceCheckError, setTraceCheckError] = useState<{
    message: string;
    detail?: string;
  } | null>(null);
  const [traceBusy, setTraceBusy] = useState(false);
  const traceRequest = useRef(0);
  const [traceAnswer, setTraceAnswer] = useState<{
    actorId?: string;
    result: TraceBackResult | RecallImpactResult;
  } | null>(null);
  const [forwardTrace, setForwardTrace] = useState<{
    batch: MaterialLot;
    result: RecallImpactResult;
    quantity: string;
  } | null>(null);
  const traceResult = traceAnswer?.actorId === user?.id ? traceAnswer?.result : undefined;
  const selectedLot = lots.find((lot) => lot.id === selectedLotId);

  const dirty =
    showCreate &&
    (referenceCode !== '' ||
      title !== '' ||
      reason !== '' ||
      recallQuantity !== '' ||
      recallLotId !== (lots[0]?.id || '') ||
      deadlineHours !== '24' ||
      severity !== 'warning' ||
      instructions !==
        'Stop distribution and hold the affected lot. Contact the issuing organization for instructions.');
  const clearUnsaved = useUnsavedChanges(dirty, 'Recall activation');
  const discard = useDiscardChanges(dirty);
  const closeCreate = () => {
    if (!busy)
      discard(() => {
        setShowCreate(false);
        setReferenceCode('');
        setTitle('');
        setReason('');
        setRecallQuantity('');
        setDeadlineHours('24');
        setSeverity('warning');
        setInstructions(
          'Stop distribution and hold the affected lot. Contact the issuing organization for instructions.',
        );
      });
  };
  const refresh = () => setRecallVersion((value) => value + 1);

  useEffect(() => {
    setLotCursors([undefined]);
    setLotSearch(requestedBatch);
    setLotKind('');
    setLotSearchDraft(requestedBatch);
    if (requestedBatch) setTraceMode('trace-back');
  }, [user?.id, requestedBatch]);

  useEffect(() => {
    let active = true;
    setLotLoading(true);
    setTraceBusy(false);
    setTraceError('');
    setTraceCheckError(null);
    setShowTraceQuantity(false);
    setLots([]);
    setSelectedLotId('');
    setRecallLotId('');
    setTraceAnswer(null);
    setLotNextCursor(null);
    setTraceQuantity('');
    setRecallQuantity('');
    if (!canInvestigate) {
      setLotLoading(false);
      return;
    }
    traceability
      .listLotPage(lotSearch, lotCursors[lotCursors.length - 1], lotKind)
      .then((page) => {
        if (!active) return;
        setLots(page.items);
        setLotNextCursor(page.nextCursor);
        setSelectedLotId(page.items[0]?.id || '');
        const batch = page.items.find((item) => item.batchId === requestedBatch);
        if (
          batch &&
          lotSearch === requestedBatch &&
          requestedQuantity > 0 &&
          requestedQuantity <= batch.quantityKg
        ) {
          setSelectedLotId(batch.id);
          setTraceQuantity(String(requestedQuantity));
          setShowTraceQuantity(true);
        }
        setRecallLotId(page.items[0]?.id || '');
      })
      .catch((err) => {
        if (active) setTraceError(err.message);
      })
      .finally(() => {
        if (active) setLotLoading(false);
      });
    return () => {
      active = false;
      traceRequest.current += 1;
    };
  }, [
    canInvestigate,
    lotSearch,
    lotKind,
    lotCursors,
    lotRefresh,
    user?.id,
    requestedBatch,
    requestedQuantity,
  ]);

  const calculateTrace = async () => {
    if (!selectedLot || traceBusy) return;
    setForwardTrace(null);
    setTraceAnswer(null);
    setTraceCheckError(null);
    const quantity = traceQuantity ? Number(traceQuantity) : undefined;
    if (
      quantity !== undefined &&
      (!Number.isFinite(quantity) || quantity <= 0 || quantity > selectedLot.quantityKg)
    ) {
      setTraceCheckError({
        message: `Enter an amount greater than 0 and up to ${Number(selectedLot.quantityKg).toLocaleString()} kg.`,
      });
      return;
    }
    setTraceBusy(true);
    const actorId = user?.id;
    const request = ++traceRequest.current;
    try {
      const result =
        traceMode === 'trace-back'
          ? await traceability.traceBack(selectedLot.id, quantity)
          : await traceability.traceForward(selectedLot.id, quantity);
      if (request === traceRequest.current) setTraceAnswer({ actorId, result });
    } catch (err: unknown) {
      if (request !== traceRequest.current) return;
      const detail = err instanceof Error ? err.message : undefined;
      setTraceCheckError({
        message:
          'We could not finish this check. Keep any goods you are worried about on hold and tell your recall team.',
        detail,
      });
    } finally {
      if (request === traceRequest.current) setTraceBusy(false);
    }
  };

  const inspectBatchInputs = async (lot: MaterialLot) => {
    if (traceBusy || traceResult?.direction !== 'trace-forward' || !selectedLot) return;
    setForwardTrace({ batch: selectedLot, result: traceResult, quantity: traceQuantity });
    setTraceMode('trace-back');
    setTraceQuantity('');
    setShowTraceQuantity(false);
    setTraceCheckError(null);
    setLots((current) => (current.some(({ id }) => id === lot.id) ? current : [lot, ...current]));
    setSelectedLotId(lot.id);
    setTraceBusy(true);
    const actorId = user?.id;
    const request = ++traceRequest.current;
    try {
      const result = await traceability.traceBack(lot.id);
      if (request === traceRequest.current) setTraceAnswer({ actorId, result });
    } catch (err: unknown) {
      if (request !== traceRequest.current) return;
      setTraceAnswer(null);
      setTraceCheckError({
        message:
          'We could not finish this check. Keep any goods you are worried about on hold and tell your recall team.',
        detail: err instanceof Error ? err.message : undefined,
      });
    } finally {
      if (request === traceRequest.current) setTraceBusy(false);
    }
  };

  const returnToForwardTrace = () => {
    if (!forwardTrace) return;
    setLots((current) =>
      current.some(({ id }) => id === forwardTrace.batch.id)
        ? current
        : [forwardTrace.batch, ...current],
    );
    setSelectedLotId(forwardTrace.batch.id);
    setTraceMode('trace-forward');
    setTraceQuantity(forwardTrace.quantity);
    setShowTraceQuantity(Boolean(forwardTrace.quantity));
    setTraceCheckError(null);
    setTraceAnswer({ actorId: user?.id, result: forwardTrace.result });
    setForwardTrace(null);
  };

  const reviewActivation = () => {
    const quantity = recallQuantity ? Number(recallQuantity) : undefined;
    if (!referenceCode || !title || !reason || !instructions || (!recallLotId && !originPlotId)) {
      setError('Reference, title, reason, instructions and a suspect lot are required.');
      return;
    }
    if (quantity !== undefined && (!Number.isFinite(quantity) || quantity <= 0)) {
      setError('Suspect quantity must be a positive number.');
      return;
    }
    if (
      !Number.isInteger(Number(deadlineHours)) ||
      Number(deadlineHours) < 1 ||
      Number(deadlineHours) > 168
    ) {
      setError('Acknowledgement deadline must be between 1 and 168 whole hours.');
      return;
    }
    setError('');
    setActivationReview({
      referenceCode,
      title,
      reason,
      instructions,
      severity,
      acknowledgementDeadlineHours: Number(deadlineHours),
      originPlotId,
      lots: originPlotId ? [] : [{ lotId: recallLotId, quantityKg: quantity }],
    });
  };
  const create = async () => {
    if (!activationReview || busy) return;
    setBusy(true);
    setError('');
    try {
      await recallsApi.create(activationReview);
      setActivationReview(null);
      clearUnsaved();
      setDeadlineHours('24');
      setSeverity('warning');
      setInstructions(
        'Stop distribution and hold the affected lot. Contact the issuing organization for instructions.',
      );
      setShowCreate(false);
      setReferenceCode('');
      setTitle('');
      setReason('');
      setRecallQuantity('');
      toast('success', 'Recall activated — affected material is on hold');
      await refresh();
      setLotRefresh((value) => value + 1);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Layout
      currentPage="recalls"
      actions={
        canManageRecalls ? (
          <button
            className="btn btn-sm btn-danger"
            disabled={traceBusy || (!lots.length && !originPlotId)}
            onClick={() => {
              setError('');
              setShowCreate(true);
            }}
          >
            <Plus size={13} /> Start a recall
          </button>
        ) : undefined
      }
    >
      {canInvestigate && (
        <section className="mb-6 rounded-2xl border border-border bg-surface p-4 sm:p-6">
          <h2 className="text-xl font-semibold">Follow a batch</h2>
          <p className="mt-1 text-sm text-text-secondary">
            A batch is a group of goods with the same code.
          </p>
          <fieldset className="mt-5" disabled={traceBusy}>
            <legend className="mb-2 text-sm font-semibold">1. Pick a question</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  {
                    mode: 'trace-back',
                    Icon: Sprout,
                    title: 'Where did it come from?',
                    hint: 'See what went into this batch.',
                  },
                  {
                    mode: 'trace-forward',
                    Icon: Truck,
                    title: 'Where did it go?',
                    hint: 'See what was made and who got it.',
                  },
                ] as const
              ).map(({ mode, Icon, title, hint }) => (
                <label
                  key={mode}
                  className={`flex min-h-20 cursor-pointer items-center gap-3 rounded-xl border p-3 ${traceMode === mode ? 'border-brand-400 bg-brand-500/10' : 'border-border bg-surface-darker'}`}
                >
                  <input
                    type="radio"
                    name="batch-journey-question"
                    className="accent-brand-400"
                    checked={traceMode === mode}
                    onChange={() => {
                      setTraceMode(mode);
                      setForwardTrace(null);
                      setTraceAnswer(null);
                      setTraceCheckError(null);
                    }}
                  />
                  <Icon className="shrink-0 text-brand-400" size={23} aria-hidden="true" />
                  <span>
                    <span className="block font-semibold">{title}</span>
                    <span className="block text-xs text-text-secondary">{hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <h3 className="mt-5 text-sm font-semibold">2. Pick a batch</h3>
          {canInvestigate && (
            <form
              className="mt-4 flex flex-wrap gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (lotLoading || traceBusy) return;
                setLotCursors([undefined]);
                setLotSearch(lotSearchDraft.trim());
              }}
            >
              <input
                aria-label="Search batches"
                className="form-input min-w-36 flex-1"
                maxLength={80}
                value={lotSearchDraft}
                onChange={(event) => setLotSearchDraft(event.target.value)}
                placeholder="Batch, product, farm or plot"
              />
              <label>
                Batch type
                <select
                  className="form-select"
                  aria-label="Batch type"
                  value={lotKind}
                  disabled={lotLoading || traceBusy}
                  onChange={(event) => {
                    setLotKind(event.target.value);
                    setLotCursors([undefined]);
                  }}
                >
                  <option value="">All batches</option>
                  <option value="source">Harvests and deliveries</option>
                  <option value="production">Processed batches</option>
                  <option value="packaging">Packed batches</option>
                </select>
              </label>
              <button
                type="submit"
                className="btn btn-secondary"
                disabled={lotLoading || traceBusy}
              >
                Search batches
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={lotLoading || traceBusy || lotCursors.length === 1}
                onClick={() => setLotCursors((current) => current.slice(0, -1))}
              >
                Previous batches
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={lotLoading || traceBusy || !lotNextCursor}
                onClick={() => {
                  if (lotNextCursor) setLotCursors((current) => [...current, lotNextCursor]);
                }}
              >
                Next batches
              </button>
            </form>
          )}
          {lotLoading ? (
            <div className="loading">
              <div className="spinner" />
              Finding batches…
            </div>
          ) : lots.length ? (
            <>
              <div className="mt-3 rounded-xl border border-border bg-surface-darker p-3">
                <label className="mb-2 block text-sm font-medium" htmlFor="journey-batch">
                  Batch to check
                </label>
                <select
                  id="journey-batch"
                  size={Math.min(6, lots.length + 1)}
                  disabled={traceBusy}
                  className="form-select"
                  value={selectedLotId}
                  onChange={(event) => {
                    setSelectedLotId(event.target.value);
                    setForwardTrace(null);
                    setTraceQuantity('');
                    setTraceAnswer(null);
                    setTraceCheckError(null);
                  }}
                >
                  <option value="">Choose a batch</option>
                  {lots.map((lot) => (
                    <option key={lot.id} value={lot.id}>
                      {lot.productName} · {lot.sourceLabel ? `${lot.sourceLabel} · ` : ''}
                      {lot.lotCode.startsWith('ORIGIN-')
                        ? lot.lotCode.slice(0, 15) + '…'
                        : lot.lotCode}{' '}
                      · {Number(lot.quantityKg).toLocaleString()} kg
                    </option>
                  ))}
                </select>
                {selectedLot?.sourceLabel && (
                  <p className="mt-2 text-sm text-text-secondary">{selectedLot.sourceLabel}</p>
                )}
                {showTraceQuantity && (
                  <label className="mt-3 block max-w-xs text-sm">
                    How many kg do you want to check?
                    <input
                      disabled={traceBusy}
                      className="form-input mt-1"
                      inputMode="decimal"
                      placeholder="Leave blank to check it all"
                      value={traceQuantity}
                      onChange={(event) => {
                        setTraceQuantity(event.target.value);
                        setTraceAnswer(null);
                        setTraceCheckError(null);
                      }}
                    />
                  </label>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    className="btn btn-primary justify-center"
                    disabled={!selectedLot || traceBusy}
                    onClick={calculateTrace}
                    aria-controls="batch-journey-answer"
                  >
                    {traceBusy ? 'Checking…' : 'Show the journey'}{' '}
                    <ArrowRight size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={!selectedLot || traceBusy}
                    aria-expanded={showTraceQuantity}
                    onClick={() => {
                      setShowTraceQuantity(!showTraceQuantity);
                      if (showTraceQuantity && traceQuantity) {
                        setTraceQuantity('');
                        setTraceAnswer(null);
                      }
                      setTraceCheckError(null);
                    }}
                  >
                    {showTraceQuantity ? 'Check the whole batch' : 'Check part of this batch'}
                  </button>
                </div>
              </div>
              {traceCheckError && (
                <div
                  role="alert"
                  className="mt-3 rounded-lg border border-yellow-500/30 p-3 text-sm text-yellow-200"
                >
                  {traceCheckError.message}
                  {traceCheckError.detail && (
                    <details className="mt-2">
                      <summary>More about this problem</summary>
                      {traceCheckError.detail}
                    </details>
                  )}
                </div>
              )}
              <div id="batch-journey-answer" aria-busy={traceBusy}>
                <span className="sr-only" role="status">
                  {traceResult ? 'The batch journey is ready below.' : ''}
                </span>
                {traceResult && selectedLot && (
                  <BatchJourney
                    batch={selectedLot}
                    result={traceResult}
                    onInspectInputs={
                      traceResult.direction === 'trace-forward' ? inspectBatchInputs : undefined
                    }
                    onReturnToForwardTrace={
                      traceResult.direction === 'trace-back' && forwardTrace
                        ? returnToForwardTrace
                        : undefined
                    }
                  />
                )}
                {traceResult?.direction === 'trace-forward' &&
                  selectedLot &&
                  canManageRecalls &&
                  !originPlotId && (
                    <button
                      type="button"
                      className="btn btn-danger mt-4"
                      onClick={() => {
                        setError('');
                        setRecallLotId(selectedLot.id);
                        setRecallQuantity(traceQuantity);
                        setShowCreate(true);
                      }}
                    >
                      Review a recall for this batch
                    </button>
                  )}
              </div>
            </>
          ) : traceError ? (
            <p role="alert" className="mt-4 text-xs text-amber-300">
              We could not load the batches. Try Search batches again.
            </p>
          ) : lotCursors.length > 1 && !lotSearch ? (
            <p className="mt-4 text-xs text-text-secondary">
              There are no more batches here. Go back or search again.
            </p>
          ) : lotSearch || lotKind ? (
            <p className="mt-4 text-xs text-text-secondary">
              No batches match your search. Try another name or code.
            </p>
          ) : (
            <div className="mt-5 rounded-2xl border border-dashed border-border p-8 text-center">
              <GitBranch size={28} className="mx-auto text-text-muted" />
              <h3 className="mt-4 text-base font-semibold">No batches to check yet</h3>
              <p className="mx-auto mt-2 max-w-xl text-xs leading-5 text-text-muted">
                Add stock or receive goods through a trade to see a batch here.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {canDo('listing.create') ? (
                  <>
                    <button className="btn btn-primary" onClick={() => navigate('/farms')}>
                      <Sprout size={14} />
                      Organic / origin-verified
                    </button>
                    <button className="btn" onClick={() => navigate('/inventory/new')}>
                      <PackagePlus size={14} />
                      Conventional inventory
                    </button>
                  </>
                ) : (
                  <button
                    className="btn btn-primary"
                    onClick={() => navigate(canDo('offer.create') ? '/source/new' : '/home')}
                  >
                    Continue to workspace <ArrowRight size={14} />
                  </button>
                )}
              </div>
            </div>
          )}
        </section>
      )}
      {error && !showCreate && (
        <div
          role="alert"
          className="mb-4 rounded-sm border border-red-500/30 bg-red-900/10 px-3 py-2 text-xs text-red-400"
        >
          {error}
        </div>
      )}
      <RecallRegister key={recallVersion} />

      {showCreate && (
        <WorkspaceDialog label="Start a recall" onClose={closeCreate}>
          <div className="modal">
            <div className="mb-5 flex items-start justify-between">
              <div>
                <div className="modal-title">Start a recall</div>
                <p className="modal-sub mb-0">
                  You can review before sending a public notice. Sending it puts affected goods on
                  hold and updates their public pages.
                </p>
              </div>
              <button
                aria-label="Close dialog"
                type="button"
                className="btn btn-sm"
                onClick={closeCreate}
              >
                <X size={14} />
              </button>
            </div>
            <div className="space-y-3">
              <input
                className="form-input"
                aria-label="Reference code"
                aria-required="true"
                placeholder="Reference code *"
                value={referenceCode}
                onChange={(event) => setReferenceCode(event.target.value)}
              />
              <input
                className="form-input"
                aria-label="Public notice title"
                aria-required="true"
                placeholder="Public notice title *"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
              <textarea
                className="form-input min-h-20"
                aria-label="Reason"
                aria-required="true"
                placeholder="Reason *"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
              <textarea
                className="form-input min-h-24"
                aria-label="Consumer/operator instructions"
                aria-required="true"
                placeholder="Consumer/operator instructions *"
                value={instructions}
                onChange={(event) => setInstructions(event.target.value)}
              />
              <label>
                How many hours do people have to reply?
                <input
                  type="number"
                  min="1"
                  max="168"
                  step="1"
                  aria-label="Acknowledgement deadline hours"
                  value={deadlineHours}
                  onChange={(event) => setDeadlineHours(event.target.value)}
                  className="form-input"
                />
                <span className="text-xs">
                  If someone misses the deadline, follow up. Their goods stay on hold.
                </span>
              </label>
              <select
                className="form-select"
                aria-label="Recall severity"
                value={severity}
                onChange={(event) => setSeverity(event.target.value as typeof severity)}
              >
                <option value="advisory">Advisory</option>
                <option value="warning">Warning</option>
                <option value="critical">Critical</option>
              </select>
              {originPlotId ? (
                <p>
                  Suspect plot {originPlotId}. We will check goods from this plot and anything made
                  from them.
                </p>
              ) : (
                <>
                  <div>
                    <label className="form-label" htmlFor="recall-suspect-lot">
                      Batch with a possible problem *
                    </label>
                    <select
                      id="recall-suspect-lot"
                      aria-required="true"
                      className="form-select"
                      value={recallLotId}
                      onChange={(event) => setRecallLotId(event.target.value)}
                    >
                      <option value="">Choose a batch</option>
                      {lots.map((lot) => (
                        <option key={lot.id} value={lot.id}>
                          {lot.lotCode} · {lot.productName} ·{' '}
                          {Number(lot.quantityKg).toLocaleString()} kg
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="form-label" htmlFor="recall-suspect-quantity">
                      How much may be affected (kg)
                    </label>
                    <input
                      id="recall-suspect-quantity"
                      className="form-input"
                      inputMode="decimal"
                      placeholder="Leave blank for the full lot"
                      value={recallQuantity}
                      onChange={(event) => setRecallQuantity(event.target.value)}
                    />
                    <p className="mt-1 text-[10px] text-text-muted">
                      If affected goods were mixed into another batch, the whole mixed batch may
                      need to be held.
                    </p>
                  </div>
                </>
              )}
              {error && (
                <div className="rounded-sm border border-red-500/30 bg-red-900/10 px-3 py-2 text-xs text-red-400">
                  {error}
                </div>
              )}
              <div className="flex gap-2 pt-2">
                <button className="btn flex-1 justify-center" onClick={closeCreate} disabled={busy}>
                  Cancel
                </button>
                <button
                  className="btn btn-danger flex-1 justify-center"
                  onClick={reviewActivation}
                  disabled={busy}
                >
                  {busy ? 'Reviewing…' : 'Review recall'}
                </button>
              </div>
            </div>
          </div>
        </WorkspaceDialog>
      )}
      <ConfirmDialog
        open={activationReview !== null}
        title="Review recall activation"
        message={
          activationReview
            ? `Activate ${activationReview.referenceCode}: ${activationReview.title}. Batch or plot to check: ${activationReview.originPlotId ? `plot ${activationReview.originPlotId}` : (lots.find((lot) => lot.id === activationReview.lots[0]?.lotId)?.lotCode ?? activationReview.lots[0]?.lotId)}; severity ${activationReview.severity}; Ask people to reply within ${activationReview.acknowledgementDeadlineHours} hours. Reason: ${activationReview.reason}. Instructions: ${activationReview.instructions}. Confirming publishes the notice, puts affected goods on hold, removes them from sale and sends notices where contact is available. BetterTrade checks the affected goods again before publishing.`
            : ''
        }
        confirmLabel="Confirm recall activation"
        danger
        error={error}
        loading={busy}
        onConfirm={() => void create()}
        onCancel={() => {
          if (!busy) setActivationReview(null);
        }}
      />
    </Layout>
  );
}
