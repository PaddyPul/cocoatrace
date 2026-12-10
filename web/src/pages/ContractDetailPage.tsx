import PaymentScheduleSummary from '../components/payments/PaymentScheduleSummary';
import WorkspaceDialog from '../components/shared/WorkspaceDialog';
import WorkspaceTabs, { WorkspacePanel } from '../components/trading/WorkspaceTabs';
import DocumentReadiness from '../components/trading/DocumentReadiness';
import ConfirmDialog from '../components/shared/ConfirmDialog';
import { useUnsavedChanges, useDiscardChanges } from '../components/shared/UnsavedChanges';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { contracts, evidence } from '../api';
import AgreementAcceptance from '../components/trading/AgreementAcceptance';
import DealActivity from '../components/trading/DealActivity';
import FeeStatement from '../components/fees/FeeStatement';
import ContractCancellation from '../components/trading/ContractCancellation';
import DeliveryAcceptance from '../components/delivery/DeliveryAcceptance';
import { StatusBadge, fmtDate, fmtMoney } from '../components/shared/helpers';
import Layout from '../components/layout/Layout';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Circle,
  Download,
  Euro,
  FileText,
  ShieldCheck,
  Ship,
  Tag,
  Upload,
  X,
} from 'lucide-react';
import { useAuthCtx } from '../components/auth/AuthProvider';
import { useToast } from '../components/shared/ToastProvider';
import { SkeletonDetail } from '../components/shared/Skeleton';

const SELLER_DOCUMENTS = [
  ['commercial_invoice', 'Commercial invoice'],
  ['packing_list', 'Packing or weight list'],
  ['quality_certificate', 'Quality certificate'],
  ['inspection_certificate', 'Inspection certificate'],
  ['certificate_of_origin', 'Certificate of origin'],
  ['insurance_certificate', 'Insurance certificate (cargo cover for CIF/CIP)'],
  ['transport_document', 'Transport document (B/L, waybill or consignment note)'],
  ['export_permit', 'Export permit'],
  ['other', 'Other trade agreement document'],
] as const;

const BUYER_DOCUMENTS = [
  ['payment_proof', 'Payment proof'],
  ['purchase_order', 'Purchase order'],
  ['import_permit', 'Import/customs document'],
  ['compliance_document', 'Compliance/due-diligence document'],
  ['delivery_receipt', 'Delivery receipt'],
  ['other', 'Other trade agreement document'],
] as const;

const PAYMENT_PLANS = [
  ['pay_before_dispatch', 'Full payment before dispatch'],
  ['deposit_balance', 'Deposit before dispatch, balance against documents'],
  ['bank_secured', 'Verified bank security before dispatch'],
  ['documentary_collection', 'Documents against payment'],
  ['pay_after_delivery', 'Approved credit after delivery'],
] as const;

