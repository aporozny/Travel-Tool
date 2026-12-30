import { toQuote } from '../src/services/flightCancellation';

const raw = { id: 'ore_1', refund_amount: '120.50', refund_currency: 'AUD', refund_to: 'balance', expires_at: '2027-01-01T00:00:00Z' };

describe('cancellation quote', () => {
  it('reads the refund', () => {
    expect(toQuote(raw)).toEqual({ id: 'ore_1', refundAmount: 120.5, refundCurrency: 'AUD', expiresAt: raw.expires_at, selfService: true });
  });

  it('leaves airline credits and vouchers to a person', () => {
    expect(toQuote({ ...raw, refund_to: 'airline_credits' }).selfService).toBe(false);
    expect(toQuote({ ...raw, refund_to: 'voucher' }).selfService).toBe(false);
  });
});
