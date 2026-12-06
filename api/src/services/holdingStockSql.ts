// Use the same uncommitted-weight calculation in Production, Batches and Trace.
export const freeHoldingKgSql = `h.quantity_kg
  - COALESCE((SELECT SUM(l.available_quantity_kg) FROM listings l
     WHERE l.holding_id=h.id AND l.active AND (l.expires_at IS NULL OR l.expires_at>clock_timestamp())),0)
  - COALESCE((SELECT SUM(t.quantity_kg) FROM custody_transfers t
     WHERE t.holding_id=h.id AND t.status='requested'),0)`;
