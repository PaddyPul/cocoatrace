import type { Knex } from 'knex';

// Preserve the prior migration checksum for databases that already applied it.
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    CREATE OR REPLACE FUNCTION notify_workspace_activity() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      row_data jsonb;
      contract_id uuid;
      fee_id uuid;
      payment_id uuid;
      shipment_id uuid;
      target_recall_id uuid;
      recipients uuid[];
      recipient uuid;
    BEGIN
      IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN RETURN NULL; END IF;
      row_data := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
      CASE TG_TABLE_NAME
        WHEN 'trade_offers' THEN
          SELECT ARRAY[l.seller_organization_id, (row_data->>'buyer_organization_id')::uuid]
          INTO recipients FROM listings l WHERE l.id=(row_data->>'listing_id')::uuid;
        WHEN 'listings' THEN
          SELECT array_agg(DISTINCT o.buyer_organization_id) ||
            ARRAY[(row_data->>'seller_organization_id')::uuid]
          INTO recipients FROM trade_offers o WHERE o.listing_id=(row_data->>'id')::uuid;
        WHEN 'sales_contracts' THEN
          recipients := ARRAY[(row_data->>'seller_organization_id')::uuid,
                               (row_data->>'buyer_organization_id')::uuid];
        WHEN 'notification_reads' THEN
          PERFORM pg_notify('workspace_activity', (row_data->>'organization_id') || ':' || (row_data->>'user_id'));
        WHEN 'organic_certificates' THEN
          recipients := ARRAY[(row_data->>'farmer_organization_id')::uuid,
                               (row_data->>'certifier_organization_id')::uuid];
        WHEN 'evidence_items' THEN
          recipients := ARRAY[(row_data->>'uploader_organization_id')::uuid];
        WHEN 'recall_participants' THEN
          target_recall_id := (row_data->>'recall_id')::uuid;
          SELECT ARRAY[(row_data->>'organization_id')::uuid, n.initiated_by_organization_id]
          INTO recipients FROM recall_notices n WHERE n.id=target_recall_id;
        WHEN 'recall_notices' THEN
          target_recall_id := (row_data->>'id')::uuid;
          SELECT array_agg(p.organization_id) || ARRAY[(row_data->>'initiated_by_organization_id')::uuid] INTO recipients
          FROM recall_participants p WHERE p.recall_id=target_recall_id;
        WHEN 'platform_fee_submissions', 'fee_collection_terms' THEN
          fee_id := (row_data->>'fee_id')::uuid;
          SELECT f.contract_id INTO contract_id FROM platform_fee_invoices f WHERE f.id=fee_id;
        WHEN 'payment_installments', 'payment_issues' THEN
          payment_id := (row_data->>'payment_request_id')::uuid;
          SELECT p.contract_id INTO contract_id FROM payment_requests p WHERE p.id=payment_id;
        WHEN 'dispatch_acknowledgements' THEN
          shipment_id := (row_data->>'shipment_id')::uuid;
          SELECT s.contract_id INTO contract_id FROM shipments s WHERE s.id=shipment_id;
        ELSE
          contract_id := (row_data->>'contract_id')::uuid;
      END CASE;
      IF contract_id IS NOT NULL THEN
        SELECT ARRAY[c.buyer_organization_id,c.seller_organization_id] INTO recipients
        FROM sales_contracts c WHERE c.id=contract_id;
      END IF;
      FOREACH recipient IN ARRAY coalesce(recipients, ARRAY[]::uuid[]) LOOP
        IF recipient IS NOT NULL THEN PERFORM pg_notify('workspace_activity', recipient::text); END IF;
      END LOOP;
      RETURN NULL;
    END;
    $$;
  `);
}

export async function down(): Promise<void> {
  throw new Error('Use a forward correction for the notification trigger');
}
