import { config } from '../src/config/env';
import { getClient, pool } from '../src/db';
import { requireDisposableTestDatabase } from '../src/testing/databaseSafety';
import { createOriginScenario, password } from '../test/fixtures/origin-evidence/localScenario';

async function main() {
  const url = new URL(requireDisposableTestDatabase(config.databaseUrl));
  if (
    config.environment !== 'development' ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  )
    throw new Error(
      'The tracing rehearsal requires APP_ENV=development and a disposable local test database.',
    );
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const scenario = await createOriginScenario(client);
    await client.query('COMMIT');
    console.log(`Local rehearsal password: ${password}`);
    console.log(`Supplier: ${scenario.supplier.email}`);
    for (const shipment of scenario.shipments) {
      console.log(
        `Buyer: ${shipment.buyer.email} | ${shipment.kg} kg | /deal-room/${shipment.contract_id}?tab=transport`,
      );
    }
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

void main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
