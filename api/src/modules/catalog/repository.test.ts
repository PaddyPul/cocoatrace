import { describe, expect, it, vi } from 'vitest';
vi.mock('../trust/assessment', () => ({
  loadBatchTrust: vi.fn(async () => new Map()),
  legacyOrganicStatus: vi.fn(),
}));
import {
  holdingPage,
  listingPage,
  holdingSummary,
  listingSummary,
  legacyHoldingList,
  legacyListingList,
} from './repository';
import { parsePage } from './paging';
describe('catalog SQL boundaries', () => {
  it('filters stock status, recall and tenant before keyset limit', async () => {
    const execute = vi.fn().mockResolvedValue({ rows: [] });
    await holdingPage(
      execute,
      'tenant',
      parsePage({ search: '%_', limit: '7' }, ['tenant'], []),
      true,
    );
    const [sql, parameters] = execute.mock.calls[0];
    expect(sql).toContain('h.holder_organization_id=$1');
    expect(sql).toContain("h.status='available'");
    expect(sql).toContain('ORDER BY h.id LIMIT $6');
    expect(sql).toContain('SELECT DISTINCT batch_id FROM candidates');
    expect(sql).toContain('WHERE NOT $3::boolean OR NOT assessment.held');
    expect(sql.match(/SELECT 1 FROM recall_notices/g)).toHaveLength(1);
    expect(parameters).toEqual(['tenant', null, true, '%_', '%\\%\\_%', 8]);
  });
  it('filters commodity, evidence, own supplier, origin and exact ID before ordered limit', async () => {
    const execute = vi.fn().mockResolvedValue({ rows: [] });
    await listingPage(
      execute,
      'tenant',
      parsePage({ sort: 'quantity' }, ['tenant'], [], ['id', 'quantity']),
      {
        mine: true,
        commodity: 'raw shea nuts',
        origin: '%_',
        minimum: '35',
        organic: true,
        id: 'id',
        currency: '',
      },
    );
    const [sql, parameters] = execute.mock.calls[0];
    expect(sql).toContain('l.seller_organization_id=$1');
    expect(sql).toContain("c.status='active'");
    expect(sql).toContain('c.farmer_organization_id=cf.farmer_organization_id');
    expect(sql).toContain('ORDER BY l.available_quantity_kg DESC,l.id DESC LIMIT $12::int');
    expect(sql).toContain('candidates AS MATERIALIZED');
    expect(sql).toContain('assessed AS MATERIALIZED');
    expect(sql).toContain('SELECT DISTINCT batch_id FROM candidates');
    expect(sql).toContain(
      'WHERE NOT assessment.held AND (NOT $11::boolean OR assessment.reviewed)',
    );
    expect(sql.match(/SELECT 1 FROM recall_notices/g)).toHaveLength(1);
    expect(parameters.slice(6)).toEqual(['shea', '%_', '%\\%\\_%', '35', true, 51, 'id', '']);
  });
  it('types every cursor parameter for default ID order even without a numeric sort key', async () => {
    const execute = vi.fn().mockResolvedValue({ rows: [] });
    await listingPage(execute, 'tenant', parsePage({}, ['tenant'], []), {
      mine: false,
      commodity: '',
      origin: '',
      minimum: '0',
      organic: false,
      id: '',
      currency: '',
    });
    const [sql, parameters] = execute.mock.calls[0];
    expect(sql).toContain('(l.id>$3::uuid AND $2::numeric IS NULL)');
    expect(parameters[1]).toBeNull();
    for (let index = 1; index <= parameters.length; index++) {
      expect(sql).toMatch(new RegExp('\\$' + index + '(?![0-9])'));
    }
  });
  it('scopes the brief to its buyer and orders matches before the cursor limit', async () => {
    const filters = {
      mine: false,
      commodity: '',
      origin: '',
      minimum: '0',
      organic: false,
      id: '',
      currency: '',
    };
    const input = parsePage({ sort: 'match', limit: '1' }, ['tenant', 'brief'], [], ['match']);
    const execute = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [
          {
            commodity: 'coffee',
            quantity_kg: '240',
            origin_countries: ['KE'],
            assurance_requirements: { euOrganic: true },
            quality_requirements: { grade: 'AA', moistureMax: 12 },
            incoterm: 'DAP',
            delivery_location: 'Karatina',
          },
        ],
      })
      .mockResolvedValue({ rows: [] });
    await listingPage(execute, 'tenant', input, filters, 'brief');
    expect(execute.mock.calls[0][0]).toContain('buyer_organization_id=$2');
    expect(execute.mock.calls[0][1]).toEqual(['brief', 'tenant']);
    expect(execute.mock.calls[1][0]).toContain("c.standard='EU_ORGANIC'");
    expect(execute.mock.calls[1][0]).toContain('ORDER BY match_score DESC,id DESC LIMIT');
    expect(execute.mock.calls[1][0]).toContain('FROM recall_notices');
    expect(execute.mock.calls[1][1].slice(0, 8)).toEqual([
      '240',
      true,
      ['KE'],
      'DAP',
      'Karatina',
      'AA',
      12,
      'coffee',
    ]);
    const missing = vi.fn().mockResolvedValue({ rows: [] });
    await expect(listingPage(missing, 'other', input, filters, 'brief')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(missing).toHaveBeenCalledTimes(1);
  });
  it('assesses recall once per tenant batch before aggregating totals', async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ count: 0, available_count: 0, available_kg: '0' }] })
      .mockResolvedValueOnce({ rows: [] });
    expect(await holdingSummary(execute, 'tenant')).toEqual({
      count: 0,
      available_count: 0,
      available_kg: '0',
      commodities: [],
    });
    const [sql, parameters] = execute.mock.calls[0];
    expect(sql).toContain('stock AS MATERIALIZED');
    expect(sql).toContain('assessed AS MATERIALIZED');
    expect(sql).toContain('WHERE h.holder_organization_id=$1 GROUP BY h.batch_id');
    expect(sql).toContain('FILTER (WHERE NOT held)');
    expect(sql.match(/SELECT 1 FROM recall_notices/g)).toHaveLength(1);
    expect(parameters).toEqual(['tenant']);
  });
  it('does not invent a partial commodity summary', async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ count: 5000 }] })
      .mockResolvedValueOnce({
        rows: Array.from({ length: 101 }, (_, n) => ({ commodity: String(n) })),
      });
    await expect(holdingSummary(execute, 'tenant')).rejects.toMatchObject({
      code: 'CATALOG_READ_LIMIT',
    });
  });
  it('assesses marketplace recall once per batch before summing full listing totals', async () => {
    const totals = { count: 1007, own_count: 1005, quantity_kg: '1007.000' };
    const execute = vi.fn().mockResolvedValue({ rows: [totals] });
    expect(await listingSummary(execute, 'tenant')).toEqual(totals);
    expect(execute).toHaveBeenCalledTimes(1);
    const [sql, parameters] = execute.mock.calls[0];
    expect(sql).toContain('GROUP BY h.batch_id');
    expect(sql).toContain('stock AS MATERIALIZED');
    expect(sql).toContain('assessed AS MATERIALIZED');
    expect(sql).toContain('FROM assessed WHERE NOT held');
    expect(sql.match(/SELECT 1 FROM recall_notices/g)).toHaveLength(1);
    expect(sql).not.toContain('LIMIT');
    expect(parameters).toEqual(['tenant']);
  });
});

