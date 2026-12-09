import { FinishedSetup, list, type SpecChoice } from './FinishedProducts';
import { useEffect, useState } from 'react';
import { api, ApiError } from '../../api/http';

type Holding = {
  id: string;
  batchId: string;
  crop: string;
  quantityKg: number;
  source: string;
  plotCode?: string;
  supplierLot?: string;
  ingredient?: string;
  needsHarvestDeclaration?: boolean;
};
const types = [
  ['process', 'Process'],
  ['blend', 'Mix ingredients'],
  ['package', 'Pack or divide'],
  ['repack', 'Repack'],
] as const;
const grams = (kg: string) =>
  /^\d+(\.\d{1,3})?$/.test(kg) ? Math.round(Number(kg) * 1000) : Number.NaN;
const ingredientKey = (value: string) => value.trim().toLowerCase();

const steps = ['Choose what to make', 'Add what you used', 'Check weights and save'] as const;

type Selection = Record<string, { holding: Holding; kg: string }>;
type Declarations = Record<string, { name: string; allergens: string; confirmed: boolean }>;
type Draft = {
  step: number;
  specId: string;
  selected: Selection;
  declarations: Declarations;
  reference: string;
  code: string;
  eventType: string;
  output: string;
  loss: string;
  plannedInput: string;
};

