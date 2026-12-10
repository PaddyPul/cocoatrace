import RouteCountrySelect from '../components/shared/RouteCountrySelect';
import WorkspaceDialog from '../components/shared/WorkspaceDialog';
import PlatformRoleNotice from '../components/shared/PlatformRoleNotice';
import { useUnsavedChanges, useDiscardChanges } from '../components/shared/UnsavedChanges';
import TransportTiming from '../components/transport/TransportTiming';
import DispatchAcknowledgement from '../components/transport/DispatchAcknowledgement';
import { safeExternalHttpsUrl } from '../security/externalUrls';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { shipments } from '../api';
import { StatusBadge, fmtDate } from '../components/shared/helpers';
import { useAuthCtx } from '../components/auth/AuthProvider';
import { useToast } from '../components/shared/ToastProvider';
import Layout from '../components/layout/Layout';
import { ArrowLeft, Calendar, ExternalLink, FileText, MapPin, Plus, Ship, X } from 'lucide-react';
import { SkeletonDetail } from '../components/shared/Skeleton';

const MILESTONES = [
  'planning',
  'booked',
  'cargo_ready',
  'export_cleared',
  'picked_up',
  'warehouse_received',
  'handed_over',
  'port_received',
  'loaded',
  'departed',
  'arrived',
  'customs_cleared',
  'unloaded',
  'delivered',
];
const LABELS: Record<string, string> = {
  export_cleared: 'Export Clearance Confirmed (if applicable)',
  unloaded: 'Unloaded at Destination',
  planning: 'Planning',
  booked: 'Transport Booked',
  cargo_ready: 'Cargo Ready',
  handed_over: 'Origin Handover Confirmed',
  loaded: 'Origin Loading Confirmed',
  departed: 'Departed Origin',
  arrived: 'Arrived at Destination',
  customs_cleared: 'Customs / Border Cleared',
  delivered: 'Delivered',
};

