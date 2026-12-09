import { beforeEach, describe, expect, it, vi } from 'vitest';

const { query, config } = vi.hoisted(() => ({
  query: vi.fn(),
  config: {
    adminTaskEmailEnabled: true,
    adminTaskEmailRecipients: ['admin@example.com', 'copy@example.com'],
    demoMode: false,
    emailDriver: 'smtp',
    publicWebUrl: 'https://bettertrade.example',
  },
}));
vi.mock('../../db', () => ({ query }));
vi.mock('../../config/env', () => ({ config }));
import { processAdminTaskEmails } from './adminTaskEmail';

describe('admin task emails', () => {
  beforeEach(() => {
    query.mockReset();
    config.adminTaskEmailEnabled = true;
  });

  it('sends private links and records success per recipient', async () => {
    const send = vi.fn().mockResolvedValue({ status: 'sent' });
    query.mockResolvedValueOnce({ rows: [{ email: 'admin@example.com' }] }).mockResolvedValueOnce({
      rows: [
        { kind: 'registration', id: 'reg', record_id: 'reg', email: 'admin@example.com' },
        { kind: 'fee_payment', id: 'fee', record_id: 'contract', email: 'copy@example.com' },
      ],
    });
    await expect(processAdminTaskEmails({ send, healthcheck: vi.fn() })).resolves.toEqual({
      failed: 0,
    });
    expect(query.mock.calls[1][1]).toEqual([['admin@example.com', 'copy@example.com'], 8]);
    expect(send.mock.calls[0][0].text).toContain(
      'https://bettertrade.example/access-applications?search=reg',
    );
    expect(send.mock.calls[1][0].text).toContain(
      'https://bettertrade.example/platform-fees/contract',
    );
    expect(query.mock.calls[5][1]).toEqual(['fee_payment', 'fee', 'copy@example.com']);
  });

  it('records the retry delay and leaves failed delivery unsent', async () => {
    const send = vi.fn().mockRejectedValue(new Error('SMTP unavailable'));
    query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
      rows: [{ kind: 'registration', id: 'reg', record_id: 'reg', email: 'copy@example.com' }],
    });
    await expect(processAdminTaskEmails({ send, healthcheck: vi.fn() })).resolves.toEqual({
      failed: 1,
    });
    expect(query).toHaveBeenCalledTimes(3);
    expect(query.mock.calls[2][0]).toContain("interval '5 minutes'");
  });

  it('skips email when disabled', async () => {
    config.adminTaskEmailEnabled = false;
    const send = vi.fn();
    await expect(processAdminTaskEmails({ send, healthcheck: vi.fn() })).resolves.toEqual({});
    expect(query).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});