export default function ContractDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [tabParams] = useSearchParams();
  const [selectedWorkspaceTab, setSelectedWorkspaceTab] = useState<string | null>(null);
  const { user, canDo } = useAuthCtx();
  const { toast } = useToast();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [readAttempt, setReadAttempt] = useState(0);
  const [showCompliance, setShowCompliance] = useState(false);
  const [complianceScheme, setComplianceScheme] = useState('EUDR');
  const [complianceRef, setComplianceRef] = useState('');
  const [complianceLoading, setComplianceLoading] = useState(false);
  const [complianceError, setComplianceError] = useState('');

  const [showUpload, setShowUpload] = useState(false);
  const [documentType, setDocumentType] = useState('commercial_invoice');
  const [documentFile, setDocumentFile] = useState<File | null>(null);
  const [documentNote, setDocumentNote] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [showTerms, setShowTerms] = useState(false);
  const [paymentEvidenceRequired, setPaymentEvidenceRequired] = useState(false);
  const [paymentPlan, setPaymentPlan] = useState('deposit_balance');
  const [depositPercentage, setDepositPercentage] = useState(20);
  const [creditDays, setCreditDays] = useState(30);
  const [termsNote, setTermsNote] = useState('');
  const [termsLoading, setTermsLoading] = useState(false);
  const [termsProposalError, setTermsProposalError] = useState('');

  const termsSnapshot = JSON.stringify([
    paymentEvidenceRequired,
    paymentPlan,
    depositPercentage,
    creditDays,
    termsNote,
  ]);
  const complianceSnapshot = JSON.stringify([complianceScheme, complianceRef]);
  const baseline = useRef({ terms: '', compliance: '' });
  const termsDirty = showTerms && termsSnapshot !== baseline.current.terms;
  const complianceDirty = showCompliance && complianceSnapshot !== baseline.current.compliance;
  const uploadDirty =
    showUpload &&
    Boolean(
      documentFile ||
        documentNote ||
        documentType !==
          (data?.seller_organization_id === user?.organizationId
            ? 'commercial_invoice'
            : 'purchase_order'),
    );
  const drafts = useRef({ termsDirty, complianceDirty });
  drafts.current = { termsDirty, complianceDirty };
  useUnsavedChanges(
    termsDirty || complianceDirty || uploadDirty,
    'Trade terms, compliance or document',
  );
  const discardTerms = useDiscardChanges(termsDirty);
  const discardCompliance = useDiscardChanges(complianceDirty);
  const discardUpload = useDiscardChanges(uploadDirty);
  const closeTerms = () =>
    discardTerms(() => {
      const [proof, plan, deposit, days, note] = JSON.parse(baseline.current.terms);
      setPaymentEvidenceRequired(proof);
      setPaymentPlan(plan);
      setDepositPercentage(deposit);
      setCreditDays(days);
      setTermsNote(note);
      setShowTerms(false);
      setTermsProposalError('');
    });
  const closeCompliance = () =>
    discardCompliance(() => {
      const [scheme, ref] = JSON.parse(baseline.current.compliance);
      setComplianceScheme(scheme);
      setComplianceRef(ref);
      setShowCompliance(false);
    });
  const closeUpload = () =>
    discardUpload(() => {
      setDocumentFile(null);
      setDocumentNote('');
      setDocumentType(
        data?.seller_organization_id === user?.organizationId
          ? 'commercial_invoice'
          : 'purchase_order',
      );
      setShowUpload(false);
    });
  const loadContract = useCallback(async () => {
    if (!id) return;
    const result = await contracts.get(id);
    setData(result);
    setError('');
    if (!drafts.current.complianceDirty) {
      baseline.current.compliance = JSON.stringify([
        result.compliance_scheme || (result.eudr_due_diligence_reference ? 'EUDR' : ''),
        result.compliance_reference || result.eudr_due_diligence_reference || '',
      ]);
      setComplianceScheme(
        result.compliance_scheme || (result.eudr_due_diligence_reference ? 'EUDR' : ''),
      );
      setComplianceRef(result.compliance_reference || result.eudr_due_diligence_reference || '');
    }
    if (!drafts.current.termsDirty) {
      baseline.current.terms = JSON.stringify([
        Boolean(result.payment_evidence_required),
        result.payment_plan || 'deposit_balance',
        Number(result.deposit_percentage || 20),
        Number(result.credit_days || 30),
        result.payment_terms_note || '',
      ]);
      setPaymentEvidenceRequired(Boolean(result.payment_evidence_required));
      setPaymentPlan(result.payment_plan || 'deposit_balance');
      setDepositPercentage(Number(result.deposit_percentage || 20));
      setCreditDays(Number(result.credit_days || 30));
      setTermsNote(result.payment_terms_note || '');
    }
  }, [id]);

  useEffect(() => {
    setLoading(true);
    loadContract()
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [loadContract, readAttempt]);

  const isSeller = Boolean(data && user && data.seller_organization_id === user.organizationId);
  const isBuyer = Boolean(data && user && data.buyer_organization_id === user.organizationId);
  const isTransportCoordinator = Boolean(
    data && user && data.transport_coordinator_organization_id === user.organizationId,
  );

  useEffect(() => setDocumentType(isSeller ? 'commercial_invoice' : 'purchase_order'), [isSeller]);

  const requiredDocuments = useMemo(() => {
    const required = ['commercial_invoice', 'packing_list', 'transport_document'];
    if (['CIF', 'CIP'].includes(String(data?.incoterm || '').toUpperCase()))
      required.push('insurance_certificate');
    return required;
  }, [data?.incoterm]);
  const presentDocumentTypes = new Set(
    (data?.documents || [])
      .filter(
        (doc: any) =>
          doc.validation_status === 'validated' &&
          doc.malware_scan_status === 'clean' &&
          doc.review_status !== 'rejected' &&
          (!doc.uploader_organization_id ||
            doc.uploader_organization_id === data?.seller_organization_id),
      )
      .map((doc: any) => doc.type),
  );
  const missingDocuments = requiredDocuments.filter((type) => !presentDocumentTypes.has(type));
  const shipmentDispatched = [
    'departed',
    'arrived',
    'customs_cleared',
    'unloaded',
    'delivered',
  ].includes(data?.current_milestone);
  const shipmentArrived = ['arrived', 'customs_cleared', 'unloaded', 'delivered'].includes(
    data?.current_milestone,
  );

  const handleComplianceUpdate = async () => {
    if (!id || !complianceScheme.trim() || !complianceRef.trim()) {
      setComplianceError('Scheme and reference are required');
      return;
    }
    setComplianceLoading(true);
    setComplianceError('');
    try {
      await contracts.updateCompliance(id, {
        scheme: complianceScheme.trim(),
        reference: complianceRef.trim(),
      });
      drafts.current.complianceDirty = false;
      await loadContract();
      setShowCompliance(false);
      toast('success', 'Compliance reference saved');
    } catch (e: any) {
      setComplianceError(e.message);
    } finally {
      setComplianceLoading(false);
    }
  };

  const handleUpload = async () => {
    if (!id || !documentFile) {
      setUploadError('Choose a file');
      return;
    }
    setUploading(true);
    setUploadError('');
    try {
      await evidence.upload(documentFile, {
        type: documentType,
        linkedEntityType: 'contract',
        linkedEntityId: id,
        claimDescription: documentNote,
      });
      await loadContract();
      setDocumentFile(null);
      setDocumentNote('');
      setShowUpload(false);
      toast('success', 'Document shared with both trade parties');
    } catch (e: any) {
      setUploadError(e.message);
    } finally {
      setUploading(false);
    }
  };

  const saveTerms = async () => {
    if (!id) return;
    setTermsLoading(true);
    setTermsProposalError('');
    try {
      await contracts.updatePaymentTerms(id, {
        paymentPlan,
        depositPercentage,
        creditDays,
        note: termsNote,
        paymentEvidenceRequired,
      });
      drafts.current.termsDirty = false;
      await loadContract();
      setShowTerms(false);
      toast('success', 'Payment terms proposed to the buyer');
    } catch (error) {
      setTermsProposalError(
        error instanceof Error ? error.message : 'Payment terms could not be proposed.',
      );
    } finally {
      setTermsLoading(false);
    }
  };

  const [termsReview, setTermsReview] = useState<string | null>(null);
  const [termsReviewError, setTermsReviewError] = useState('');

  const confirmTerms = async () => {
    if (!id || !termsReview || termsLoading) return;
    setTermsLoading(true);
    setTermsReviewError('');
    try {
      await contracts.confirmPaymentTerms(id);
      setTermsReview(null);
      await loadContract();
      toast('success', 'Payment terms confirmed');
    } catch (e: any) {
      setTermsReviewError(e.message);
      toast('error', e.message);
    } finally {
      setTermsLoading(false);
    }
  };

  if (loading)
    return (
      <Layout currentPage="contracts">
        <SkeletonDetail />
      </Layout>
    );
  if (error || !data)
    return (
      <Layout currentPage="contracts">
        <div className="bg-red-900/10 border border-red-500/30 rounded-sm px-3 py-2 text-xs text-red-400">
          <p role="alert">{error || 'Contract unavailable'}</p>
          <button className="btn mt-3" onClick={() => setReadAttempt((value) => value + 1)}>
            Retry contract
          </button>
        </div>
      </Layout>
    );

  const c = data;
  const agreementTabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'documents', label: 'Documents' },
    { id: 'payments', label: 'Goods payment' },
    { id: 'transport', label: 'Transport' },
    { id: 'fees', label: 'Platform fee' },
    { id: 'delivery', label: 'Delivery' },
    { id: 'activity', label: 'Activity' },
  ];
  const requestedTab =
    selectedWorkspaceTab ||
    tabParams.get('tab') ||
    (c.nextAction?.kind === 'documents' ? 'documents' : 'overview');
  const activeTab = agreementTabs.some((tab) => tab.id === requestedTab)
    ? requestedTab
    : 'overview';
  const totalValue = Number(
    c.payment_amount ?? Number(c.quantity_kg || 0) * Number(c.price_per_kg || 0),
  );
  const steps = [
    { label: 'Offer accepted and trade agreement recorded', done: true },
    {
      label: 'Buyer confirmed the payment protection plan',
      done: c.payment_terms_status === 'agreed',
    },
    {
      label: `Transport responsibility assigned to ${c.transport_coordinator_name || 'the responsible party'}`,
      done: Boolean(c.transport_coordinator_organization_id),
    },
    {
      label: 'External transport arrangement recorded',
      done: Boolean(c.service_provider_name || c.booking_reference),
    },
    {
      label: 'Buyer and seller assemble the applicable trade documents',
      done: missingDocuments.length === 0,
    },
    {
      label: 'Cargo dispatched and transport document issued',
      done: shipmentDispatched && Boolean(data?.transport_document_reference),
    },
    { label: 'Cargo arrived at destination', done: shipmentArrived },
    { label: 'Cargo delivered', done: c.current_milestone === 'delivered' },
    {
      label: 'Buyer sends payment and seller verifies receipt',
      done: c.payment_status === 'settled',
    },
    {
      label: 'Buyer accepts inspected goods and trade agreement closes',
      done: c.status === 'settled',
    },
  ];
  const uploadChoices = isSeller ? SELLER_DOCUMENTS : BUYER_DOCUMENTS;

  return (
    <Layout
      currentPage="contracts"
      actions={
        <button className="btn btn-sm" onClick={() => navigate('/contracts')}>
          <ArrowLeft size={14} /> Back
        </button>
      }
    >
      <div className="mb-5">
        {' '}
        <div className="bg-brand-500/10 border border-brand-500/30 rounded p-4">
          <div className="text-[10px] text-brand-400 uppercase tracking-wider mb-1">
            Your next action
          </div>
          <div data-testid="contract-next-action" data-action-id={c.nextAction?.id}>
            <div className="text-sm font-semibold">
              {c.nextAction?.title || 'Next action unavailable'}
            </div>
            <p className="mt-1 text-xs">
              {c.nextAction?.description || 'Refresh the trade agreement before continuing.'}
            </p>
            <button className="btn btn-sm mt-2" onClick={() => navigate(`/deal-room/${c.id}`)}>
              Open guided deal
            </button>
          </div>
        </div>
      </div>
      <WorkspaceTabs
        label="Trade agreement workspace"
        tabs={agreementTabs}
        active={activeTab}
        onChange={setSelectedWorkspaceTab}
      >
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2">
            <WorkspacePanel active={activeTab} id="overview">
              {' '}
              <div className="bg-surface border border-border rounded p-5">
                <div className="flex items-start justify-between mb-5">
                  <div>
                    <h1 className="text-lg font-bold">Trade agreement</h1>
                    <p className="font-mono text-xs text-text-muted mt-0.5">{c.id}</p>
                  </div>
                  <StatusBadge domain="trade" status={c.status} />
                </div>
                <p className="text-xs text-text-muted mb-4" data-testid="agreement-record-notice">
                  Unsigned platform record: this trade agreement records the parties’ agreed
                  commercial terms. Signatures are not captured here, and this record is not a
                  signed contract document. Its legal effect depends on the applicable terms and
                  law.
                </p>
                <div className="grid grid-cols-2 gap-4">
                  <Field label="Seller" value={c.seller_name} />
                  <Field label="Buyer" value={c.buyer_name} />
                  <Field
                    label="Quantity"
                    value={`${Number(c.quantity_kg || 0).toLocaleString()} kg`}
                  />
                  <Field
                    label="Price"
                    value={`${fmtMoney(Number(c.price_per_kg || 0), c.currency, 4)}/kg`}
                  />
                  <Field
                    label="Total value"
                    value={fmtMoney(totalValue, c.currency, c.currency_minor_units)}
                    highlight
                  />
                  <Field label="Incoterm" value={c.incoterm || '—'} />
                  {c.compliance_reference && (
                    <div className="col-span-2">
                      <Field
                        label={`${c.compliance_scheme || 'Compliance'} reference`}
                        value={c.compliance_reference}
                        mono
                      />
                    </div>
                  )}
                </div>
              </div>
              <div className="bg-surface border border-border rounded p-5">
                <h3 className="text-sm font-semibold mb-4">Trade fulfilment</h3>
                <p className="text-xs text-text-muted mb-4">
                  Current transport milestone:{' '}
                  <StatusBadge domain="transport" status={c.current_milestone} />. Arrival and
                  delivery do not confirm payment or buyer acceptance.
                </p>
                <div className="space-y-3">
                  {steps.map((step) => (
                    <div
                      key={step.label}
                      className="flex items-center gap-3 text-xs"
                      aria-label={`${step.done ? 'Completed' : 'Pending'}: ${step.label}`}
                    >
                      {step.done ? (
                        <CheckCircle2 size={16} className="text-green-400 shrink-0" />
                      ) : (
                        <Circle size={16} className="text-text-muted shrink-0" />
                      )}
                      <span className={step.done ? 'text-text-primary' : 'text-text-muted'}>
                        {step.label}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              {c.listing_id && (
                <div className="bg-surface border border-border rounded p-5">
                  <h3 className="text-sm font-semibold mb-3 flex items-center gap-2">
                    <Tag size={16} className="text-brand-400" /> Source listing
                  </h3>
                  <button
                    className="btn btn-sm"
                    onClick={() => navigate(`/listing/${c.listing_id}`)}
                  >
                    View listing <ChevronRight size={14} />
                  </button>
                </div>
              )}
            </WorkspacePanel>
            <WorkspacePanel active={activeTab} id="documents">
              <DocumentReadiness contract={c} onRefresh={loadContract} />
              <div className="bg-surface border border-border rounded p-5">
                <div className="flex items-center justify-between gap-3 mb-4">
                  <div>
                    <h3 className="text-sm font-semibold flex items-center gap-2">
                      <FileText size={16} className="text-brand-400" /> Shared trade documents
                    </h3>
                    <p className="text-[11px] text-text-muted mt-1">
                      Both buyer and seller can open documents attached to this trade agreement.
                    </p>
                  </div>
                  {canDo('evidence.upload') && (
                    <button className="btn btn-sm" onClick={() => setShowUpload(true)}>
                      <Upload size={14} /> Add document
                    </button>
                  )}
                </div>
                {(c.documents || []).length ? (
                  <div className="divide-y divide-border">
                    {c.documents.map((doc: any) => (
                      <div key={doc.id} className="py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-xs font-medium truncate">{doc.file_name}</div>
                          <div className="text-[10px] text-text-muted">
                            {doc.type.split('_').join(' ')} · Validation:{' '}
                            {doc.validation_status || 'unknown'} · Scan:{' '}
                            {doc.malware_scan_status || 'unknown'} · Review:{' '}
                            {doc.review_status || 'pending'} · {doc.uploader_name} ·{' '}
                            {fmtDate(doc.created_at)}
                          </div>
                        </div>
                        <button
                          className="btn btn-sm shrink-0"
                          onClick={() =>
                            evidence
                              .download(doc.id, doc.file_name)
                              .catch((e) => toast('error', e.message))
                          }
                        >
                          <Download size={13} /> Download
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-xs text-text-muted py-5 text-center">
                    No trade documents shared yet.
                  </div>
                )}
                {isSeller && missingDocuments.length > 0 && (
                  <div className="mt-3 text-[11px] text-amber-400">
                    Required before payment:{' '}
                    {missingDocuments.map((type) => type.split('_').join(' ')).join(', ')}.
                  </div>
                )}
              </div>
            </WorkspacePanel>
            <WorkspacePanel active={activeTab} id="payments">
              {' '}
              <div className="bg-surface border border-border rounded p-5">
                <div className="flex items-center justify-between gap-3 mb-4">
                  <h3 className="text-sm font-semibold flex items-center gap-2">
                    <ShieldCheck size={16} className="text-brand-400" /> Payment protection
                  </h3>
                  <StatusBadge domain="terms" status={c.payment_terms_status} />
                </div>
                {c.payment_terms_status === 'draft' ? (
                  <p>No payment protection plan has been proposed.</p>
                ) : (
                  <div className="grid grid-cols-2 gap-4">
                    <Field
                      label="Payment proof"
                      value={
                        c.payment_evidence_required ? 'Required for each installment' : 'Optional'
                      }
                    />
                    <Field
                      label="Plan"
                      value={String(c.payment_plan || 'not selected')
                        .split('_')
                        .join(' ')}
                    />
                    <Field
                      label="Required before dispatch"
                      value={fmtMoney(
                        Number(c.dispatch_required_amount || 0),
                        c.currency,
                        c.currency_minor_units,
                      )}
                    />
                    <Field
                      label="Seller-confirmed receipt"
                      value={fmtMoney(
                        Number(c.amount_confirmed || 0),
                        c.currency,
                        c.currency_minor_units,
                      )}
                    />
                    <Field
                      label="Platform fee (seller)"
                      value={fmtMoney(
                        Number(c.platform_fee_amount || 0),
                        c.currency,
                        c.currency_minor_units,
                      )}
                    />
                  </div>
                )}
                <p className="text-[11px] text-text-muted mt-3">
                  BetterTrade records references and confirmations but does not custody funds.
                  Dispatch is blocked server-side until the selected protection condition is
                  verified.
                </p>
              </div>
              {['proposed', 'agreed'].includes(c.payment_terms_status) && (
                <PaymentScheduleSummary
                  installments={c.installments}
                  currency={c.currency}
                  precision={c.currency_minor_units}
                />
              )}
              {c.payment_request_id && c.payment_terms_status === 'agreed' && (
                <button
                  className="btn btn-primary"
                  onClick={() => navigate(`/payments/${c.payment_request_id}#payment-schedule`)}
                >
                  Open goods payment and bank security
                </button>
              )}
            </WorkspacePanel>
            <WorkspacePanel active={activeTab} id="transport">
              {' '}
              {c.shipment_id && (
                <div className="bg-surface border border-border rounded p-5">
                  <h3 className="text-sm font-semibold mb-4 flex items-center gap-2">
                    <Ship size={16} className="text-brand-400" /> Transport workspace
                  </h3>
                  <div className="grid grid-cols-2 gap-4">
                    <Field
                      label="Coordinator"
                      value={c.transport_coordinator_name || 'Assigned from Incoterm'}
                    />
                    <Field
                      label="External provider"
                      value={c.service_provider_name || 'Not recorded'}
                    />
                    <Field
                      label="Mode"
                      value={
                        c.transport_mode === 'unspecified'
                          ? 'Not selected'
                          : String(c.transport_mode).split('_').join(' ')
                      }
                    />
                    <Field
                      label="Booking reference"
                      value={c.booking_reference || 'Not recorded'}
                      mono
                    />
                    <Field
                      label="Transport document"
                      value={c.transport_document_reference || 'Not issued'}
                      mono
                    />
                    <Field label="ETA" value={fmtDate(c.eta_arrival)} />
                    <div>
                      <div className="text-[10px] text-text-muted uppercase tracking-wider mb-1">
                        Status
                      </div>
                      <StatusBadge domain="transport" status={c.current_milestone} />
                    </div>
                  </div>
                  <button
                    className="btn btn-sm mt-4"
                    onClick={() => navigate(`/shipments/${c.shipment_id}`)}
                  >
                    Open transport workspace <ChevronRight size={14} />
                  </button>
                </div>
              )}
            </WorkspacePanel>
            <WorkspacePanel active={activeTab} id="fees">
              <FeeStatement contractStatus={c.status} contractId={c.id} />
            </WorkspacePanel>
            <WorkspacePanel active={activeTab} id="delivery">
              <DeliveryAcceptance
                contractId={c.id}
                organizationId={user?.organizationId || ''}
                onChanged={loadContract}
              />
            </WorkspacePanel>
            <WorkspacePanel active={activeTab} id="activity">
              <AgreementAcceptance contractId={c.id} />
              <DealActivity contractId={c.id} />
              <ContractCancellation
                contractId={id!}
                organizationId={user?.organizationId || ''}
                onChanged={loadContract}
              />
            </WorkspacePanel>
          </div>{' '}
          <div className="space-y-4">
            <div className="bg-surface border border-border rounded p-5 sticky top-6">
              <h4 className="text-xs font-semibold mb-3">Trade agreement actions</h4>
              <div className="space-y-2">
                {activeTab === 'overview' && isBuyer && !c.compliance_reference && (
                  <button
                    className="btn w-full justify-center text-xs"
                    onClick={() => setShowCompliance(true)}
                  >
                    <FileText size={14} /> Add compliance reference
                  </button>
                )}
                {activeTab === 'payments' &&
                  isSeller &&
                  !['cancelled', 'settled'].includes(c.status) &&
                  c.payment_terms_status !== 'agreed' && (
                    <button
                      className="btn btn-primary w-full justify-center text-xs"
                      onClick={() => setShowTerms(true)}
                    >
                      <ShieldCheck size={14} /> Set payment protection
                    </button>
                  )}
                {activeTab === 'payments' &&
                  isBuyer &&
                  !['cancelled', 'settled'].includes(c.status) &&
                  c.payment_terms_status === 'proposed' && (
                    <button
                      className="btn btn-primary w-full justify-center text-xs"
                      onClick={() => {
                        setTermsReviewError('');
                        setTermsReview(
                          `Contract ${c.id}: payment plan ${c.payment_plan}; proposed terms ${c.payment_terms_status}. Confirm you reviewed the payment protection and instalment schedule shown here. This records your agreement; it does not transfer or verify funds.`,
                        );
                      }}
                      disabled={termsLoading}
                    >
                      <ShieldCheck size={14} />{' '}
                      {termsLoading ? 'Confirming…' : 'Confirm payment terms'}
                    </button>
                  )}
                {['overview', 'transport', 'documents'].includes(activeTab) && c.shipment_id && (
                  <button
                    className={`btn ${isTransportCoordinator && !c.service_provider_name ? 'btn-primary' : ''} w-full justify-center text-xs`}
                    onClick={() => navigate(`/shipments/${c.shipment_id}`)}
                  >
                    <Ship size={14} />{' '}
                    {isTransportCoordinator ? 'Manage transport' : 'View transport'}
                  </button>
                )}
                {['overview', 'payments'].includes(activeTab) && c.payment_request_id && (
                  <button
                    className="btn w-full justify-center text-xs"
                    onClick={() => navigate(`/payments/${c.payment_request_id}#payment-schedule`)}
                  >
                    <Euro size={14} />{' '}
                    {isBuyer && c.payment_status === 'requested'
                      ? 'Record bank payment'
                      : 'View payment workflow'}
                  </button>
                )}
                <button
                  className="btn w-full justify-center text-xs"
                  onClick={() => downloadContract(c, toast)}
                >
                  <FileText size={14} /> Download agreement record (JSON)
                </button>
              </div>
            </div>
          </div>
        </div>
      </WorkspaceTabs>

      {showCompliance && (
        <Modal title="Compliance Reference" onClose={() => !complianceLoading && closeCompliance()}>
          <div className="space-y-3">
            <p className="text-[11px] text-text-muted">
              Use this only when a regulation, certification scheme or buyer policy applies to the
              material. Examples include EUDR, conflict-minerals due diligence or an import permit.
            </p>
            <div>
              <label htmlFor="contractdetail-scheme-or-requirement" className="form-label">
                Scheme or requirement
              </label>
              <input
                id="contractdetail-scheme-or-requirement"
                className="form-input"
                placeholder="e.g. EUDR, OECD Due Diligence, Import Permit"
                value={complianceScheme}
                onChange={(e) => setComplianceScheme(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="contractdetail-reference" className="form-label">
                Reference
              </label>
              <input
                id="contractdetail-reference"
                className="form-input"
                placeholder="Reference issued by the applicable system or authority"
                value={complianceRef}
                onChange={(e) => setComplianceRef(e.target.value)}
              />
            </div>
            <ErrorBox message={complianceError} />
            <ModalButtons
              busy={complianceLoading}
              onCancel={closeCompliance}
              onConfirm={handleComplianceUpdate}
              confirmLabel="Save reference"
            />
          </div>
        </Modal>
      )}
      {showUpload && (
        <Modal title="Share Trade Document" onClose={() => !uploading && closeUpload()}>
          <div className="space-y-3">
            <div>
              <label className="form-label" htmlFor="trade-document-type">
                Document type
              </label>
              <select
                id="trade-document-type"
                className="form-select"
                value={documentType}
                onChange={(e) => setDocumentType(e.target.value)}
              >
                {uploadChoices.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              {isSeller && requiredDocuments.includes('insurance_certificate') && (
                <p className="text-xs text-text-muted mt-2">
                  {data?.incoterm} requires an insurance certificate. Choose “Insurance certificate
                  (cargo cover for CIF/CIP)”. Files uploaded as “Other” do not satisfy this
                  requirement; upload the certificate again with the correct type.
                </p>
              )}
            </div>
            <div>
              <label className="form-label" htmlFor="trade-document-file">
                File
              </label>
              <input
                id="trade-document-file"
                type="file"
                className="form-input"
                onChange={(e) => setDocumentFile(e.target.files?.[0] || null)}
              />
            </div>
            <div>
              <label htmlFor="contractdetail-note-optional" className="form-label">
                Note (optional)
              </label>
              <input
                id="contractdetail-note-optional"
                className="form-input"
                value={documentNote}
                onChange={(e) => setDocumentNote(e.target.value)}
                placeholder="Document number or short explanation"
              />
            </div>
            <ErrorBox message={uploadError} />
            <ModalButtons
              busy={uploading}
              onCancel={closeUpload}
              onConfirm={handleUpload}
              confirmLabel="Share document"
            />
          </div>
        </Modal>
      )}
      {showTerms && (
        <Modal title="Payment Protection Plan" onClose={() => !termsLoading && closeTerms()}>
          <div className="space-y-3">
            <p className="text-[11px] text-text-muted">
              Select the commercial payment condition. The buyer must confirm it before fulfilment
              proceeds.
            </p>
            <div>
              <label htmlFor="contractdetail-plan" className="form-label">
                Plan
              </label>
              <select
                id="contractdetail-plan"
                className="form-select"
                value={paymentPlan}
                onChange={(e) => setPaymentPlan(e.target.value)}
              >
                {PAYMENT_PLANS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            {paymentPlan === 'deposit_balance' && (
              <div>
                <label htmlFor="contractdetail-deposit-percentage" className="form-label">
                  Deposit percentage
                </label>
                <input
                  id="contractdetail-deposit-percentage"
                  type="number"
                  min="5"
                  max="90"
                  className="form-input"
                  value={depositPercentage}
                  onChange={(e) => setDepositPercentage(Number(e.target.value))}
                />
              </div>
            )}
            {paymentPlan === 'pay_after_delivery' && (
              <div>
                <label htmlFor="contractdetail-credit-days-after-delivery" className="form-label">
                  Credit days after delivery
                </label>
                <input
                  id="contractdetail-credit-days-after-delivery"
                  type="number"
                  min="0"
                  max="365"
                  className="form-input"
                  value={creditDays}
                  onChange={(e) => setCreditDays(Number(e.target.value))}
                />
              </div>
            )}
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={paymentEvidenceRequired}
                onChange={(e) => setPaymentEvidenceRequired(e.target.checked)}
              />{' '}
              Require payment proof for every installment
            </label>
            <div>
              <label htmlFor="contractdetail-commercial-note-optional" className="form-label">
                Commercial note (optional)
              </label>
              <textarea
                id="contractdetail-commercial-note-optional"
                className="form-input"
                rows={3}
                value={termsNote}
                onChange={(e) => setTermsNote(e.target.value)}
              />
            </div>
            <ErrorBox message={termsProposalError} />
            <ModalButtons
              busy={termsLoading}
              onCancel={closeTerms}
              onConfirm={saveTerms}
              confirmLabel="Propose terms"
            />
          </div>
        </Modal>
      )}
      <ConfirmDialog
        open={termsReview !== null}
        title="Review payment terms confirmation"
        message={termsReview || ''}
        confirmLabel="Confirm reviewed terms"
        loading={termsLoading}
        error={termsReviewError}
        onConfirm={() => void confirmTerms()}
        onCancel={() => {
          if (!termsLoading) setTermsReview(null);
        }}
      />
    </Layout>
  );
}

function Field({
  label,
  value,
  highlight = false,
  mono = false,
}: {
  label: string;
  value: string;
  highlight?: boolean;
  mono?: boolean;
}) {
  return (
    <div>
      <div className="text-[10px] text-text-muted uppercase tracking-wider mb-1">{label}</div>
      <div
        className={`${highlight ? 'text-xl font-bold text-brand-400' : 'text-sm font-medium'} ${mono || highlight ? 'font-mono' : ''}`}
      >
        {value || '—'}
      </div>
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
      <div className="modal">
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
    <div
      role="alert"
      className="bg-red-900/10 border border-red-500/30 rounded-sm px-3 py-2 text-xs text-red-400"
    >
      {message}
    </div>
  ) : null;
}

function ModalButtons({
  busy,
  onCancel,
  onConfirm,
  confirmLabel,
}: {
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  confirmLabel: string;
}) {
  return (
    <div className="flex gap-2 pt-1">
      <button className="btn flex-1 justify-center" onClick={onCancel} disabled={busy}>
        Cancel
      </button>
      <button className="btn btn-primary flex-1 justify-center" onClick={onConfirm} disabled={busy}>
        {busy ? 'Working…' : confirmLabel}
      </button>
    </div>
  );
}

function downloadContract(c: any, toast: (type: any, message: string) => void) {
  const exportData = {
    contractId: c.id,
    seller: c.seller_name,
    buyer: c.buyer_name,
    quantityKg: c.quantity_kg,
    pricePerKg: c.price_per_kg,
    currency: c.currency,
    incoterm: c.incoterm,
    status: c.status,
    complianceScheme: c.compliance_scheme,
    complianceReference: c.compliance_reference,
    transportCoordinator: c.transport_coordinator_name,
    exportedAt: new Date().toISOString(),
  };
  const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `contract-${c.id.slice(0, 8)}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
  toast('success', 'Agreement record downloaded');
}
