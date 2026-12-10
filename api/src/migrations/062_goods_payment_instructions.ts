import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    CREATE TABLE goods_payment_instructions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      installment_id UUID NOT NULL REFERENCES payment_installments(id) ON DELETE CASCADE,
      version INTEGER NOT NULL CHECK (version > 0),
      details JSONB NOT NULL,
      published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (installment_id, version)
    );
    ALTER TABLE payment_installments ADD COLUMN submitted_instruction_id UUID
      REFERENCES goods_payment_instructions(id) ON DELETE SET NULL;
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    ALTER TABLE payment_installments DROP COLUMN submitted_instruction_id;
    DROP TABLE goods_payment_instructions;
  `);
}
