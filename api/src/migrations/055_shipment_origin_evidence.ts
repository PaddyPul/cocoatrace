import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    CREATE TABLE shipment_origin_evidence (
      shipment_id UUID NOT NULL REFERENCES shipments(id),
      revision INTEGER NOT NULL CHECK (revision > 0),
      evidence JSONB NOT NULL,
      assessment JSONB NOT NULL,
      submitted_by UUID NOT NULL REFERENCES users(id),
      submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      reviewed_by UUID REFERENCES users(id),
      reviewed_at TIMESTAMPTZ,
      decision TEXT CHECK (decision IN ('accepted', 'changes_requested')),
      review_note TEXT,
      PRIMARY KEY (shipment_id, revision),
      CHECK ((decision IS NULL AND reviewed_by IS NULL AND reviewed_at IS NULL)
          OR (decision IS NOT NULL AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
    );
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP TABLE shipment_origin_evidence');
}
