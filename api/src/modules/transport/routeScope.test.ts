import { expect, it } from 'vitest';
import { isDomesticRoute } from './routeScope';
import { transportPermissions, progressPrerequisite } from './responsibilities';

it('recognizes the Ghana route and skips border steps without changing DAP responsibilities', () => {
  const route = {
    origin_country: 'GH',
    destination_country: 'GH',
    incoterm: 'DAP',
    buyer_organization_id: 'buyer',
    seller_organization_id: 'seller',
    transport_coordinator_organization_id: 'seller',
    current_milestone: 'arrived',
  };
  expect(transportPermissions(route, 'buyer')).toMatchObject({
    domestic: true,
    milestones: expect.arrayContaining(['delivered']),
  });
  const guidance = transportPermissions(route, 'seller').guidedMilestones;
  expect(guidance).not.toContain('customs_cleared');
  expect(guidance).not.toContain('export_cleared');
  expect(transportPermissions(route, 'seller').milestones).not.toContain('delivered');
  expect(progressPrerequisite({ ...route, incoterm: 'DDP' }, 'delivered')).toBeNull();
  expect(
    progressPrerequisite({ ...route, incoterm: 'DDP', destination_country: 'TG' }, 'delivered'),
  ).toMatch(/import clearance/);
});

it.each([
  ['GH', 'GH', true],
  ['ZA', 'ZA', true],
  ['GH', 'TG', false],
  ['GH', null, false],
  [null, null, false],
])('classifies %s to %s as domestic: %s', (origin_country, destination_country, domestic) => {
  expect(isDomesticRoute({ origin_country, destination_country })).toBe(domestic);
});
