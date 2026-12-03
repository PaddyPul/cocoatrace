import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { PoolClient } from 'pg';
import corrected from './karatina-corrected.json';

export const password = 'TraceRehearsal2026!';

export function shipmentEvidence(kg: number) {
  const evidence = structuredClone(corrected);
  evidence.allocations[0].grams = kg * 1000;
  return evidence;
}

export async function createOriginAccounts(client: PoolClient) {
  const run = randomUUID().slice(0, 8);
  const passwordHash = await bcrypt.hash(password, 10);
  const accounts = [];
  for (const [label, type, country] of [
    ['supplier', 'exporter', 'KE'],
    ['buyer-a', 'importer', 'BE'],
    ['buyer-b', 'importer', 'NL'],
    ['buyer-c', 'importer', 'DE'],
  ]) {
    const email = `trace-${run}-${label}@example.test`;
    const {
      rows: [account],
    } = await client.query<{ id: string; org: string }>(
      `WITH org AS (
        INSERT INTO organizations(name,type,jurisdiction,verification_status) VALUES($1,$2,$3,'verified') RETURNING id
      ) INSERT INTO users(organization_id,email,password_hash,name) SELECT id,$4,$5,$1 FROM org
      RETURNING id,organization_id AS org`,
      [`Karatina ${label} ${run}`, type, country, email, passwordHash],
    );
    const permissions = ['shipment.read', 'shipment.update', 'batch.read', 'contract.read'];
    if (label === 'supplier') {
      permissions.push(
        'recall.manage',
        'farm.read',
        'farm.create',
        'batch.create',
        'holding.read',
        'holding.create',
        'listing.read',
        'listing.create',
        'offer.respond',
        'payment.read',
        'payment.request',
      );
    } else permissions.push('listing.read', 'offer.create', 'payment.read', 'payment.confirm');
    await client.query(
      `WITH role AS (INSERT INTO roles(name,permissions) VALUES($1,$2) RETURNING id)
      INSERT INTO user_roles(user_id,role_id) SELECT $3,id FROM role`,
      [`trace-${run}-${label}`, permissions, account.id],
    );
    await client.query(
      `INSERT INTO user_onboarding(user_id,status,current_step,primary_goal,pilot_mode,completed_at)
       VALUES($1,'completed',4,'demo_workspace',TRUE,NOW())`,
      [account.id],
    );
    accounts.push({ ...account, email });
  }
  const [supplier, ...buyers] = accounts;
  return { supplier, buyers, run };
}

export async function createOriginScenario(client: PoolClient) {
  const { supplier, buyers, run } = await createOriginAccounts(client);
  const {
    rows: [batch],
  } = await client.query<{ id: string }>(
    `WITH farm AS (
      INSERT INTO farms(farmer_organization_id,name,country,region,district)
      VALUES($1,$2,'KE','Nyeri','Karatina') RETURNING id
    ) INSERT INTO harvest_batches(farm_id,crop,harvest_date,quantity_kg,current_holder_id)
      SELECT id,'coffee',CURRENT_DATE,270,$1 FROM farm RETURNING id`,
    [supplier.org, `Synthetic Karatina ${run}`],
  );
  await client.query(
    `INSERT INTO material_lots(lot_code,lot_type,batch_id,product_name,quantity_kg,owner_organization_id)
     VALUES($1,'source',$2,'Synthetic Karatina commercial lot',270,$3)`,
    [`KARATINA-COMMERCIAL-${run}`, batch.id, supplier.org],
  );
  const shipments = [];
  for (const [index, buyer] of buyers.entries()) {
    const kg = index === 2 ? 40 : 120;
    const {
      rows: [shipment],
    } = await client.query<{ id: string; contract_id: string }>(
      `WITH holding AS (
        INSERT INTO batch_holdings(batch_id,holder_organization_id,quantity_kg,status)
        VALUES($1,$2,$3,'committed') RETURNING id
      ), listing AS (
        INSERT INTO listings(seller_organization_id,holding_id,available_quantity_kg,price_per_kg,currency,incoterm,origin_location,destination_location,active)
        SELECT $2,id,0,5,'EUR','FOB','Mombasa','Antwerp',false FROM holding RETURNING id,holding_id
      ), offer AS (
        INSERT INTO trade_offers(listing_id,buyer_organization_id,quantity_kg,offered_price_per_kg,currency,valid_until,status)
        SELECT id,$4,$3,5,'EUR',NOW()+INTERVAL '1 day','accepted' FROM listing RETURNING id,listing_id
      ), deal AS (
        INSERT INTO sales_contracts(listing_id,offer_id,seller_organization_id,buyer_organization_id,holding_id,quantity_kg,price_per_kg,currency,incoterm,payment_plan,payment_terms_status)
        SELECT l.id,o.id,$2,$4,l.holding_id,$3,5,'EUR','FOB','pay_after_delivery','agreed'
        FROM listing l JOIN offer o ON o.listing_id=l.id RETURNING id
      ), payment AS (
        INSERT INTO payment_requests(contract_id,requested_by_organization_id,amount_total,currency,dispatch_required_amount)
        SELECT id,$2,$5,'EUR',0 FROM deal
      ) INSERT INTO shipments(contract_id,transport_coordinator_organization_id,origin_port,destination_port,booking_reference)
      SELECT id,$4,'Mombasa','Antwerp',$6 FROM deal RETURNING id,contract_id`,
      [batch.id, supplier.org, kg, buyer.org, kg * 5, `KARATINA-${run}-${index + 1}`],
    );
    shipments.push({ ...shipment, kg, buyer });
  }
  return { supplier, shipments };
}
