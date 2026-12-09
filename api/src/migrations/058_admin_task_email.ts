import type { Knex } from 'knex';

const jobConstraint = 'operations_job_status_job_name_check';
const existingJobs = "'evidence_scan','evidence_cleanup','payment_reminders','recall_email','fee_statement_email','invitation_email','document_presentation'";

export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    CREATE TABLE admin_task_email_receipts (
      task_kind text NOT NULL CHECK (task_kind IN ('registration','fee_payment')),
      task_id uuid NOT NULL,
      recipient_email text NOT NULL,
      attempts integer NOT NULL DEFAULT 0,
      next_attempt_at timestamptz NOT NULL DEFAULT NOW(),
      sent_at timestamptz,
      PRIMARY KEY (task_kind, task_id, recipient_email)
    );
    ALTER TABLE operations_job_status DROP CONSTRAINT ${jobConstraint};
    ALTER TABLE operations_job_status ADD CONSTRAINT ${jobConstraint}
      CHECK (job_name IN (${existingJobs},'admin_task_email'));
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    DELETE FROM operations_job_status WHERE job_name='admin_task_email';
    ALTER TABLE operations_job_status DROP CONSTRAINT ${jobConstraint};
    ALTER TABLE operations_job_status ADD CONSTRAINT ${jobConstraint}
      CHECK (job_name IN (${existingJobs}));
    DROP TABLE admin_task_email_receipts;
  `);
}
