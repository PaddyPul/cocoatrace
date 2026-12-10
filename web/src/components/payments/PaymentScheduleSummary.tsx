import { fmtMoney } from '../shared/helpers';

export default function PaymentScheduleSummary({
  installments,
  currency,
  precision,
}: {
  installments?: {
    id: string;
    installment_type: string;
    amount_due: string | number;
    due_trigger: string;
  }[];
  currency: string;
  precision?: number;
}) {
  if (!installments?.length) return null;
  return (
    <section className="rounded border border-border bg-surface p-4">
      <h3 className="mb-2 font-semibold">Payment schedule</h3>
      <ul className="space-y-2 text-sm">
        {installments.map((item) => (
          <li key={item.id} className="flex flex-wrap justify-between gap-2">
            <span className="capitalize">
              {item.installment_type.replace(/_/g, ' ')} · {item.due_trigger.replace(/_/g, ' ')}
            </span>
            <strong>{fmtMoney(Number(item.amount_due), currency, precision)}</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}