describe('legacy inventory overflow preflight', () => {
  it('rejects overflow before recall projection or trust hydration', async () => {
    const execute = vi.fn().mockResolvedValue({ rows: Array(1001).fill({ id: 'id' }) });
    await expect(legacyHoldingList(execute, 'tenant')).rejects.toMatchObject({
      statusCode: 422,
      code: 'CATALOG_READ_LIMIT',
    });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0][0]).not.toContain('recall_notices');
    expect(execute.mock.calls[0][1]).toEqual(['tenant']);
  });
  it('hydrates only preflight IDs in the same tenant scope and retains recall information', async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ id: 'id' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'id', activeRecall: true }] });
    expect(await legacyHoldingList(execute, 'tenant')).toEqual([{ id: 'id', activeRecall: true }]);
    expect(execute.mock.calls[1][0]).toContain('recall_notices');
    expect(execute.mock.calls[1][1]).toEqual(['tenant', ['id']]);
  });
});

describe('legacy marketplace rejection before payload enrichment', () => {
  it('rejects the 1001st visible ID before loading documents or trust', async () => {
    const execute = vi.fn().mockResolvedValue({
      rows: Array.from({ length: 1001 }, (_, index) => ({ id: String(index) })),
    });
    await expect(legacyListingList(execute)).rejects.toMatchObject({
      statusCode: 422,
      code: 'CATALOG_READ_LIMIT',
    });
    expect(execute).toHaveBeenCalledTimes(1);
    const sql = execute.mock.calls[0][0];
    expect(sql).toContain('SELECT DISTINCT batch_id FROM candidates');
    expect(sql.match(/SELECT 1 FROM recall_notices/g)).toHaveLength(1);
    expect(sql).toContain('WHERE NOT assessment.held');
    expect(sql).toContain('LIMIT 1001');
    expect(sql).not.toContain('l.*');
  });
  it('does not hydrate a workspace with no eligible visible IDs', async () => {
    const execute = vi.fn().mockResolvedValue({ rows: [] });
    expect(await legacyListingList(execute)).toEqual([]);
    expect(execute).toHaveBeenCalledTimes(1);
  });
});
