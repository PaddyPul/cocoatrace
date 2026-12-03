import { z } from 'zod';
import { describe, it, expect } from 'vitest';
import { loginSchema, createFarmSchema, createPlotSchema, createBatchSchema, createCertificateSchema, createRecallSchema, createInvitationSchema, acceptInvitationSchema, createSourcingRequestSchema, productProfileSchema, createOfferSchema } from './validation';

describe('offer inventory limits', () => {
  it('accepts fractional stock and price within database precision', () => {
    expect(createOfferSchema.safeParse({ quantityKg: 0.001, offeredPricePerKg: 0.0001 }).success).toBe(true);
  });
  it('rejects overflow, nonfinite and excess precision before database writes', () => {
    for (const quantityKg of [Infinity, NaN, 1000000000, 0.0001]) {
      expect(createOfferSchema.safeParse({ quantityKg, offeredPricePerKg: 5 }).success).toBe(false);
    }
    for (const offeredPricePerKg of [Infinity, NaN, 1000000, 0.00001]) {
      expect(createOfferSchema.safeParse({ quantityKg: 1, offeredPricePerKg }).success).toBe(false);
    }
  });
});

describe('loginSchema', () => {
  it('accepts valid credentials', () => {
    const result = loginSchema.parse({ email: 'test@example.com', password: 'secret' });
    expect(result.email).toBe('test@example.com');
    expect(result.password).toBe('secret');
  });

  it('lowercases email', () => {
    const result = loginSchema.parse({ email: 'TEST@Example.COM', password: 'secret' });
    expect(result.email).toBe('test@example.com');
  });

  it('rejects missing password', () => {
    expect(() => loginSchema.parse({ email: 'test@test.com' })).toThrow();
  });

  it('rejects invalid email', () => {
    expect(() => loginSchema.parse({ email: 'not-an-email', password: 'secret' })).toThrow();
  });
});

describe('createFarmSchema', () => {
  it('accepts valid farm data', () => {
    const result = createFarmSchema.parse({
      name: 'Test Farm',
      country: ' ke ',
      region: 'Nyeri County',
      district: 'Mathira East',
    });
    expect(result.name).toBe('Test Farm');
    expect(result.country).toBe('KE');
  });

  it('rejects missing required fields', () => {
    expect(createFarmSchema.safeParse({ name: 'Test' }).success).toBe(false);
    const farm = { name: 'Test Farm', region: 'Ashanti', district: 'Kumasi' };
    expect(createFarmSchema.safeParse(farm).success).toBe(false);
    expect(createFarmSchema.safeParse({ ...farm, country: '1A' }).success).toBe(false);
  });
});

describe('pilot invitation schemas', () => {
  it('normalizes an invited email address', () => {
    expect(createInvitationSchema.parse({ email: 'PILOT@Example.COM' }).email).toBe('pilot@example.com');
  });

  it('requires a strong activation password', () => {
    expect(() => acceptInvitationSchema.parse({ name: 'Pilot User', password: 'weakpassword' })).toThrow();
    expect(acceptInvitationSchema.parse({ name: 'Pilot User', password: 'LongEnough123' }).name).toBe('Pilot User');
  });
});

describe('createBatchSchema', () => {
  it('requires explicit batch and plot crops instead of silently inventing cocoa', () => {
    const batch = { farmId: '550e8400-e29b-41d4-a716-446655440000', harvestDate: '2026-10-23', quantityKg: 100 };
    expect(createBatchSchema.safeParse(batch).success).toBe(false);
    expect(createBatchSchema.safeParse({ ...batch, crop: ' ' }).success).toBe(false);
    const plot = { plotCode: 'YAM-1', areaHectares: 1 };
    for (const crops of [undefined, [], [' ']]) expect(createPlotSchema.safeParse({ ...plot, crops }).success).toBe(false);
    expect(createPlotSchema.parse({ ...plot, crops: [' yam '] }).crops).toEqual(['yam']);
  });
  it('accepts valid batch data', () => {
    const result = createBatchSchema.parse({
      crop: 'yam',
      farmId: '550e8400-e29b-41d4-a716-446655440000',
      harvestDate: '2024-10-01',
      quantityKg: 1000,
    });
    expect(result.quantityKg).toBe(1000);
    expect(result.crop).toBe('yam');
  });

  it('rejects negative quantity', () => {
    expect(() => createBatchSchema.parse({
      farmId: '550e8400-e29b-41d4-a716-446655440000',
      harvestDate: '2024-10-01',
      quantityKg: -1,
    })).toThrow();
  });
});

