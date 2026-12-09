import type { TradeAction } from '../tradeActions/types';
import { loadExpiryActions, loadRecallDeadlineActions } from './timeBoundActions';
import type { AuthenticatedActor } from '../../services/authSessionService';
import type { Execute } from '../catalog/paging';
import { AppError } from '../../errors';
import { loadTradeActions } from '../../services/tradeActionRepository';
import { loadTransportTimingNotices } from '../transportTiming/notices';
import { loadDispatchAcknowledgementActions } from '../dispatchAcknowledgement/actions';

// All producers enforce their own SQL sentinel before hydration. Never truncate a
// combined current feed: callers must receive an explicit incomplete-scope error.
export async function currentNotificationActions(actor: AuthenticatedActor, execute: Execute) {
  const [trade, timing, dispatch, expiry, recall, instructions] = await Promise.all([
    loadTradeActions(actor, undefined, execute, 1000),
    loadTransportTimingNotices(actor, execute),
    loadDispatchAcknowledgementActions(actor, execute),
    loadExpiryActions(actor, execute),
    loadRecallDeadlineActions(actor, execute),
    paymentInstructionActions(actor, execute),
  ]);
  const actions = [...trade, ...timing, ...dispatch, ...expiry, ...recall, ...instructions];
  if (actions.length > 1000)
    throw new AppError(
      'Current notifications exceed the supported scope',
      503,
      'NOTICE_SCOPE_EXCEEDED',
    );
  return actions;
}

async function paymentInstructionActions(
  actor: AuthenticatedActor,
  execute: Execute,
): Promise<TradeAction[]> {
  if (!actor.permissions.includes('payment.read') && !actor.permissions.includes('*')) return [];
  const { rows } = await execute(
    `SELECT p.id AS payment_id, p.contract_id, i.id AS installment_id,
            latest.id AS instruction_id, latest.version, latest.published_at
     FROM sales_contracts c JOIN payment_requests p ON p.contract_id=c.id
     JOIN payment_installments i ON i.payment_request_id=p.id
     JOIN LATERAL (
       SELECT g.id,g.version,g.published_at FROM goods_payment_instructions g
       WHERE g.installment_id=i.id ORDER BY g.version DESC LIMIT 1
     ) latest ON TRUE
     WHERE c.buyer_organization_id=$1 AND c.status<>'cancelled'
       AND c.payment_terms_status='agreed' AND i.status IN ('awaiting_trigger','due')
     ORDER BY i.id LIMIT 1001`,
    [actor.organizationId],
  );
  return rows.map((row) => ({
    id: `payment-instructions:${row.instruction_id}`,
    kind: 'payment',
    occurredAt: row.published_at as Date,
    priority: 5,
    requiresAction: true,
    title: row.version === 1 ? 'Payment instructions available' : 'Payment instructions changed',
    description: 'Open the goods payment to review the current payment details.',
    actionLabel: 'Review payment details',
    actionPath: `/payments/${row.payment_id}`,
    contractId: String(row.contract_id),
    installmentId: String(row.installment_id),
    operation: 'view',
  }));
}
