import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    ALTER TABLE listings ADD COLUMN origin_country TEXT, ADD COLUMN destination_country TEXT;
    ALTER TABLE shipments ADD COLUMN origin_country TEXT, ADD COLUMN destination_country TEXT;
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    ALTER TABLE shipments DROP COLUMN origin_country, DROP COLUMN destination_country;
    ALTER TABLE listings DROP COLUMN origin_country, DROP COLUMN destination_country;
  `);
}
