import type { Knex } from 'knex';

const changes = [
  ['recall_notices', 'UPDATE OF status'],
  ['recall_affected_batches', 'INSERT OR UPDATE OR DELETE'],
  ['recall_affected_lots', 'INSERT OR UPDATE OR DELETE'],
  ['recall_safety_holds', 'INSERT OR UPDATE OR DELETE'],
  ['recall_recovery_records', 'INSERT OR UPDATE OR DELETE'],
];

export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    CREATE FUNCTION notify_recall_trade_changes() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE recall_key uuid; recipient uuid; row_data jsonb; affected_ids uuid[];
    BEGIN
      IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN RETURN NULL; END IF;
      IF TG_TABLE_NAME = 'recall_notices' THEN
        IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NULL; END IF;
        recall_key := NEW.id;
      ELSE
        FOR row_data IN
          SELECT to_jsonb(OLD) WHERE TG_OP <> 'INSERT'
          UNION SELECT to_jsonb(NEW) WHERE TG_OP <> 'DELETE'
        LOOP
          CASE TG_TABLE_NAME
            WHEN 'recall_affected_batches' THEN
              affected_ids := array_append(affected_ids, (row_data->>'batch_id')::uuid);
            WHEN 'recall_affected_lots' THEN
              affected_ids := affected_ids || ARRAY(
                SELECT batch_id FROM material_lots WHERE id=(row_data->>'lot_id')::uuid);
            WHEN 'recall_safety_holds' THEN
              IF row_data->>'entity_type' = 'holding' THEN
                affected_ids := affected_ids || ARRAY(
                  SELECT batch_id FROM batch_holdings WHERE id=(row_data->>'entity_id')::uuid);
              END IF;
            WHEN 'recall_recovery_records' THEN
              affected_ids := affected_ids || ARRAY(
                SELECT batch_id FROM batch_holdings WHERE id=(row_data->>'holding_id')::uuid);
          END CASE;
        END LOOP;
      END IF;

      -- Trade holds can change without either counterparty having a recall
      -- acknowledgement to answer.
      FOR recipient IN
        WITH affected(batch_id) AS (
          SELECT a.batch_id FROM recall_affected_batches a WHERE a.recall_id=recall_key
          UNION SELECT l.batch_id FROM recall_affected_lots a
            JOIN material_lots l ON l.id=a.lot_id WHERE a.recall_id=recall_key
          UNION SELECT h.batch_id FROM recall_safety_holds a JOIN batch_holdings h
            ON h.id=a.entity_id AND a.entity_type='holding' WHERE a.recall_id=recall_key
          UNION SELECT h.batch_id FROM recall_recovery_records a JOIN batch_holdings h
            ON h.id=a.holding_id WHERE a.recall_id=recall_key
          UNION SELECT unnest(affected_ids)
        )
        SELECT DISTINCT party.organization_id FROM affected
        JOIN batch_holdings h ON h.batch_id=affected.batch_id
        JOIN sales_contracts c ON c.holding_id=h.id
        CROSS JOIN LATERAL (VALUES (c.buyer_organization_id),(c.seller_organization_id)) party(organization_id)
      LOOP
        PERFORM pg_notify('workspace_activity', recipient::text);
      END LOOP;
      RETURN NULL;
    END;
    $$;
    ${changes.map(([table, events]) => `CREATE TRIGGER live_recall_trade_change AFTER ${events} ON ${table} FOR EACH ROW EXECUTE FUNCTION notify_recall_trade_changes();`).join('\n')}
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    ${changes.map(([table]) => `DROP TRIGGER live_recall_trade_change ON ${table};`).join('\n')}
    DROP FUNCTION notify_recall_trade_changes();
  `);
}
