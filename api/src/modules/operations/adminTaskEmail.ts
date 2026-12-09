import { config } from '../../config/env';
import { query } from '../../db';
import { emailSender, type EmailSender, type EmailMessage } from '../../services/emailSender';
import { isEnvelopeAddress } from '../../services/emailAddress';

type Task = { kind: 'registration' | 'fee_payment'; id: string; record_id: string; email: string };
const maxAttempts = 8;

export function adminTaskMessage(task: Task, webUrl: string): EmailMessage {
  const registration = task.kind === 'registration';
  const path = registration
    ? `/access-applications?search=${encodeURIComponent(task.record_id)}`
    : `/platform-fees/${encodeURIComponent(task.record_id)}`;
  const title = registration
    ? 'Registration awaiting approval'
    : 'Platform fee awaiting confirmation';
  return {
    to: task.email,
    category: 'admin_task',
    subject: title,
    text: `${title}\n\nSign in to review the pending task.\n${new URL(path, webUrl).href}`,
  };
}

// The tracked job's advisory lock serializes delivery across API instances.
export async function processAdminTaskEmails(delivery: EmailSender = emailSender()) {
  if (!config.adminTaskEmailEnabled || config.demoMode || config.emailDriver !== 'smtp') return {};
  const recipients = await query<{ email: string }>(`
    SELECT DISTINCT lower(u.email) email FROM users u
      JOIN organizations o ON o.id=u.organization_id
      JOIN user_roles ur ON ur.user_id=u.id
      JOIN roles r ON r.id=ur.role_id
    WHERE u.active AND u.access_suspended_at IS NULL AND o.access_suspended_at IS NULL
      AND o.verification_status='verified' AND '*'=ANY(r.permissions)
  `);
  const addresses = [
    ...new Set([...recipients.rows.map(({ email }) => email), ...config.adminTaskEmailRecipients]),
  ].filter((email) => isEnvelopeAddress(email));
  const work = await query<Task>(
    `
    WITH tasks AS (
      SELECT 'registration' kind,id,id record_id,email_verified_at submitted_at
      FROM organization_access_applications WHERE status='pending_review'
      UNION ALL
      SELECT 'fee_payment',s.id,f.contract_id,s.submitted_at
      FROM platform_fee_submissions s JOIN platform_fee_invoices f ON f.id=s.fee_id
      WHERE s.status='submitted'
    )
    SELECT t.kind,t.id,t.record_id,e.email FROM tasks t CROSS JOIN unnest($1::text[]) e(email)
    LEFT JOIN admin_task_email_receipts r ON r.task_kind=t.kind AND r.task_id=t.id
      AND r.recipient_email=e.email
    WHERE r.sent_at IS NULL AND coalesce(r.attempts,0)<$2
      AND (r.next_attempt_at IS NULL OR r.next_attempt_at<=NOW())
    ORDER BY t.submitted_at,t.id,e.email LIMIT 20
  `,
    [addresses, maxAttempts],
  );
  let failed = 0;
  for (const task of work.rows) {
    const key = [task.kind, task.id, task.email];
    await query(
      `
      INSERT INTO admin_task_email_receipts(task_kind,task_id,recipient_email,attempts,next_attempt_at)
      VALUES($1,$2,$3,1,NOW()+interval '5 minutes')
      ON CONFLICT(task_kind,task_id,recipient_email) DO UPDATE
      SET attempts=admin_task_email_receipts.attempts+1,next_attempt_at=NOW()+interval '5 minutes'
    `,
      key,
    );
    try {
      const result = await delivery.send(adminTaskMessage(task, config.publicWebUrl));
      if (result.status !== 'sent') throw new Error('Admin task email suppressed');
    } catch {
      failed++;
      continue;
    }
    await query(
      `UPDATE admin_task_email_receipts SET sent_at=NOW()
      WHERE task_kind=$1 AND task_id=$2 AND recipient_email=$3`,
      key,
    );
  }
  return { failed };
}
