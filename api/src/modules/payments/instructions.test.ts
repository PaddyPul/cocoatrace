import { describe, expect, it } from 'vitest';
import { paymentInstructionSchema } from './instructions';

const common = { beneficiary: 'Demo Supplier', country: 'gh', memo: 'TRADE-42', charges: 'shared' };
const bank = { bank: 'Demo Bank', account: '000123456' };

describe('goods payment instructions', () => {
  it.each([
    { ...common, method: 'mobile_money', provider: 'Demo Wallet', mobile: '+233200000001' },
    { ...common, ...bank, method: 'local_bank', routing: '001' },
    { ...common, ...bank, method: 'swift', swift: 'testghac123' },
  ])('accepts and normalizes $method instructions', (input) => {
    expect(paymentInstructionSchema.parse(input).country).toBe('GH');
  });

  it.each([
    { ...common, method: 'mobile_money', provider: 'Demo Wallet', mobile: '0200000001' },
    { ...common, ...bank, method: 'swift', swift: 'invalid' },
    { ...common, ...bank, method: 'local_bank', amount: '1.00' },
  ])('rejects invalid destinations and client-supplied amounts', (input) => {
    expect(paymentInstructionSchema.safeParse(input).success).toBe(false);
  });
});
