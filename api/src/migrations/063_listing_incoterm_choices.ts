import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    ALTER TABLE listings ADD COLUMN additional_incoterms TEXT[] NOT NULL DEFAULT '{}';
    ALTER TABLE trade_offers ADD COLUMN selected_incoterm TEXT;
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    ALTER TABLE trade_offers DROP COLUMN selected_incoterm;
    ALTER TABLE listings DROP COLUMN additional_incoterms;
  `);
}
