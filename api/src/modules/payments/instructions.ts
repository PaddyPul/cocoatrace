import { assertMutationAssurance, type AssuranceActor } from '../mfa/assurance';
import { z } from 'zod';
import { ConflictError, NotFoundError } from '../../errors';
import { inTradeTransaction, recordTradeAudit, type TradeActor } from '../trading/transaction';
import { lockPayment, requireAgreed } from './locking';

const common = {
  beneficiary: z.string().trim().min(2).max(160),
  country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/),
  memo: z.string().trim().min(1).max(100),
  charges: z.enum(['buyer', 'supplier', 'shared']),
};
const bank = {
  bank: z.string().trim().min(2).max(160),
  account: z
    .string()
    .trim()
    .min(4)
    .max(42)
    .regex(/^[a-zA-Z0-9 -]+$/),
};
export const paymentInstructionSchema = z.discriminatedUnion('method', [
  z
    .object({
      ...common,
      method: z.literal('mobile_money'),
      provider: z.string().trim().min(2).max(80),
      mobile: z
        .string()
        .trim()
        .regex(/^\+[1-9][0-9]{7,14}$/),
    })
    .strict(),
  z
    .object({
      ...common,
      ...bank,
      method: z.literal('local_bank'),
      routing: z.string().trim().min(1).max(60).optional(),
    })
    .strict(),
  z
    .object({
      ...common,
      ...bank,
      method: z.literal('swift'),
      swift: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/),
      beneficiaryAddress: z.string().trim().min(1).max(240).optional(),
      bankAddress: z.string().trim().min(1).max(240).optional(),
      intermediary: z.string().trim().min(1).max(240).optional(),
    })
    .strict(),
]);

export async function publishPaymentInstructions(
  actor: TradeActor & AssuranceActor,
  id: string,
  details: z.infer<typeof paymentInstructionSchema>,
) {
  return inTradeTransaction(async (client) => {
    await assertMutationAssurance(client, actor);
    const { contract, payment } = await lockPayment(client, actor, id, 'seller', true);
    requireAgreed(contract);
    const fee = (
      await client.query(
        `SELECT f.policy_version,t.terms_accepted_at FROM platform_fee_invoices f
       LEFT JOIN fee_collection_terms t ON t.fee_id=f.id WHERE f.contract_id=$1`,
        [contract.id],
      )
    ).rows[0];
    if (fee?.policy_version === 'seller-predispatch-v3' && !fee.terms_accepted_at)
      throw new ConflictError('Accept the platform fee terms before sharing payment instructions');

    const item = (
      await client.query(
        'SELECT status FROM payment_installments WHERE id=$1 AND payment_request_id=$2 FOR UPDATE',
        [id, payment.id],
      )
    ).rows[0];
    if (!item) throw new NotFoundError('Payment installment');
    if (!['awaiting_trigger', 'due'].includes(item.status))
      throw new ConflictError('Payment instructions can only change before submission');

    const instruction = (
      await client.query(
        `INSERT INTO goods_payment_instructions (installment_id, version, details)
       SELECT $1, COALESCE(MAX(version),0)+1, $2
       FROM goods_payment_instructions WHERE installment_id=$1
       RETURNING id, version`,
        [id, details],
      )
    ).rows[0];
    // The existing installment update trigger refreshes the buyer's notification feed.
    await client.query('UPDATE payment_installments SET updated_at=NOW() WHERE id=$1', [id]);
    await recordTradeAudit(
      client,
      actor,
      'payment.instructions.publish',
      'payment_installment',
      id,
      {
        instructionId: instruction.id,
        version: instruction.version,
        method: details.method,
      },
    );
    return instruction;
  });
}
