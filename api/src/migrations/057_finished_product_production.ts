import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    CREATE TABLE finished_product_specs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      supplier_id UUID NOT NULL REFERENCES organizations(id),
      product_ref TEXT NOT NULL,
      version TEXT NOT NULL,
      specification JSONB NOT NULL,
      UNIQUE(supplier_id,product_ref,version)
    );
    CREATE TABLE finished_batch_releases (
      batch_id UUID PRIMARY KEY REFERENCES harvest_batches(id),
      spec_id UUID NOT NULL REFERENCES finished_product_specs(id),
      packing JSONB,
      released_at TIMESTAMPTZ,
      released_by UUID REFERENCES users(id),
      CHECK ((released_at IS NULL AND released_by IS NULL AND packing IS NULL)
        OR (released_at IS NOT NULL AND released_by IS NOT NULL AND packing IS NOT NULL))
    );
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    DO $$ BEGIN
      IF EXISTS(SELECT 1 FROM finished_product_specs) THEN
        RAISE EXCEPTION 'Finished product records exist; use a forward correction to preserve history';
      END IF;
    END $$;
    DROP TABLE finished_batch_releases;
    DROP TABLE finished_product_specs;
  `);
}