describe('createCertificateSchema', () => {
  it('rejects impossible and reversed certificate dates', () => {
    const input = {farmerOrganizationId:'550e8400-e29b-41d4-a716-446655440001',farmId:'550e8400-e29b-41d4-a716-446655440002',validFrom:'2026-01-01',validTo:'2027-01-01',issuingAuthority:'Issuer',accreditationReference:'REFERENCE'};
    expect(createCertificateSchema.safeParse({...input,validFrom:'2026-02-30'}).success).toBe(false);
    expect(createCertificateSchema.safeParse({...input,validTo:'2025-12-31'}).success).toBe(false);
    expect(createCertificateSchema.safeParse({...input,issuingAuthority:' '}).success).toBe(false);
  });
  it('accepts valid certificate data', () => {
    const result = createCertificateSchema.parse({
      farmerOrganizationId: '550e8400-e29b-41d4-a716-446655440001',
      farmId: '550e8400-e29b-41d4-a716-446655440002',
      validFrom: '2024-01-01',
      validTo: '2025-01-01',
      issuingAuthority: 'ECOCERT',
      accreditationReference: 'EU-2024-001',
    });
    expect(result.standard).toBe('EU_ORGANIC');
  });
});

describe('plot geolocation', () => {
  it('preserves zero coordinates and rejects partial or impossible coordinate pairs', () => {
    const input = {plotCode:'ZERO',areaHectares:1,crops:['yam'],gpsLat:0,gpsLng:0};
    expect(createPlotSchema.parse(input).gpsLat).toBe(0);
    expect(createPlotSchema.safeParse({...input,gpsLng:undefined}).success).toBe(false);
    expect(createPlotSchema.safeParse({...input,gpsLat:91}).success).toBe(false);
    expect(createPlotSchema.safeParse({...input,gpsLng:Infinity}).success).toBe(false);
  });
});

describe('createSourcingRequestSchema', () => {
  it('accepts an evidence-backed buyer requirement', () => {
    const result = createSourcingRequestSchema.parse({
      title: 'Organic cocoa for Rotterdam', commodity: 'cocoa', quantityKg: 20000,
      originCountries: ['GH'], deliveryLocation: 'Rotterdam, Netherlands', status: 'open',
      qualityRequirements: { moistureMax: 7.5 }, assuranceRequirements: { euOrganic: true },
    });
    expect(result.incoterm).toBe('CIF');
    expect(result.visibility).toBe('matched');
  });

  it('rejects non-positive sourcing quantities', () => {
    expect(() => createSourcingRequestSchema.parse({ title: 'Organic cocoa', commodity: 'cocoa', quantityKg: 0, deliveryLocation: 'Rotterdam' })).toThrow();
  });
});

describe('productProfileSchema', () => {
  const profile = {
    batchId: '550e8400-e29b-41d4-a716-446655440000',
    displayName: 'Integration cocoa',
    lotCode: 'LOT-INTEGRATION-A',
  };

  it('accepts a lowercase, hyphenated product slug', () => {
    expect(productProfileSchema.parse({ ...profile, slug: 'integration-a' }).slug).toBe('integration-a');
  });

  it('rejects malformed product slugs', () => {
    expect(() => productProfileSchema.parse({ ...profile, slug: 'integration--a' })).toThrow();
  });
});

describe('createRecallSchema', () => {
  const notice = {
    referenceCode: 'REC-2026-001',
    title: 'Test recall',
    reason: 'Test hazard',
    instructions: 'Hold the affected lot',
    severity: 'warning' as const,
  };

  it('accepts a quantity-aware suspect lot', () => {
    const result = createRecallSchema.parse({
      ...notice,
      lots: [{ lotId: '550e8400-e29b-41d4-a716-446655440000', quantityKg: 125.5 }],
    });
    expect(result.lots[0].quantityKg).toBe(125.5);
    expect(result.batchIds).toEqual([]);
  });

  it('rejects a recall with no batch or lot scope', () => {
    expect(() => createRecallSchema.parse(notice)).toThrow(/At least one affected batch or suspect lot/);
  });
});


describe('oversized constrained collection regression GHSA-mrhx-c7xc-m3w5', () => {
  it('rejects an oversized collection before evaluating its entries', () => {
    let validatedEntries = 0;
    const schema = z.array(z.string().superRefine(() => { validatedEntries++; })).max(30);
    const result = schema.safeParse(Array.from({ length: 10000 }, () => 'private-entry'));
    expect(result.success).toBe(false);
    expect(validatedEntries).toBe(0);
    if (!result.success) expect(result.error.issues).toHaveLength(1);
  });
  it('rejects oversized sourcing origins with one collection error rather than one error per entry', () => {
    const result = createSourcingRequestSchema.safeParse({
      title: 'Cocoyam sourcing', commodity: 'cocoyam', quantityKg: 10000,
      deliveryLocation: 'Berlin', originCountries: Array.from({ length: 10000 }, () => 'invalid-country'),
    });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues).toMatchObject([{ code: 'too_big', path: ['originCountries'] }]);
  });
});
