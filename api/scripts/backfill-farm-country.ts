import { parseArgs } from 'node:util';
import { z } from 'zod';
import { pool } from '../src/db';
import { recordAudit } from '../src/services/auditWriter';
import { inDatabaseTransaction } from '../src/services/databaseTransaction';
import { createFarmSchema } from '../src/validation';

const { values } = parseArgs({
  options: {
    'farm-id': { type: 'string' },
    'organization-id': { type: 'string' },
    'actor-id': { type: 'string' },
    from: { type: 'string' },
    to: { type: 'string' },
    apply: { type: 'boolean', default: false },
  },
});

async function run() {
  const uuid = z.string().uuid();
  const farmId = uuid.parse(values['farm-id']);
  const organizationId = uuid.parse(values['organization-id']);
  const actorId = values.apply ? uuid.parse(values['actor-id']) : null;
  const from = createFarmSchema.shape.country.parse(values.from);
  const to = createFarmSchema.shape.country.parse(values.to);
  if (from === to) throw new Error('The old and corrected country codes must differ.');

  return inDatabaseTransaction(async (client) => {
    const result = await client.query<{
      name: string;
      region: string;
      district: string;
      community: string | null;
      country: string;
      verification_status: string;
    }>(
      `SELECT name, region, district, community, country, verification_status
       FROM farms WHERE id=$1 AND farmer_organization_id=$2
       ${values.apply ? 'FOR UPDATE' : ''}`,
      [farmId, organizationId],
    );
    const farm = result.rows[0];
    if (!farm) throw new Error('Farm not found in the selected organisation.');
    const summary = { farmId, organizationId, farm, from, to };
    if (farm.country === to) return { ...summary, status: 'already_corrected' };
    if (farm.country !== from)
      throw new Error('Farm country does not match the expected old value.');
    if (farm.verification_status !== 'self_declared') {
      throw new Error('This correction is limited to supplier-declared farms.');
    }

    const dependencies = await client.query<{ has_records: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM harvest_batches WHERE farm_id=$1)
           OR EXISTS (SELECT 1 FROM organic_certificates WHERE farm_id=$1) AS has_records`,
      [farmId],
    );
    if (dependencies.rows[0].has_records) {
      throw new Error(
        'Review the linked harvest batches or certificates before correcting this farm.',
      );
    }

    if (!values.apply || !actorId) return { ...summary, status: 'preview' };
    const actor = await client.query(
      'SELECT 1 FROM users WHERE id=$1 AND organization_id=$2 AND active',
      [actorId, organizationId],
    );
    if (!actor.rowCount) throw new Error('Select an active audit actor in the farm organisation.');
    await client.query('UPDATE farms SET country=$1 WHERE id=$2 AND farmer_organization_id=$3', [
      to,
      farmId,
      organizationId,
    ]);
    await recordAudit(
      client,
      { id: actorId, organizationId },
      'farm.country.correct',
      'farm',
      farmId,
      {
        previousCountry: from,
        correctedCountry: to,
        reason: 'Confirmed correction of farm country recorded by the legacy default',
      },
    );
    return { ...summary, status: 'corrected' };
  });
}

run()
  .then((result) => console.log(JSON.stringify(result, null, 2)))
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(() => pool.end());
