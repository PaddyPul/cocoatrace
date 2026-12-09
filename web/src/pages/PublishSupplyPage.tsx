import RouteCountrySelect from '../components/shared/RouteCountrySelect';
import { incoterms } from '../domains/marketplace/incoterms';
import { useUnsavedChanges, useDiscardChanges } from '../components/shared/UnsavedChanges';
import { useCatalogPage } from '../components/catalog/useCatalogPage';
import PageNavigation from '../components/catalog/PageNavigation';
import SupplyPathChoice from '../components/supply/SupplyPathChoice';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, Circle, PackageCheck, Sparkles, Sprout } from 'lucide-react';
import TrustClaims from '../components/shared/TrustClaims';
import Layout from '../components/layout/Layout';
import { holdings, listings } from '../api';
import type { Holding } from '../domains/source/types';
import { useToast } from '../components/shared/ToastProvider';

export default function PublishSupplyPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { toast } = useToast();
  const [inventorySearch, setInventorySearch] = useState(params.get('holding') || '');
  const [appliedSearch, setAppliedSearch] = useState(params.get('holding') || '');
  const page = useCatalogPage(holdings.page, { available: 'true', search: appliedSearch });
  const inventory = page.items;
  const [selected, setSelected] = useState('');
  const [quantity, setQuantity] = useState('');
  const [price, setPrice] = useState('');
  const [currency, setCurrency] = useState('EUR');
  const [incoterm, setIncoterm] = useState('CIF');
  const [additionalTerms, setAdditionalTerms] = useState<string[]>([]);
  const [destination, setDestination] = useState('');
  const [originCountry, setOriginCountry] = useState('');
  const [destinationCountry, setDestinationCountry] = useState('');
  const [edited, setEdited] = useState(false);
  const clearUnsaved = useUnsavedChanges(edited, 'Publish supply');
  const discard = useDiscardChanges(edited);
  const resetCommercialDraft = () => {
    setEdited(false);
    setPrice('');
    setCurrency('EUR');
    setIncoterm('CIF');
    setDestination('');
    setOriginCountry('');
    setDestinationCountry('');
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const loading = page.loading;
  useEffect(() => {
    setSelected(inventory[0]?.id || '');
    setQuantity(inventory[0] ? String(inventory[0].quantity_kg) : '');
  }, [inventory]);
  const holding = useMemo(
    () => inventory.find((item) => item.id === selected),
    [inventory, selected],
  );
  const submit = async () => {
    if (!holding) {
      setError('Create or receive inventory before publishing supply.');
      return;
    }
    const quantityKg = Number(quantity);
    const pricePerKg = Number(price);
    if (!Number.isFinite(quantityKg) || quantityKg <= 0) {
      setError('Enter an offer quantity greater than zero.');
      return;
    }
    if (quantityKg > Number(holding.quantity_kg)) {
      setError(
        `Only ${Number(holding.quantity_kg).toLocaleString()} kg is available in this holding.`,
      );
      return;
    }
    if (!Number.isFinite(pricePerKg) || pricePerKg <= 0) {
      setError('Enter a price greater than zero.');
      return;
    }
    if (!destination.trim()) {
      setError('Enter a delivery destination.');
      return;
    }
    if (!originCountry || !destinationCountry) {
      setError('Choose the shipment origin and destination countries.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const created = await listings.create({
        holdingId: holding.id,
        availableQuantityKg: quantityKg,
        pricePerKg,
        currency,
        incoterm,
        additionalIncoterms: additionalTerms.filter((term) => term !== incoterm),
        originLocation:
          holding.warehouse_location || holding.source_region || holding.source_country || '',
        destinationLocation: destination.trim(),
        originCountry,
        destinationCountry,
      });
      toast('success', 'Supply published to matched buyers.');
      setEdited(false);
      clearUnsaved();
      navigate(`/listing/${created.id}`);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Layout
      currentPage="supply-new"
      actions={
        <button className="btn" onClick={() => navigate('/home?mode=sell')}>
          <ArrowLeft size={14} />
          Back to workspace
        </button>
      }
    >
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <input
          aria-label="Search publishable inventory"
          maxLength={80}
          className="form-input flex-1"
          value={inventorySearch}
          onChange={(event) => setInventorySearch(event.target.value)}
          placeholder="Search material, source, warehouse or holding ID"
        />
        <button
          className="btn"
          disabled={busy}
          onClick={() =>
            discard(() => {
              resetCommercialDraft();
              setAppliedSearch(inventorySearch.trim());
              page.refresh();
            })
          }
        >
          Search inventory
        </button>
        <PageNavigation
          page={{
            ...page,
            next: () =>
              discard(() => {
                resetCommercialDraft();
                page.next();
              }),
            previous: () =>
              discard(() => {
                resetCommercialDraft();
                page.previous();
              }),
          }}
          label="inventory"
        />
      </div>
      {loading ? (
        <p role="status">Loading inventory…</p>
      ) : (page.error || error) && !inventory.length ? (
        <p role="alert">Inventory could not be loaded. Retry Search inventory.</p>
      ) : !inventory.length && (appliedSearch || page.pageNumber > 1) ? (
        <p>
          No publishable inventory matches this page. Change your search or return to the previous
          page.
        </p>
      ) : !inventory.length ? (
        <div className="mx-auto max-w-3xl rounded-3xl border border-brand-400/20 bg-surface p-6 sm:p-8">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-400/10 text-brand-400">
            <Sprout size={22} />
          </span>
          <div className="mt-5 text-[10px] font-bold uppercase tracking-[.18em] text-brand-400">
            Inventory required
          </div>
          <h2 className="mt-2 text-3xl font-bold tracking-[-.035em]">
            Create the physical supply before publishing an offer.
          </h2>
          <p className="mt-3 text-sm leading-6 text-text-muted">
            A marketplace listing must point to inventory your organization actually holds. Choose
            direct inventory for conventional material, or source records and a harvest for
            field-level provenance. Organic claims need evidence and review.
          </p>
          <div className="mt-6">
            <SupplyPathChoice />
          </div>
        </div>
      ) : (
        <div
          onChangeCapture={() => setEdited(true)}
          className="grid gap-6 xl:grid-cols-[1.05fr_.95fr]"
        >
          <section>
            <div className="text-[10px] font-bold uppercase tracking-[.18em] text-brand-400">
              Select physical supply
            </div>
            <h2 className="mt-2 text-3xl font-bold tracking-[-.035em]">
              Offer a lot buyers can verify.
            </h2>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-text-muted">
              Only current facts from the selected holding and its product dossier appear to buyers.
              Missing proof remains visible.
            </p>
            <div className="mt-6 rounded-3xl border border-border bg-surface p-5 sm:p-6">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">Available inventory</h3>
                <span className="badge badge-green">
                  {inventory.length} eligible holdings on this page
                </span>
              </div>
              <div className="mt-4 space-y-2">
                {inventory.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => {
                      if (item.id !== selected)
                        discard(() => {
                          resetCommercialDraft();
                          setSelected(item.id);
                          setQuantity(String(item.quantity_kg));
                        });
                    }}
                    className={`flex w-full items-center gap-4 rounded-2xl border p-4 text-left ${selected === item.id ? 'border-brand-400/40 bg-brand-400/5' : 'border-border bg-surface-darker'}`}
                  >
                    <span
                      className={`grid h-8 w-8 place-items-center rounded-full ${selected === item.id ? 'bg-brand-400 text-emerald-950' : 'bg-white/5 text-text-muted'}`}
                    >
                      {selected === item.id ? <Check size={15} /> : <Circle size={14} />}
                    </span>
                    <span className="flex-1">
                      <span className="block text-sm font-semibold">
                        {item.farm_name || item.crop || 'Material inventory'}
                      </span>
                      <span className="mt-1 block text-[10px] text-text-muted">
                        {item.id.slice(0, 8)} · {item.warehouse_location || 'Location not recorded'}
                      </span>
                    </span>
                    <span className="font-mono text-sm">
                      {Number(item.quantity_kg).toLocaleString()} kg
                    </span>
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-4 rounded-3xl border border-border bg-surface p-5 sm:p-6">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Offer quantity (kg)">
                  <input
                    type="number"
                    min="0.001"
                    max={holding?.quantity_kg}
                    className="form-input"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                  />
                </Field>
                <Field label="Price per kg">
                  <input
                    type="number"
                    min="0.01"
                    step="0.0001"
                    className="form-input"
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                  />
                </Field>
                <Field label="Currency">
                  <select
                    aria-label="Supply currency"
                    className="form-select"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                  >
                    {['EUR', 'USD', 'GHS', 'GBP', 'JPY'].map((code) => (
                      <option key={code}>{code}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Preferred Incoterm">
                  <select
                    className="form-select"
                    value={incoterm}
                    onChange={(e) => setIncoterm(e.target.value)}
                  >
                    {incoterms.map((term) => (
                      <option key={term}>{term}</option>
                    ))}
                  </select>
                </Field>
                <fieldset className="space-y-2">
                  <legend className="form-label">Other Incoterms you accept</legend>
                  <div className="flex flex-wrap gap-3">
                    {incoterms
                      .filter((term) => term !== incoterm)
                      .map((term) => (
                        <label key={term} className="flex items-center gap-1">
                          <input
                            type="checkbox"
                            checked={additionalTerms.includes(term)}
                            onChange={(event) => {
                              const checked = event.target.checked;
                              setAdditionalTerms((terms) =>
                                checked ? [...terms, term] : terms.filter((item) => item !== term),
                              );
                            }}
                          />{' '}
                          {term}
                        </label>
                      ))}
                  </div>
                </fieldset>
                <RouteCountrySelect
                  label="Shipment origin country"
                  value={originCountry}
                  onChange={setOriginCountry}
                />
                <RouteCountrySelect
                  label="Shipment destination country"
                  value={destinationCountry}
                  onChange={setDestinationCountry}
                />
                <Field label="Destination">
                  <input
                    className="form-input"
                    value={destination}
                    onChange={(e) => setDestination(e.target.value)}
                  />
                </Field>
              </div>
            </div>
          </section>
          <section className="space-y-4">
            <TrustClaims trust={holding?.trust} />
            <div className="rounded-3xl border border-border bg-surface p-5 sm:p-6">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-[.16em] text-brand-400">
                    Buyer-visible proof
                  </div>
                  <h3 className="mt-1 text-lg font-bold">Supply preview</h3>
                </div>
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-400/10 text-brand-400">
                  <PackageCheck size={22} />
                </span>
              </div>
              <div className="mt-5 space-y-2">
                <Proof
                  title="Identity and quantity"
                  detail={`${Number(quantity || 0).toLocaleString()} kg selected from a recorded physical holding.`}
                  ok
                />
                <Proof
                  title="Field-level origin"
                  detail={
                    holding?.farm_name
                      ? `${holding.farm_name} is linked to the harvest batch.`
                      : 'No farm-level provenance is recorded for this inventory.'
                  }
                  ok={Boolean(holding?.farm_name)}
                />
                <Proof
                  title="Commercial terms"
                  detail={`${incoterm} ${destination} · ${currency} ${Number(price || 0).toFixed(2)}/kg`}
                  ok
                />
              </div>
            </div>
            <div className="rounded-3xl border border-brand-400/20 bg-brand-400/5 p-5 sm:p-6">
              <div className="flex gap-3">
                <span className="grid h-10 w-10 place-items-center rounded-2xl bg-brand-400 text-emerald-950">
                  <Sparkles size={18} />
                </span>
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-[.16em] text-brand-300">
                    Offer assistant
                  </div>
                  <h3 className="mt-1 text-lg font-bold">Publish only what is ready</h3>
                </div>
              </div>
              <p className="mt-4 text-sm leading-6 text-text-muted">
                The selected lot can be matched to buyer needs now. Any missing assurance stays
                visible and cannot be rewritten by the assistant.
              </p>
            </div>
            {error && (
              <div className="rounded-xl border border-red-500/30 bg-red-900/10 p-3 text-xs text-red-300">
                {error}
              </div>
            )}
            <button
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-400 px-5 text-sm font-bold text-emerald-950 disabled:opacity-50"
              onClick={submit}
              disabled={busy}
            >
              {busy ? 'Publishing…' : 'Publish supply'}
            </button>
          </section>
        </div>
      )}
    </Layout>
  );
}
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label>
      <span className="form-label">{label}</span>
      {children}
    </label>
  );
}
function Proof({ title, detail, ok }: { title: string; detail: string; ok: boolean }) {
  return (
    <div className="flex gap-3 rounded-2xl border border-border bg-surface-darker p-4">
      <span
        className={`grid h-7 w-7 shrink-0 place-items-center rounded-full ${ok ? 'bg-brand-400/10 text-brand-400' : 'bg-amber-300/10 text-amber-300'}`}
      >
        {ok ? <Check size={14} /> : <Circle size={13} />}
      </span>
      <div>
        <div className="text-xs font-semibold">{title}</div>
        <div className="mt-1 text-[11px] leading-5 text-text-muted">{detail}</div>
      </div>
    </div>
  );
}