function readDraft(key: string): Partial<Draft> {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

export default function ProductionForm({
  onCreated,
  draftOwner,
  onViewBatch,
}: {
  onCreated: (batchId: string) => void;
  draftOwner: string;
  onViewBatch: (batchId: string) => void;
}) {
  const draftKey = `bettertrade.production.draft.v1.${draftOwner}`;
  const [initialDraft] = useState(() => readDraft(draftKey));
  const [step, setStep] = useState(() => {
    if (initialDraft.step === 1 || initialDraft.step === 2) return initialDraft.step;
    return initialDraft.reference &&
      initialDraft.output &&
      Object.keys(initialDraft.selected ?? {}).length
      ? 2
      : 0;
  });
  const [showRecipeSetup, setShowRecipeSetup] = useState(false);
  const [tab, setTab] = useState('Overview');
  const [declarations, setDeclarations] = useState<Declarations>(initialDraft.declarations ?? {});
  const [specs, setSpecs] = useState<SpecChoice[]>([]);
  const [finishedSpecId, setFinishedSpecId] = useState(initialDraft.specId ?? '');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({ search: '', attempt: 0 });
  const [stock, setStock] = useState<Holding[]>([]);
  const [recent, setRecent] = useState<{ id: string; name: string }[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [selected, setSelected] = useState<Selection>(initialDraft.selected ?? {});
  const [reference, setReference] = useState(initialDraft.reference ?? '');
  const [code, setCode] = useState(initialDraft.code ?? '');
  const [eventType, setEventType] = useState(initialDraft.eventType ?? 'process');
  const [output, setOutput] = useState(initialDraft.output ?? '');
  const [plannedInput, setPlannedInput] = useState(initialDraft.plannedInput ?? '');
  const [loss, setLoss] = useState(initialDraft.loss ?? '0');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [deliveryIngredient, setDeliveryIngredient] = useState('');
  useEffect(() => {
    let active = true;
    setLoading(true);
    api<SpecChoice[]>('GET', '/production/specifications')
      .then((result) => {
        if (active) setSpecs(result);
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      });
    api<{ items: Holding[]; hasMore: boolean; recent?: { id: string; name: string }[] }>(
      'GET',
      `/production/inputs?${new URLSearchParams({ search: filters.search })}`,
    )
      .then((result) => {
        if (active) {
          setStock(result.items);
          setHasMore(result.hasMore);
          setRecent(result.recent ?? []);
          setError('');
        }
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filters]);

  const entries = Object.values(selected);
  const selectedSpec = specs.find(({ id }) => id === finishedSpecId)?.specification;
  const chooseRecipe = (id: string) => {
    const spec = specs.find((item) => item.id === id);
    setFinishedSpecId(id);
    if (!spec) return;
    if (id !== finishedSpecId) {
      setSelected({});
      setDeclarations({});
      setPlannedInput('');
      setStep(1);
    }
    setCode(spec.specification.productCode);
    setEventType('blend');
  };
  const draftExists = !!(
    reference ||
    finishedSpecId ||
    entries.length ||
    output ||
    code ||
    eventType !== 'process' ||
    loss !== '0'
  );
  useEffect(() => {
    try {
      if (draftExists)
        localStorage.setItem(
          draftKey,
          JSON.stringify({
            step,
            specId: finishedSpecId,
            selected,
            declarations,
            reference,
            code,
            eventType,
            output,
            loss,
            plannedInput,
          }),
        );
      else localStorage.removeItem(draftKey);
    } catch {
      // The form remains usable when storage is unavailable.
    }
  }, [
    draftKey,
    draftExists,
    step,
    finishedSpecId,
    selected,
    declarations,
    reference,
    code,
    eventType,
    output,
    loss,
    plannedInput,
  ]);
  const inputGrams = entries.reduce((sum, entry) => sum + (grams(entry.kg) || 0), 0);
  const lotWeightsValid =
    entries.length > 0 &&
    Number.isSafeInteger(inputGrams) &&
    entries.every(
      ({ kg, holding }) => grams(kg) > 0 && grams(kg) <= grams(String(holding.quantityKg)),
    );
  const weightsValid =
    lotWeightsValid &&
    grams(output) > 0 &&
    grams(loss) >= 0 &&
    inputGrams === grams(output) + grams(loss);
  const declarationsReady =
    !finishedSpecId ||
    entries.every(
      ({ holding }) =>
        !holding.needsHarvestDeclaration ||
        (declarations[holding.id]?.name.trim() && declarations[holding.id]?.confirmed),
    );
  const usedFor = (ingredient: string) =>
    entries.reduce(
      (sum, { holding, kg }) =>
        ingredientKey(declarations[holding.id]?.name || holding.ingredient || holding.crop) ===
        ingredientKey(ingredient)
          ? sum + (grams(kg) || 0)
          : sum,
      0,
    );

  const recipeTotal = selectedSpec?.ingredientGrams.reduce((sum, weight) => sum + weight, 0) ?? 0;
  const plannedGrams = grams(plannedInput);
  const targetFor = (index: number) =>
    selectedSpec
      ? Math.round(
          (selectedSpec.ingredientGrams[index] * (plannedGrams > 0 ? plannedGrams : recipeTotal)) /
            recipeTotal,
        )
      : 0;
  const addHolding = (holding: Holding) => {
    const ingredient = holding.ingredient ?? holding.crop;
    const recipeIndex =
      selectedSpec?.ingredients.findIndex(
        (name) => ingredientKey(name) === ingredientKey(ingredient),
      ) ?? -1;
    const suggested =
      recipeIndex >= 0
        ? Math.min(grams(String(holding.quantityKg)), targetFor(recipeIndex) - usedFor(ingredient))
        : grams(String(holding.quantityKg));
    setSelected((current) => ({
      ...current,
      [holding.id]: { holding, kg: suggested > 0 ? String(suggested / 1000) : '' },
    }));
  };
  const recipeWeightsValid =
    !selectedSpec ||
    (Number.isSafeInteger(inputGrams) &&
      inputGrams > 0 &&
      selectedSpec.ingredients.every(
        (ingredient, index) =>
          BigInt(usedFor(ingredient)) * BigInt(recipeTotal) ===
          BigInt(selectedSpec.ingredientGrams[index]) * BigInt(inputGrams),
      ));
  const submit = async () => {
    const inputs = entries.map(({ holding, kg }) => {
      const declaration = declarations[holding.id];
      return {
        holdingId: holding.id,
        grams: grams(kg),
        ...(finishedSpecId && holding.needsHarvestDeclaration && declaration?.confirmed
          ? {
              harvestDeclaration: {
                name: declaration.name,
                allergens: list(declaration.allergens),
              },
            }
          : {}),
      };
    });
    if (
      !inputs.length ||
      inputs.some((input) => !(input.grams > 0)) ||
      !(grams(output) > 0) ||
      inputGrams !== grams(output) + grams(loss)
    ) {
      setError(
        'Enter positive input and output weights. Input weight must equal output plus loss.',
      );
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await api<{ batchId: string }>('POST', '/production/events', {
        reference,
        finishedSpecId: finishedSpecId || undefined,
        productCode: code,
        eventType,
        outputGrams: grams(output),
        lossGrams: grams(loss),
        inputs,
      });
      try {
        localStorage.removeItem(draftKey);
      } catch {
        /* Storage is optional. */
      }
      onCreated(result.batchId);
    } catch (err) {
      if (err instanceof ApiError && err.status >= 500) {
        const support = err.requestId ? ` Error reference ${err.requestId}.` : '';
        setError(
          `The server could not confirm the save. Your draft is still here. Reopen Production and check Recently made before trying again.${support}`,
        );
      } else {
        setError(err instanceof Error ? err.message : 'Unable to record production.');
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      <nav aria-label="Production sections" className="flex flex-wrap gap-2">
        {['Overview', 'Recipes', 'Record batch'].map((section) => (
          <button
            key={section}
            type="button"
            className={section === tab ? 'btn btn-primary' : 'btn'}
            aria-pressed={section === tab}
            onClick={() => setTab(section)}
          >
            {section}
          </button>
        ))}
      </nav>
      {tab === 'Overview' && (
        <section className="space-y-5 rounded-xl border border-border p-5">
          <div>
            <h2 className="text-xl font-semibold">
              {draftExists ? 'Pick up where you left off' : 'Make a batch'}
            </h2>
            <p className="text-sm text-muted">
              To mix ingredients, start with a recipe, check what you have, then record the batch.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setTab(draftExists ? 'Record batch' : 'Recipes')}
            >
              {draftExists ? 'Continue batch draft' : 'Start with a recipe'}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => setTab(draftExists ? 'Recipes' : 'Record batch')}
            >
              {draftExists ? 'Go to recipes' : 'Record a batch without a recipe'}
            </button>
          </div>
          {recent.length > 0 && (
            <div>
              <h3 className="font-semibold">Recently made</h3>
              <ul className="mt-2 space-y-2">
                {recent.map((batch) => (
                  <li key={batch.id}>
                    <button type="button" className="btn" onClick={() => onViewBatch(batch.id)}>
                      {batch.name}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
      {tab === 'Recipes' && specs.length > 0 && !showRecipeSetup && (
        <section className="space-y-3 rounded-xl border border-border p-5">
          <h2 className="text-xl font-semibold">Choose a recipe</h2>
          <div className="space-y-2">
            {specs.map(({ id, specification }) => (
              <button
                key={id}
                type="button"
                className={id === finishedSpecId ? 'btn btn-primary' : 'btn'}
                onClick={() => chooseRecipe(id)}
              >
                {specification.name} · version {specification.version}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!selectedSpec}
            onClick={() => {
              setStep(1);
              setTab('Record batch');
            }}
          >
            Next · choose ingredient lots
          </button>
          <button type="button" className="btn ml-2" onClick={() => setShowRecipeSetup(true)}>
            Add a recipe
          </button>
        </section>
      )}
      {tab === 'Record batch' && deliveryIngredient && (
        <FinishedSetup
          key={`delivery-${deliveryIngredient}`}
          initialMode="intake"
          initialIngredient={deliveryIngredient}
          onNext={() => setDeliveryIngredient('')}
          onSaved={() => {
            setDeliveryIngredient('');
            setFilters((current) => ({ ...current, attempt: current.attempt + 1 }));
          }}
        />
      )}
      {tab === 'Recipes' && !loading && (showRecipeSetup || !specs.length) && (
        <FinishedSetup
          key={tab}
          initialMode="spec"
          onNext={() => {
            setShowRecipeSetup(false);
            if (!specs.length) setTab('Overview');
          }}
          onSaved={(recipe) => {
            setFilters((current) => ({ ...current, attempt: current.attempt + 1 }));
            if (!recipe) return;
            setShowRecipeSetup(false);
            setFinishedSpecId(recipe.id);
            setCode(recipe.productCode);
            setEventType('blend');
            setSelected({});
            setDeclarations({});
            setOutput('');
            setPlannedInput('');
            setLoss('0');
            setReference('');
            setStep(1);
            setTab('Record batch');
          }}
        />
      )}
      {tab === 'Record batch' && !deliveryIngredient && (
        <ol aria-label="Batch progress" className="flex flex-wrap gap-3 text-sm">
          {['Choose a recipe', 'Choose ingredients', 'Review batch', 'Pack and release'].map(
            (label, index) => (
              <li
                key={label}
                aria-current={step === index ? 'step' : undefined}
                className={step === index ? 'font-semibold' : 'text-muted'}
              >
                {index + 1}. {label}
              </li>
            ),
          )}
        </ol>
      )}
      <section
        hidden={tab !== 'Record batch' || Boolean(deliveryIngredient)}
        className="space-y-4 rounded-xl border border-border p-5"
      >
        <p className="text-sm text-muted">
          Step {step + 1} of {steps.length}
        </p>
        <h2 className="text-xl font-semibold">{steps[step]}</h2>
        <div hidden={step !== 0} className="space-y-4">
          <label className="block">
            What are you making?
            <select
              className="form-select"
              value={finishedSpecId}
              disabled={busy}
              onChange={(event) => {
                const spec = specs.find((item) => item.id === event.target.value);
                if (!spec) setCode('');
                if (spec) chooseRecipe(event.target.value);
                else setFinishedSpecId('');
              }}
            >
              <option value="">One ingredient · no recipe</option>
              {specs.map(({ id, specification }) => (
                <option key={id} value={id}>
                  {specification.name} · {specification.version}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            What did you do?
            <select
              className="form-select"
              value={eventType}
              disabled={busy}
              onChange={(event) => setEventType(event.target.value)}
            >
              {types.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {!finishedSpecId && (
            <label className="block">
              Product code
              <input
                className="form-input"
                placeholder="e.g. 0902"
                value={code}
                maxLength={8}
                inputMode="numeric"
                disabled={busy}
                onChange={(event) => setCode(event.target.value)}
              />
              <span className="text-sm text-muted">
                Enter the product code you use for this batch.
              </span>
            </label>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!code.trim()}
            onClick={() => setStep(1)}
          >
            Next · add ingredients
          </button>
        </div>
        <div hidden={step !== 1} className="space-y-4">
          {selectedSpec && eventType === 'blend' && (
            <div className="rounded border border-border p-3">
              <label className="block">
                Planned total ingredient weight (kg)
                <input
                  className="form-input"
                  inputMode="decimal"
                  placeholder="e.g. 6"
                  value={plannedInput}
                  onChange={(event) => setPlannedInput(event.target.value)}
                />
              </label>
              <p>
                Leave blank to show the full recipe. For a smaller batch, enter its total weight and
                use the targets below. Add another lot if one lot has too little stock.
              </p>
              {plannedInput && !(plannedGrams > 0) && (
                <p role="alert">Enter a positive weight with up to three decimal places.</p>
              )}
              {selectedSpec.ingredients.map((ingredient, index) => {
                return (
                  <div className="mt-2 flex flex-wrap items-center gap-2" key={ingredient}>
                    <span>
                      {ingredient} · {usedFor(ingredient) / 1000} kg selected ·{' '}
                      {targetFor(index) / 1000} kg target
                    </span>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setDeliveryIngredient(ingredient)}
                    >
                      Add a delivery for {ingredient}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          <details>
            <summary>Find an ingredient by name, farm or lot</summary>
            <label className="block">
              Search ingredients
              <input
                className="form-input"
                value={search}
                placeholder="e.g. Ginger or GCT-GIN-B"
                maxLength={100}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            <button
              type="button"
              className="btn"
              disabled={loading || busy}
              onClick={() => setFilters({ search, attempt: filters.attempt + 1 })}
            >
              Search
            </button>
          </details>
          {loading && <p role="status">Loading available inputs…</p>}
          {!loading && !stock.length && (
            <p>
              No matching stock is ready. Check your search, receive an ingredient, or link an
              existing harvest to a field plot.
            </p>
          )}
          {hasMore && (
            <p>Showing 100 inputs. Search by farm, commodity or batch ID to narrow the list.</p>
          )}
          <label className="block">
            Choose an ingredient to add
            <select
              className="form-select"
              value=""
              disabled={busy || loading}
              onChange={(event) => {
                const holding = stock.find((row) => row.id === event.target.value);
                if (holding) addHolding(holding);
              }}
            >
              <option value="">Choose from your stock</option>
              {stock
                .filter((row) => !selected[row.id])
                .map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.ingredient ?? row.crop} · {row.source} · {row.quantityKg} kg ·{' '}
                    {row.supplierLot ?? row.plotCode ?? row.batchId.slice(0, 8)}
                  </option>
                ))}
            </select>
          </label>
          {entries.map(({ holding, kg }) => (
            <div className="space-y-2 rounded border border-border p-3" key={holding.id}>
              <label className="flex-1">
                {holding.ingredient ?? holding.crop} · {holding.source} ·{' '}
                {holding.supplierLot ?? holding.plotCode ?? holding.batchId.slice(0, 8)} (kg)
                <input
                  className="form-input"
                  type="text"
                  inputMode="decimal"
                  placeholder="e.g. 4.5"
                  value={kg}
                  disabled={busy}
                  onChange={(event) =>
                    setSelected({ ...selected, [holding.id]: { holding, kg: event.target.value } })
                  }
                />
              </label>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => {
                  const next = { ...selected };
                  delete next[holding.id];
                  setSelected(next);
                }}
              >
                Remove
              </button>
              {finishedSpecId && holding.needsHarvestDeclaration && (
                <fieldset className="space-y-2" disabled={busy}>
                  <legend>Check this farm ingredient</legend>
                  <label className="block">
                    Name in the recipe
                    <input
                      className="form-input"
                      placeholder={holding.crop}
                      value={declarations[holding.id]?.name ?? ''}
                      onChange={(event) =>
                        setDeclarations({
                          ...declarations,
                          [holding.id]: {
                            ...declarations[holding.id],
                            allergens: declarations[holding.id]?.allergens ?? '',
                            name: event.target.value,
                            confirmed: false,
                          },
                        })
                      }
                    />
                  </label>
                  <label className="block">
                    Allergens (separate with commas)
                    <input
                      className="form-input"
                      placeholder="e.g. Milk, Soy"
                      value={declarations[holding.id]?.allergens ?? ''}
                      onChange={(event) =>
                        setDeclarations({
                          ...declarations,
                          [holding.id]: {
                            ...declarations[holding.id],
                            name: declarations[holding.id]?.name ?? '',
                            allergens: event.target.value,
                            confirmed: false,
                          },
                        })
                      }
                    />
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={declarations[holding.id]?.confirmed ?? false}
                      onChange={(event) =>
                        setDeclarations({
                          ...declarations,
                          [holding.id]: {
                            ...declarations[holding.id],
                            name: declarations[holding.id]?.name ?? '',
                            allergens: declarations[holding.id]?.allergens ?? '',
                            confirmed: event.target.checked,
                          },
                        })
                      }
                    />{' '}
                    I checked the ingredient name and allergens. Leave the box above empty only if
                    there are none.
                  </label>
                </fieldset>
              )}
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={() => setStep(0)}>
              Back
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!lotWeightsValid || !recipeWeightsValid || !declarationsReady}
              onClick={() => {
                if (!output || !reference) setOutput(String((inputGrams - grams(loss)) / 1000));
                setStep(2);
              }}
            >
              Next · check weights
            </button>
            {lotWeightsValid && declarationsReady && !recipeWeightsValid && (
              <p role="status">Adjust the ingredient weights to match the recipe proportions.</p>
            )}
            {entries.length > 0 && !lotWeightsValid && (
              <p role="status">Enter a positive weight within the available stock for each lot.</p>
            )}
          </div>
        </div>
        <div hidden={step !== 2} className="space-y-4">
          <ul className="space-y-1 rounded border border-border p-3">
            {entries.map(({ holding, kg }) => (
              <li key={holding.id}>
                {holding.ingredient ?? holding.crop} ·{' '}
                {holding.supplierLot ?? holding.plotCode ?? holding.batchId.slice(0, 8)} · {kg} kg
              </li>
            ))}
          </ul>
          <label className="block">
            Batch name or number
            <input
              className="form-input"
              value={reference}
              maxLength={100}
              disabled={busy}
              placeholder="e.g. SOBOLO-01"
              onChange={(event) => setReference(event.target.value)}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label>
              How much did you make? (kg)
              <input
                className="form-input"
                type="text"
                inputMode="decimal"
                placeholder="e.g. 12"
                value={output}
                disabled={busy}
                onChange={(event) => setOutput(event.target.value)}
              />
            </label>
            <label>
              How much was lost? (kg)
              <input
                className="form-input"
                type="text"
                inputMode="decimal"
                placeholder="e.g. 0"
                value={loss}
                disabled={busy}
                onChange={(event) => setLoss(event.target.value)}
              />
            </label>
          </div>
          <p>Total used {inputGrams / 1000} kg</p>
          {entries.length > 0 && !weightsValid && (
            <p role="status">
              The weight you made plus the weight you lost must match the weight you used. Check
              that each ingredient is within the stock you have.
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="flex flex-wrap gap-2 py-2">
            <button type="button" className="btn" disabled={busy} onClick={() => setStep(1)}>
              Back
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={
                busy ||
                !reference.trim() ||
                !code ||
                !weightsValid ||
                !recipeWeightsValid ||
                !declarationsReady
              }
              onClick={() => void submit()}
            >
              {busy ? 'Recording…' : 'Save batch'}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
