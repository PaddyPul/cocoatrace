import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    CREATE TABLE origin_plots (
      seller_id UUID NOT NULL REFERENCES organizations(id),
      external_id TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      evidence JSONB NOT NULL,
      PRIMARY KEY (seller_id, external_id)
    );
    CREATE TABLE recall_origin_plots (
      recall_id UUID PRIMARY KEY REFERENCES recall_notices(id),
      seller_id UUID NOT NULL,
      plot_id TEXT NOT NULL,
      FOREIGN KEY (seller_id, plot_id) REFERENCES origin_plots(seller_id, external_id)
    );
    CREATE INDEX recall_origin_plots_by_plot ON recall_origin_plots(seller_id, plot_id);
    CREATE TABLE origin_lots (
      seller_id UUID NOT NULL REFERENCES organizations(id),
      external_id TEXT NOT NULL,
      lot_id UUID NOT NULL UNIQUE REFERENCES material_lots(id),
      activity JSONB NOT NULL,
      plot_id TEXT,
      receipt_reference TEXT,
      PRIMARY KEY (seller_id, external_id),
      FOREIGN KEY (seller_id, plot_id) REFERENCES origin_plots(seller_id, external_id)
    );
    CREATE UNIQUE INDEX origin_receipt_reference_unique ON origin_lots(seller_id, receipt_reference)
      WHERE receipt_reference IS NOT NULL;
    CREATE INDEX origin_lots_by_plot ON origin_lots(seller_id, plot_id);
    ALTER TABLE shipment_origin_evidence ADD COLUMN plot_versions JSONB;
    CREATE TABLE shipment_origin_allocations (
      shipment_id UUID NOT NULL REFERENCES shipments(id),
      lot_id UUID NOT NULL REFERENCES origin_lots(lot_id),
      grams BIGINT NOT NULL CHECK (grams > 0),
      dispatched_at TIMESTAMPTZ,
      PRIMARY KEY (shipment_id, lot_id)
    );
    CREATE INDEX shipment_origin_allocations_by_lot ON shipment_origin_allocations(lot_id);
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM origin_lots) OR EXISTS (SELECT 1 FROM origin_plots) THEN
        RAISE EXCEPTION 'Shared origin material exists; preserve trace history and use a forward correction';
      END IF;
    END $$;
    DROP TABLE shipment_origin_allocations;
    ALTER TABLE shipment_origin_evidence DROP COLUMN plot_versions;
    DROP TABLE origin_lots;
    DROP TABLE recall_origin_plots;
    DROP TABLE origin_plots;
  `);
}
