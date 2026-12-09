import ProductionForm from '../components/production/ProductionForm';
import type { FarmPlot } from '../api/sources';
import WorkspaceDialog from '../components/shared/WorkspaceDialog';
import { useUnsavedChanges, useDiscardChanges } from '../components/shared/UnsavedChanges';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { batches as batchesApi, farms as farmsApi } from '../api';
import type { Batch } from '../domains/source/types';
import { StatusBadge, fmtDate } from '../components/shared/helpers';
import { useAuthCtx } from '../components/auth/AuthProvider';
import { useToast } from '../components/shared/ToastProvider';
import Layout from '../components/layout/Layout';
import { SkeletonTable } from '../components/shared/Skeleton';
import EmptyState from '../components/shared/EmptyState';
import { Search, X } from 'lucide-react';
import { useCatalogPage } from '../components/catalog/useCatalogPage';
import PageNavigation from '../components/catalog/PageNavigation';
import FarmPicker from '../components/catalog/FarmPicker';
const activities: Record<string, string> = {
  harvest: 'Harvest',
  intake: 'Supplier intake',
  process: 'Process',
  blend: 'Aggregate or blend',
  package: 'Pack or split',
  repack: 'Repack',
  unknown: 'Unknown',
};
const readiness: Record<string, string> = {
  ready: 'Ready to use',
  no_stock: 'No stock available here',
  recalled: 'On recall hold',
  needs_release: 'Release this batch first',
  needs_source: 'Source or field plot missing',
  committed: 'Stock listed or reserved',
};
function Err({ msg }: { msg: string }) {
  return <p role="alert">{msg}</p>;
}
export default function BatchesPage() {
  const navigate = useNavigate();
  const { user, canDo } = useAuthCtx();
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  const [activity, setActivity] = useState('');
  const [farmName, setFarmName] = useState('');
  const [plot, setPlot] = useState('');
  const [crop, setCrop] = useState('');
  const [sort, setSort] = useState('newest');
  const page = useCatalogPage(batchesApi.page, { search, activity, farmName, plot, crop, sort });
  const { items: data, loading, error, refresh: refetch } = page;
  const batches = data as Batch[];
  const filtered = batches;

  // Create batch modal
  const [showCreate, setShowCreate] = useState(false);
  const [showProduction, setShowProduction] = useState(false);
  const [harvestPlot, setHarvestPlot] = useState('');
  const [plots, setPlots] = useState<FarmPlot[]>([]);
  const [plotCursor, setPlotCursor] = useState<string | null>(null);
  const [plotNext, setPlotNext] = useState<string | null>(null);
  const [plotError, setPlotError] = useState('');

  const [cbFarmId, setCbFarmId] = useState('');
  const [cbCrop, setCbCrop] = useState('');
  const [cbHarvestDate, setCbHarvestDate] = useState('');
  const [cbQty, setCbQty] = useState('');
  const [cbMoisture, setCbMoisture] = useState('');
  const [cbGrade, setCbGrade] = useState('');
  const [cbLoading, setCbLoading] = useState(false);
  const [cbError, setCbError] = useState('');
  const [createdBatch, setCreatedBatch] = useState<{ id: string; quantityKg: number } | null>(null);
  const [cropChoices, setCropChoices] = useState<string[]>([]);
  const [cropReadError, setCropReadError] = useState('');
  const [cropLoading, setCropLoading] = useState(false);
  useEffect(() => {
    let active = true;
    setCropChoices([]);
    setCropReadError('');
    if (!cbFarmId) {
      setCropLoading(false);
      return;
    }
    setCropLoading(true);
    farmsApi
      .plotsSummary(cbFarmId)
      .then((result) => {
        if (!active) return;
        if (!Array.isArray(result.crops) || !result.crops.every((crop) => typeof crop === 'string'))
          throw new Error('Plot crop details unavailable');
        const crops = [...new Set(result.crops.map((crop) => crop.trim()).filter(Boolean))];
        setCropChoices(crops);
        if (crops.length === 1) setCbCrop(crops[0]);
      })
      .catch(() => {
        if (active)
          setCropReadError(
            'Plot crops could not be loaded. Enter and verify the crop against the selected farm plots.',
          );
      })
      .finally(() => {
        if (active) setCropLoading(false);
      });
    return () => {
      active = false;
    };
  }, [cbFarmId]);

  useEffect(() => {
    let active = true;
    if (!cbFarmId || !showCreate) return;
    farmsApi
      .plotsPage(cbFarmId, { limit: '50', ...(plotCursor ? { cursor: plotCursor } : {}) })
      .then((result) => {
        if (
          !result ||
          !Array.isArray(result.items) ||
          typeof result.hasMore !== 'boolean' ||
          !(
            result.nextCursor === null ||
            (typeof result.nextCursor === 'string' && result.nextCursor.length > 0)
          ) ||
          result.hasMore !== (result.nextCursor !== null)
        )
          throw new Error('Invalid field plot response.');
        if (active) {
          setPlots((current) => (plotCursor ? [...current, ...result.items] : result.items));
          setPlotNext(result.nextCursor);
          setPlotError('');
        }
      })
      .catch((error: Error) => {
        if (active) setPlotError(error.message);
      });
    return () => {
      active = false;
    };
  }, [cbFarmId, showCreate, plotCursor]);

  useUnsavedChanges(
    Boolean(
      showCreate && (cbFarmId || cbCrop.trim() || cbHarvestDate || cbQty || cbMoisture || cbGrade),
    ),
    'Harvest batch',
  );

  const discardBatch = useDiscardChanges(
    Boolean(cbFarmId || cbCrop.trim() || cbHarvestDate || cbQty || cbMoisture || cbGrade),
  );
  const closeBatch = () =>
    discardBatch(() => {
      setShowCreate(false);
      setCbFarmId('');
      setHarvestPlot('');
      setPlotCursor(null);
      setPlotNext(null);
      setPlots([]);
      setCbCrop('');
      setCbHarvestDate('');
      setCbQty('');
      setCbMoisture('');
      setCbGrade('');
      setCbError('');
    });

  const handleCreateBatch = async () => {
    if (cropLoading) return;
    if (!cbFarmId || !cbCrop.trim() || !cbHarvestDate || !cbQty || !(Number(cbQty) > 0)) {
      setCbError('Farm, crop, harvest date, and quantity are required');
      return;
    }
    const selectedCrops = plots.find((plot) => plot.id === harvestPlot)?.crops ?? [];
    if (
      selectedCrops.length &&
      !selectedCrops.some((crop) => crop.trim().toLowerCase() === cbCrop.trim().toLowerCase())
    ) {
      setCbError('The crop does not match the selected field plot. Check the source records.');
      return;
    }
    setCbLoading(true);
    setCbError('');
    try {
      const batch = await batchesApi.create({
        farmId: cbFarmId,
        plotIds: harvestPlot ? [harvestPlot] : undefined,
        crop: cbCrop.trim(),
        harvestDate: cbHarvestDate,
        quantityKg: Number(cbQty),
        moisturePercent: cbMoisture ? Number(cbMoisture) : undefined,
        grade: cbGrade || undefined,
      });
      setShowCreate(false);
      setCbFarmId('');
      setHarvestPlot('');
      setPlotCursor(null);
      setPlotNext(null);
      setPlots([]);
      setCbCrop('');
      setCbHarvestDate('');
      setCbQty('');
      setCbMoisture('');
      setCbGrade('');
      setCreatedBatch({ id: batch.id, quantityKg: Number(cbQty) });
      refetch();
      toast('success', 'Batch created successfully');
    } catch (e: any) {
      setCbError(e.message);
    } finally {
      setCbLoading(false);
    }
  };

  if (showProduction)
    return (
      <Layout currentPage="Production">
        <button type="button" className="btn mb-4" onClick={() => setShowProduction(false)}>
          Back to batches
        </button>
        <ProductionForm
          key={`${user?.organizationId}.${user?.id}`}
          draftOwner={`${user?.organizationId}.${user?.id}`}
          onViewBatch={(batchId) => navigate(`/batches/${batchId}`)}
          onCreated={(batchId) => navigate(`/batches/${batchId}`)}
        />
      </Layout>
    );

  return (
    <Layout currentPage="batches">
      <PageNavigation label="batches" page={page} />
      <button className="btn btn-sm" disabled={loading} onClick={refetch}>
        Retry batches
      </button>
      <div className="table-wrap">
        <div className="flex flex-wrap items-center gap-3 mb-3">
          <div className="relative flex-1 min-w-[180px]">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted"
            />
            <input
              type="text"
              aria-label="Search batches"
              maxLength={80}
              placeholder="Search batches…"
              className="form-input pl-8"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <label className="block">
            Activity
            <select
              className="form-select"
              value={activity}
              onChange={(event) => setActivity(event.target.value)}
            >
              <option value="">All activities</option>
              {Object.entries(activities).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <div className="text-xs text-text-muted">
            {filtered.length} on this page · batch{filtered.length !== 1 ? 'es' : ''}
          </div>
          {canDo('batch.create') && canDo('holding.create') && (
            <button className="btn btn-sm" onClick={() => setShowProduction(true)}>
              Record production
            </button>
          )}
          {canDo('batch.create') && (
            <button className="btn btn-sm btn-primary" onClick={() => setShowCreate(true)}>
              + Create Batch
            </button>
          )}
        </div>
        <div className="mb-3 flex flex-wrap gap-3">
          <label>
            Farm
            <input
              className="form-input"
              maxLength={80}
              value={farmName}
              onChange={(event) => setFarmName(event.target.value)}
              placeholder="e.g. Akwapim Spice Farm"
            />
          </label>
          <label>
            Field plot
            <input
              className="form-input"
              maxLength={80}
              value={plot}
              onChange={(event) => setPlot(event.target.value)}
              placeholder="e.g. GIN-PLOT-B"
            />
          </label>
          <label>
            Crop
            <input
              className="form-input"
              maxLength={80}
              value={crop}
              onChange={(event) => setCrop(event.target.value)}
              placeholder="e.g. Ginger"
            />
          </label>
          <label>
            Sort batches
            <select
              className="form-select"
              aria-label="Sort batches"
              value={sort}
              onChange={(event) => setSort(event.target.value)}
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="heaviest">Heaviest first</option>
              <option value="lightest">Lightest first</option>
            </select>
          </label>
        </div>
        {loading ? (
          <SkeletonTable rows={5} cols={7} />
        ) : error ? (
          <Err msg={error} />
        ) : (
          <table>
            <thead>
              <tr>
                <th>Batch ID</th>
                <th>Product and activity</th>
                <th>Source</th>
                <th>Recorded date</th>
                <th>Batch / available holdings (kg)</th>
                <th>Grade</th>
                {canDo('batch.create') && <th>Use in production</th>}
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.length > 0 ? (
                filtered.map((b) => (
                  <tr
                    key={b.id}
                    className="cursor-pointer hover:bg-brand-500/5"
                    onClick={() => navigate(`/batches/${b.id}`)}
                  >
                    <td className="font-mono text-[11px]">{b.id.slice(0, 13)}…</td>
                    <td>
                      {b.crop}
                      <br />
                      {activities[b.activity ?? 'unknown']}
                      {b.production_reference && <> · {b.production_reference}</>}
                    </td>
                    <td className="text-text-primary font-medium">
                      {b.farm_name ?? b.source_name ?? 'Source unavailable'}
                      {b.plot_codes?.length ? (
                        <>
                          <br />
                          {b.plot_codes.join(', ')}
                        </>
                      ) : b.activity === 'harvest' ? (
                        <>
                          <br />
                          Field plot missing
                        </>
                      ) : null}
                    </td>
                    <td>
                      {fmtDate(b.harvest_date)}
                      <br />
                      {b.activity === 'harvest'
                        ? 'Harvest'
                        : b.activity === 'intake'
                          ? 'Intake'
                          : b.activity === 'unknown'
                            ? 'Date recorded'
                            : 'Production'}
                    </td>
                    <td>
                      {Number(b.quantity_kg).toLocaleString()} /{' '}
                      {Number(b.held_available_kg ?? 0).toLocaleString()}
                    </td>
                    <td>{b.grade || '—'}</td>
                    {canDo('batch.create') && (
                      <td>{readiness[b.production_readiness ?? ''] ?? 'Unknown'}</td>
                    )}
                    <td>
                      <StatusBadge status={b.organic_claim_status} />
                    </td>
                    <td>
                      {b.current_holder_id === user?.organizationId && canDo('batch.create') ? (
                        <span className="badge badge-green font-mono text-[10px]">
                          You hold this
                        </span>
                      ) : (
                        <span className="text-text-muted text-[10px]">Details →</span>
                      )}
                    </td>
                  </tr>
                ))
              ) : !search && !activity && page.pageNumber === 1 ? (
                <tr>
                  <td colSpan={99}>
                    <EmptyState
                      icon="📦"
                      title="No batches yet"
                      description="Create a batch after harvesting to begin the traceability chain."
                      action={
                        canDo('batch.create') ? (
                          <button
                            className="btn btn-sm btn-primary"
                            onClick={() => setShowCreate(true)}
                          >
                            + Create Batch
                          </button>
                        ) : undefined
                      }
                    />
                  </td>
                </tr>
              ) : (
                <tr>
                  <td colSpan={99}>
                    <EmptyState
                      icon="🔍"
                      title="No batches match"
                      description="Try adjusting your search."
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Create Batch Modal */}
      {showCreate && (
        <WorkspaceDialog label="Create Batch" onClose={() => !cbLoading && closeBatch()}>
          <div className="modal">
            <div className="flex items-start justify-between mb-2">
              <div>
                <div className="modal-title">Create Batch</div>
              </div>
              <button
                aria-label="Close dialog"
                type="button"
                className="btn btn-sm"
                onClick={closeBatch}
              >
                <X size={14} />
              </button>
            </div>
            <div className="space-y-3">
              <FarmPicker
                value={cbFarmId}
                owned
                disabled={cbLoading}
                onChange={(farm) => {
                  setCbFarmId(farm?.id || '');
                  setHarvestPlot('');
                  setPlots([]);
                  setPlotCursor(null);
                  setPlotNext(null);

                  setCbCrop('');
                }}
              />
              {cbFarmId && (
                <>
                  <label className="block">
                    Harvest plot
                    <select
                      className="form-select"
                      value={harvestPlot}
                      disabled={cbLoading}
                      onChange={(event) => {
                        const plot = plots.find((item) => item.id === event.target.value);
                        setHarvestPlot(event.target.value);
                        if (plot?.crops.length === 1) setCbCrop(plot.crops[0]);
                      }}
                    >
                      <option value="">Choose a plot for production tracing</option>
                      {plots.map((plot) => (
                        <option key={plot.id} value={plot.id}>
                          {plot.plot_code}
                        </option>
                      ))}
                    </select>
                  </label>
                  {plotNext && (
                    <button type="button" className="btn" onClick={() => setPlotCursor(plotNext)}>
                      Load more plots
                    </button>
                  )}
                  {plotError && <p role="alert">{plotError}</p>}
                </>
              )}
              <input
                type="date"
                className="form-input"
                value={cbHarvestDate}
                onChange={(e) => setCbHarvestDate(e.target.value)}
              />
              <input
                type="text"
                inputMode="decimal"
                className="form-input"
                placeholder="Quantity (kg) *"
                value={cbQty || ''}
                onChange={(e) => setCbQty(e.target.value)}
              />
              <input
                className="form-input"
                aria-label="Batch crop"
                placeholder="Crop from the selected field plot *"
                list="farm-crop-options"
                value={cbCrop}
                onChange={(e) => setCbCrop(e.target.value)}
                disabled={cropLoading}
              />
              <datalist id="farm-crop-options">
                {(plots.find((plot) => plot.id === harvestPlot)?.crops ?? cropChoices).map(
                  (crop) => (
                    <option key={crop} value={crop} />
                  ),
                )}
              </datalist>
              {cropLoading && <p role="status">Reading crops from the farm plots…</p>}
              {cropReadError && <p role="alert">{cropReadError}</p>}
              {!cropLoading && !cropReadError && cbFarmId && (
                <p className="text-xs text-text-muted">
                  {cropChoices.length === 1
                    ? 'Crop filled from the selected farm’s plots. Confirm it describes this harvest.'
                    : cropChoices.length > 1
                      ? 'This farm has multiple crops. Choose or enter the crop harvested for this batch.'
                      : 'No crop is recorded on the farm plots. Enter the crop harvested for this batch.'}
                </p>
              )}
              <input
                type="number"
                step="0.1"
                className="form-input"
                placeholder="Moisture %"
                value={cbMoisture}
                onChange={(e) => setCbMoisture(e.target.value)}
              />
              <input
                className="form-input"
                placeholder="Grade (e.g. Grade A)"
                value={cbGrade}
                onChange={(e) => setCbGrade(e.target.value)}
              />
              {cbError && (
                <div className="bg-red-900/10 border border-red-500/30 rounded-sm px-3 py-2 text-xs text-red-400">
                  {cbError}
                </div>
              )}
              <div className="flex gap-2 pt-1">
                <button
                  className="btn flex-1 justify-center"
                  onClick={closeBatch}
                  disabled={cbLoading}
                >
                  Cancel
                </button>
                <button
                  className="btn btn-primary flex-1 justify-center"
                  onClick={handleCreateBatch}
                  disabled={cbLoading}
                >
                  {cbLoading ? 'Creating…' : 'Create Batch'}
                </button>
              </div>
            </div>
          </div>
        </WorkspaceDialog>
      )}

      {createdBatch && (
        <WorkspaceDialog label="Batch created" onClose={() => setCreatedBatch(null)}>
          <div className="modal">
            <div className="text-center py-6">
              <div className="text-3xl mb-3">📦</div>
              <div className="text-lg font-semibold text-brand-400 mb-1">Batch Created!</div>
              <p className="text-xs text-text-muted mb-5">
                Recorded harvest weight · {createdBatch.quantityKg} kg
              </p>
              <div className="flex gap-2 justify-center">
                <button className="btn" onClick={() => setCreatedBatch(null)}>
                  Done
                </button>
                <button
                  className="btn btn-primary"
                  onClick={() => {
                    setCreatedBatch(null);
                    navigate(`/batches/${createdBatch.id}`);
                  }}
                >
                  List on Marketplace →
                </button>
              </div>
            </div>
          </div>
        </WorkspaceDialog>
      )}
    </Layout>
  );
}