export default function ShipmentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, canDo } = useAuthCtx();
  const { toast } = useToast();
  const [data, setData] = useState<{
    shipment: any;
    milestones: any[];
    permissions: {
      canArrange: boolean;
      supported: boolean;
      milestones: string[];
      guidedMilestones?: string[];
      domestic?: boolean;
      responsibilities: Record<string, string | null>;
    };
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [readAttempt, setReadAttempt] = useState(0);

  const [showDetails, setShowDetails] = useState(false);
  const [details, setDetails] = useState<any>({});
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState('');

  const [showMilestone, setShowMilestone] = useState(false);
  const [milestone, setMilestone] = useState('');
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');
  const [milestoneLoading, setMilestoneLoading] = useState(false);
  const [milestoneError, setMilestoneError] = useState('');
  const [dispatchBlocked, setDispatchBlocked] = useState(false);
  const [exceptionReason, setExceptionReason] = useState('');

  const [detailsBaseline, setDetailsBaseline] = useState('{}');
  const detailsDirty = showDetails && JSON.stringify(details) !== detailsBaseline;
  const milestoneDirty =
    showMilestone && Boolean(milestone || location || notes || exceptionReason);
  useUnsavedChanges(detailsDirty || milestoneDirty, 'Transport arrangement or progress');
  const discardDetails = useDiscardChanges(detailsDirty);
  const discardMilestone = useDiscardChanges(milestoneDirty);
  const closeDetails = () =>
    discardDetails(() => {
      setShowDetails(false);
      setDetails(JSON.parse(detailsBaseline));
    });
  const closeMilestone = () =>
    discardMilestone(() => {
      setShowMilestone(false);
      setMilestone('');
      setLocation('');
      setNotes('');
      setExceptionReason('');
    });
  const refresh = async () => {
    if (!id) return;
    setData(await shipments.get(id));
    setError('');
  };

  useEffect(() => {
    setLoading(true);
    refresh()
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [id, readAttempt]);

  if (loading)
    return (
      <Layout currentPage="shipments">
        <SkeletonDetail />
      </Layout>
    );
  if (error || !data)
    return (
      <Layout currentPage="shipments">
        <div className="bg-red-900/10 border border-red-500/30 rounded-sm px-3 py-2 text-xs text-red-400">
          <p role="alert">{error || 'Transport unavailable'}</p>
          <button className="btn mt-3" onClick={() => setReadAttempt((value) => value + 1)}>
            Retry transport
          </button>
        </div>
      </Layout>
    );

  const { shipment: s, milestones } = data;
  const trackingUrl = safeExternalHttpsUrl(s.tracking_url);
  const isCoordinator = data.permissions.canArrange;
  const isSeller = s.seller_organization_id === user?.organizationId;
  const guidance = data.permissions.guidedMilestones ?? MILESTONES;
  const timeline = MILESTONES.filter(
    (item) => guidance.includes(item) || milestones.some((event) => event.milestone === item),
  );
  const availableMilestones = MILESTONES.filter(
    (item) => guidance.includes(item) && data.permissions.milestones.includes(item),
  );

  const openDetails = () => {
    const initial = {
      serviceProviderName: s.service_provider_name || '',
      bookingReference: s.booking_reference || '',
      transportMode: s.transport_mode || 'unspecified',
      transportDocumentType: s.transport_document_type || '',
      transportDocumentReference: s.transport_document_reference || '',
      trackingUrl: s.tracking_url || '',
      vesselName: s.vessel_name || '',
      containerReference: s.container_reference || '',
      originLocation: s.origin_port || '',
      originCountry: s.origin_country || '',
      destinationCountry: s.destination_country || '',
      destinationLocation: s.destination_port || '',
    };
    setDetails(initial);
    setDetailsBaseline(JSON.stringify(initial));
    setDetailsError('');
    setShowDetails(true);
  };

  const saveDetails = async () => {
    if (!id) return;
    if (
      !details.serviceProviderName &&
      !details.bookingReference &&
      !(details.originCountry && details.destinationCountry)
    ) {
      setDetailsError(
        'Enter the provider name or booking reference, or confirm both route countries.',
      );
      return;
    }
    setDetailsLoading(true);
    setDetailsError('');
    try {
      const payload = Object.fromEntries(
        Object.entries(details).filter(([, value]) => value !== ''),
      );
      await shipments.updateDetails(id, payload);
      await refresh();
      setShowDetails(false);
      toast('success', 'Transport arrangement updated');
    } catch (e: any) {
      setDetailsError(e.message);
    } finally {
      setDetailsLoading(false);
    }
  };

  const recordMilestone = async () => {
    if (!id || !milestone) {
      setMilestoneError('Select a milestone');
      return;
    }
    setMilestoneLoading(true);
    setMilestoneError('');
    try {
      await shipments.recordMilestone(id, {
        milestone,
        location: location || undefined,
        notes: notes || undefined,
      });
      await refresh();
      setShowMilestone(false);
      setMilestone('');
      setLocation('');
      setNotes('');
      toast('success', 'Transport progress recorded');
    } catch (e: any) {
      setMilestoneError(e.message);
      setDispatchBlocked(
        e.code === 'PAYMENT_DISPATCH_GATE' || String(e.message).toLowerCase().includes('dispatch'),
      );
    } finally {
      setMilestoneLoading(false);
    }
  };

  const recordExceptionalDispatch = async () => {
    if (!id || !milestone || !exceptionReason.trim()) return;
    setMilestoneLoading(true);
    setMilestoneError('');
    try {
      await shipments.recordMilestone(id, {
        milestone,
        location: location || undefined,
        notes: notes || undefined,
        exceptionalDispatch: { reason: exceptionReason.trim(), acknowledgePaymentRisk: true },
      });
      await refresh();
      setShowMilestone(false);
      setMilestone('');
      setLocation('');
      setNotes('');
      setExceptionReason('');
      setDispatchBlocked(false);
      toast('success', 'Exceptional dispatch recorded with an audit trail');
    } catch (e: any) {
      setMilestoneError(e.message);
    } finally {
      setMilestoneLoading(false);
    }
  };

  return (
    <Layout
      currentPage="shipments"
      actions={
        <button className="btn btn-sm" onClick={() => navigate('/shipments')}>
          <ArrowLeft size={14} /> Back
        </button>
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-5">
          <TransportTiming shipmentId={s.id} />
          <DispatchAcknowledgement shipmentId={s.id} />
          <div className="bg-brand-500/10 border border-brand-500/30 rounded p-4 text-xs leading-5">
            <div className="font-semibold text-brand-400">Buyer–seller managed transport</div>
            {['FAS', 'FOB', 'CFR', 'CIF'].includes(s.incoterm) &&
              !['unspecified', 'sea', 'inland_waterway'].includes(s.transport_mode) && (
                <p className="text-amber-400">
                  This Incoterm is for sea or inland-waterway carriage. Review the contract and mode
                  before using it for this route.
                </p>
              )}
            <div className="text-text-muted">
              {s.transport_coordinator_name} coordinates transport under {s.incoterm}. External
              providers do not need a BetterTrade account; Departure and arrival are reports from
              the coordinating party, not independently verified carrier events. Destination receipt
              is separate from inspection and acceptance.
            </div>
          </div>
          <PlatformRoleNotice />
          <div className="border border-border rounded p-4 text-xs leading-5">
            <div className="font-semibold">Recorded payment conditions</div>
            <div className="text-text-muted">
              Plan: {pretty(s.payment_plan)} · confirmed{' '}
              {Number(s.amount_confirmed || 0).toLocaleString()} of{' '}
              {Number(s.dispatch_required_amount || 0).toLocaleString()} required before dispatch ·
              security {s.security_status ? pretty(s.security_status) : 'Unknown'}.
            </div>
            <p className="mt-2 text-text-muted">
              These amounts do not confirm dispatch clearance. Review the current dispatch decision
              in the deal room.
            </p>
            {s.dispatch_exception && (
              <div className="text-amber-400 mt-1">
                Exceptional dispatch: {s.dispatch_exception_reason}
              </div>
            )}
          </div>

          <div className="bg-surface border border-border rounded p-5">
            <div className="flex items-start justify-between mb-5">
              <div>
                <h1 className="text-lg font-bold">Transport Arrangement</h1>
                <p className="font-mono text-xs text-text-muted mt-0.5">{s.id}</p>
              </div>
              <StatusBadge domain="transport" status={s.current_milestone} />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              <Field label="Coordinator" value={s.transport_coordinator_name} />
              <Field label="External provider" value={s.service_provider_name || 'Not recorded'} />
              <Field
                label="Mode"
                value={
                  s.transport_mode === 'unspecified' ? 'Not selected' : pretty(s.transport_mode)
                }
              />
              <Field label="Booking reference" value={s.booking_reference || 'Not recorded'} mono />
              <Field
                label="Transport document"
                value={s.transport_document_reference || 'Not issued'}
                mono
              />
              <Field label="ETA" value={fmtDate(s.eta_arrival)} />
              <Field
                label="Origin"
                value={
                  s.origin_country ? `${s.origin_port || ''} (${s.origin_country})` : s.origin_port
                }
              />
              <Field
                label="Destination"
                value={
                  s.destination_country
                    ? `${s.destination_port || ''} (${s.destination_country})`
                    : s.destination_port
                }
              />
              {(s.vessel_name || s.container_reference) && (
                <Field
                  label="Vessel / equipment"
                  value={[s.vessel_name, s.container_reference].filter(Boolean).join(' · ')}
                />
              )}
            </div>
            {trackingUrl && (
              <a
                className="btn btn-sm mt-4"
                href={trackingUrl}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
              >
                Open provider tracking · {new URL(trackingUrl).hostname} <ExternalLink size={13} />
              </a>
            )}
            {s.tracking_url && !trackingUrl && (
              <p role="status" className="text-xs mt-4">
                Tracking link unavailable: ask the arranging party to provide a valid HTTPS link.
              </p>
            )}
            <button
              className="btn btn-sm mt-4 ml-2"
              onClick={() => navigate(`/contracts/${s.contract_id}`)}
            >
              <FileText size={13} /> View contract
            </button>
          </div>

          <div className="bg-surface border border-border rounded p-5">
            <h3 className="text-sm font-semibold mb-4 flex items-center gap-2">
              <Ship size={16} className="text-brand-400" /> Transport progress
            </h3>
            {data.permissions.domestic && (
              <p className="mb-4 text-sm text-text-muted">
                Domestic route · Border clearance steps are omitted.
              </p>
            )}
            <div className="space-y-0">
              {timeline.map((item, index) => {
                const event = milestones.find((entry: any) => entry.milestone === item);
                const done = Boolean(event);
                return (
                  <div key={item} className="flex gap-3">
                    <div className="flex flex-col items-center w-6 shrink-0">
                      <div
                        className={`w-5 h-5 rounded-full flex items-center justify-center text-[9px] ${done ? 'bg-brand-500 text-white' : 'bg-surface-darker border border-border-strong'}`}
                      >
                        {done ? '✓' : '○'}
                      </div>
                      {index < timeline.length - 1 && (
                        <div
                          className={`w-0.5 flex-1 min-h-[26px] ${done ? 'bg-brand-500' : 'bg-border'}`}
                        />
                      )}
                    </div>
                    <div className="pb-4 flex-1">
                      <div
                        className={`text-sm ${done ? 'text-text-primary font-medium' : 'text-text-muted'}`}
                      >
                        {LABELS[item]}{' '}
                        <span className="text-[10px] text-text-muted">
                          · {data.permissions.responsibilities[item] || 'Review required'}
                        </span>
                      </div>
                      {event && (
                        <div className="text-[11px] text-text-muted mt-1">
                          {event.location && (
                            <div>
                              <MapPin size={11} className="inline" /> {event.location}
                            </div>
                          )}
                          {event.notes && <div>{event.notes}</div>}
                          <div>
                            {event.recorded_by_organization_name} ·{' '}
                            {new Date(event.recorded_at).toLocaleString()}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div>
          <div className="bg-surface border border-border rounded p-5 sticky top-6">
            <h4 className="text-xs font-semibold mb-3">Transport actions</h4>
            <p className="text-xs text-text-muted mb-3">
              Departure requires an arrangement with provider name or booking reference, transport
              mode, origin and destination. The assigned arranging party can complete it using Add
              or Update arrangement. Origin loading and handover may be recorded before booking;
              receipt and recovery reports remain available.
            </p>
            <div className="space-y-2">
              {!data.permissions.supported && (
                <p className="text-xs text-amber-400">
                  Review this contract’s unsupported Incoterm before recording progress.
                </p>
              )}
              {isCoordinator && canDo('shipment.update') && s.current_milestone !== 'delivered' && (
                <button
                  className="btn btn-primary w-full justify-center text-xs"
                  onClick={openDetails}
                >
                  <Ship size={14} />{' '}
                  {s.service_provider_name ? 'Update arrangement' : 'Add arrangement'}
                </button>
              )}
              {canDo('shipment.update') && availableMilestones.length > 0 && (
                <button
                  className="btn w-full justify-center text-xs"
                  onClick={() => setShowMilestone(true)}
                >
                  <Plus size={14} /> Record progress
                </button>
              )}
              {!isCoordinator && (
                <p className="text-[10px] text-text-muted leading-4 pt-2">
                  Only {s.transport_coordinator_name} can edit provider and booking details. You can
                  confirm only milestones assigned to your contract role.
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      {showDetails && (
        <Modal
          title="External Transport Arrangement"
          onClose={() => !detailsLoading && closeDetails()}
        >
          <div className="space-y-3">
            <p role="note" className="text-[11px] text-text-muted">
              Before departure, record a provider name or booking reference, transport mode, origin
              and destination. Other fields are optional. This records your arrangement and does not
              verify the provider.
            </p>
            <p className="text-[11px] text-text-muted">
              Enter information supplied by any freight forwarder, shipping line, haulier, rail
              operator or other provider. No provider account or integration is required.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Provider name"
                value={details.serviceProviderName}
                onChange={(value) => setDetails({ ...details, serviceProviderName: value })}
              />
              <Input
                label="Booking reference"
                value={details.bookingReference}
                onChange={(value) => setDetails({ ...details, bookingReference: value })}
              />
              <div>
                <label htmlFor="shipmentdetail-transport-mode" className="form-label">
                  Transport mode
                </label>
                <select
                  id="shipmentdetail-transport-mode"
                  className="form-select"
                  value={details.transportMode}
                  onChange={(e) => setDetails({ ...details, transportMode: e.target.value })}
                >
                  <option value="unspecified">Select mode</option>
                  <option value="road">Road</option>
                  <option value="rail">Rail</option>
                  <option value="sea">Sea</option>
                  <option value="air">Air</option>
                  <option value="inland_waterway">Inland waterway</option>
                  <option value="multimodal">Multimodal</option>
                </select>
              </div>
              <div>
                <label htmlFor="shipmentdetail-transport-document" className="form-label">
                  Transport document
                </label>
                <select
                  id="shipmentdetail-transport-document"
                  className="form-select"
                  value={details.transportDocumentType}
                  onChange={(e) =>
                    setDetails({ ...details, transportDocumentType: e.target.value })
                  }
                >
                  <option value="">Select document</option>
                  <option value="bill_of_lading">Bill of lading</option>
                  <option value="sea_waybill">Sea waybill</option>
                  <option value="air_waybill">Air waybill</option>
                  <option value="road_consignment_note">Road consignment note</option>
                  <option value="rail_consignment_note">Rail consignment note</option>
                  <option value="warehouse_release">Warehouse release</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <Input
                label="Document reference"
                value={details.transportDocumentReference}
                onChange={(value) => setDetails({ ...details, transportDocumentReference: value })}
              />
              <Input
                label="Tracking URL"
                value={details.trackingUrl}
                onChange={(value) => setDetails({ ...details, trackingUrl: value })}
              />
              <fieldset className="space-y-2">
                <legend className="form-label">Ship from</legend>
                <RouteCountrySelect
                  label="Shipment origin country"
                  value={details.originCountry || ''}
                  onChange={(value) => setDetails({ ...details, originCountry: value })}
                />
                <Input
                  label="Origin city, port or pickup point"
                  value={details.originLocation}
                  onChange={(value) => setDetails({ ...details, originLocation: value })}
                />
              </fieldset>
              <fieldset className="space-y-2">
                <legend className="form-label">Ship to</legend>
                <RouteCountrySelect
                  label="Shipment destination country"
                  value={details.destinationCountry || ''}
                  onChange={(value) => setDetails({ ...details, destinationCountry: value })}
                />
                <Input
                  label="Destination city, port or delivery point"
                  value={details.destinationLocation}
                  onChange={(value) => setDetails({ ...details, destinationLocation: value })}
                />
              </fieldset>
              <Input
                label="Vessel / vehicle (optional)"
                value={details.vesselName}
                onChange={(value) => setDetails({ ...details, vesselName: value })}
              />
              <Input
                label="Container / equipment (optional)"
                value={details.containerReference}
                onChange={(value) => setDetails({ ...details, containerReference: value })}
              />
              <p className="col-span-2 text-xs text-text-muted">
                Review estimated arrival and delay reasons in Shipment timing.
              </p>
            </div>
            <ErrorBox message={detailsError} />
            <Buttons
              busy={detailsLoading}
              onCancel={closeDetails}
              onConfirm={saveDetails}
              label="Save arrangement"
            />
          </div>
        </Modal>
      )}

      {showMilestone && (
        <Modal
          title="Record Transport Progress"
          onClose={() => !milestoneLoading && closeMilestone()}
        >
          <div className="space-y-3">
            <div>
              <label htmlFor="shipmentdetail-milestone" className="form-label">
                Milestone
              </label>
              <select
                id="shipmentdetail-milestone"
                className="form-select"
                value={milestone}
                onChange={(e) => {
                  setMilestone(e.target.value);
                  setDispatchBlocked(false);
                  setMilestoneError('');
                }}
              >
                <option value="">Select next milestone</option>
                {availableMilestones.map((item) => (
                  <option key={item} value={item}>
                    {LABELS[item]}
                  </option>
                ))}
              </select>
            </div>
            <Input
              label="Location (optional)"
              value={location}
              onChange={setLocation}
              icon={<MapPin size={12} />}
            />
            <div>
              <label htmlFor="shipmentdetail-notes-optional" className="form-label">
                Notes (optional)
              </label>
              <textarea
                id="shipmentdetail-notes-optional"
                className="form-input"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
            <ErrorBox message={milestoneError} />
            {dispatchBlocked && isSeller && (
              <div className="border border-amber-500/30 bg-amber-500/10 rounded p-3 space-y-2">
                <div className="text-xs font-semibold text-amber-400">
                  Exceptional dispatch override
                </div>
                <p className="text-[11px] text-text-muted">
                  Use only when you deliberately accept dispatch risk without the contract’s
                  required payment protection. The reason is permanently audited.
                </p>
                <textarea
                  className="form-input"
                  rows={2}
                  placeholder="Required business justification"
                  value={exceptionReason}
                  onChange={(e) => setExceptionReason(e.target.value)}
                />
                <button
                  className="btn w-full justify-center text-xs"
                  disabled={!exceptionReason.trim() || milestoneLoading}
                  onClick={recordExceptionalDispatch}
                >
                  Acknowledge risk and dispatch
                </button>
              </div>
            )}
            <Buttons
              busy={milestoneLoading}
              onCancel={closeMilestone}
              onConfirm={recordMilestone}
              label="Record progress"
            />
          </div>
        </Modal>
      )}
    </Layout>
  );
}

function pretty(value: string) {
  return value
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}
function Field({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <div className="text-[10px] text-text-muted uppercase tracking-wider mb-1">{label}</div>
      <div className={`text-sm ${mono ? 'font-mono' : 'font-medium'}`}>{value || '—'}</div>
    </div>
  );
}
function Input({
  label,
  value,
  onChange,
  icon,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  icon?: React.ReactNode;
}) {
  return (
    <div>
      <label>
        <span className="form-label">
          {icon} {label}
        </span>
        <input className="form-input" value={value} onChange={(e) => onChange(e.target.value)} />
      </label>
    </div>
  );
}
function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <WorkspaceDialog label={title} onClose={onClose}>
      <div className="modal max-w-2xl">
        <div className="flex items-start justify-between mb-3">
          <div className="modal-title">{title}</div>
          <button aria-label="Close dialog" type="button" className="btn btn-sm" onClick={onClose}>
            <X size={14} />
          </button>
        </div>
        {children}
      </div>
    </WorkspaceDialog>
  );
}
function ErrorBox({ message }: { message: string }) {
  return message ? (
    <div className="bg-red-900/10 border border-red-500/30 rounded-sm px-3 py-2 text-xs text-red-400">
      {message}
    </div>
  ) : null;
}
function Buttons({
  busy,
  onCancel,
  onConfirm,
  label,
}: {
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  label: string;
}) {
  return (
    <div className="flex gap-2">
      <button className="btn flex-1 justify-center" onClick={onCancel} disabled={busy}>
        Cancel
      </button>
      <button className="btn btn-primary flex-1 justify-center" onClick={onConfirm} disabled={busy}>
        {busy ? 'Saving…' : label}
      </button>
    </div>
  );
}
