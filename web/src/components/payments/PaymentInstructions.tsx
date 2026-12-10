import { useState } from 'react';

const methodLabels = {
  mobile_money: 'Mobile money',
  local_bank: 'Local bank transfer',
  swift: 'International bank transfer (SWIFT)',
};
type Method = keyof typeof methodLabels;
export type PaymentInstruction = {
  id: string;
  version: number;
  details: Record<string, string> & { method: Method };
};
const fields = {
  beneficiary: 'Registered recipient or beneficiary name',
  country: 'Country code (e.g. GH)',
  provider: 'Mobile money provider',
  mobile: 'Recipient number with country code (e.g. +233…) ',
  bank: 'Bank name',
  account: 'Account number or IBAN',
  routing: 'Routing or branch code (optional)',
  swift: 'SWIFT/BIC',
  beneficiaryAddress: 'Beneficiary address (optional)',
  bankAddress: 'Bank address (optional)',
  intermediary: 'Intermediary bank details (optional)',
  memo: 'Memo to enter when sending payment',
};
type Field = keyof typeof fields;
const methodFields: Record<Method, Field[]> = {
  mobile_money: ['provider', 'mobile'],
  local_bank: ['bank', 'account', 'routing'],
  swift: ['bank', 'account', 'swift', 'beneficiaryAddress', 'bankAddress', 'intermediary'],
};
const chargeLabels = { buyer: 'Buyer pays', supplier: 'Supplier pays', shared: 'Shared' };
const optional = ['routing', 'beneficiaryAddress', 'bankAddress', 'intermediary'];

export default function PaymentInstructions({
  instruction,
  editable,
  disabled,
  onPublish,
}: {
  instruction?: PaymentInstruction | null;
  editable: boolean;
  disabled: boolean;
  onPublish: (details: Record<string, string>) => void;
}) {
  const [method, setMethod] = useState<Method>(instruction?.details.method ?? 'mobile_money');
  const visibleFields: Field[] = ['beneficiary', 'country', ...methodFields[method], 'memo'];

  return (
    <div className="mt-3 space-y-2 text-sm">
      {instruction && (
        <>
          <h4 className="font-semibold">
            {methodLabels[instruction.details.method]} · Version {instruction.version}
          </h4>
          <dl>
            {Object.entries(fields).map(([key, label]) =>
              instruction.details[key] ? (
                <div key={key} className="flex flex-wrap gap-x-2">
                  <dt className="text-text-muted">{label.replace(' (optional)', '')}</dt>
                  <dd className="break-all">{instruction.details[key]}</dd>
                </div>
              ) : null,
            )}
            <div>
              Transfer charges:{' '}
              {chargeLabels[instruction.details.charges as keyof typeof chargeLabels]}
            </div>
          </dl>
        </>
      )}
      {editable && (
        <details
          onToggle={(event) => {
            const details = event.currentTarget;
            if (details.open) details.querySelector('form')?.scrollIntoView({ block: 'start' });
          }}
        >
          <summary className="cursor-pointer font-semibold">
            {instruction ? 'Replace payment instructions' : 'Share payment instructions'}
          </summary>
          <form
            className="scroll-mt-24 mt-2 grid gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const details = Object.fromEntries(
                Array.from(new FormData(event.currentTarget), ([key, value]) => [
                  key,
                  String(value).trim(),
                ]).filter(([, value]) => Boolean(value)),
              );
              onPublish(details);
            }}
          >
            <label>
              Payment method
              <select
                name="method"
                className="form-input"
                value={method}
                onChange={(event) => setMethod(event.target.value as Method)}
              >
                {Object.entries(methodLabels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {visibleFields.map((key) => (
              <label key={key}>
                {fields[key]}
                <input
                  className="form-input"
                  name={key}
                  required={!optional.includes(key)}
                  maxLength={key === 'country' ? 2 : 240}
                  defaultValue={instruction?.details[key] ?? ''}
                />
              </label>
            ))}
            <label>
              Transfer charges
              <select
                name="charges"
                className="form-input"
                defaultValue={instruction?.details.charges ?? ''}
                required
              >
                <option value="">Select who pays</option>
                {Object.entries(chargeLabels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" disabled={disabled} className="btn btn-primary">
              Publish payment instructions
            </button>
          </form>
        </details>
      )}
    </div>
  );
}
