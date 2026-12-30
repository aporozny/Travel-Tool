import { includedBags, fareRule } from '../src/services/flights';

const segment = (...baggages: { type: string; quantity: number }[]) => ({ passengers: [{ baggages }] });

describe('included bags', () => {
  it('takes the smallest allowance across the segments of a slice', () => {
    const slice = { segments: [segment({ type: 'carry_on', quantity: 1 }, { type: 'checked', quantity: 2 }), segment({ type: 'carry_on', quantity: 1 })] };
    expect(includedBags(slice)).toEqual({ carryOn: 1, checked: 0 });
  });

  it('says nothing when the airline sent nothing', () => {
    expect(includedBags({ segments: [] })).toBeNull();
    expect(includedBags({ segments: [{ passengers: [{}] }] })).toBeNull();
  });
});

describe('refund and change rules', () => {
  it('keeps unknown apart from not allowed', () => {
    expect(fareRule(null)).toBeNull();
    expect(fareRule({ allowed: false, penalty_amount: null, penalty_currency: null })?.allowed).toBe(false);
  });

  it('reads the fee', () => {
    expect(fareRule({ allowed: true, penalty_amount: '75.00', penalty_currency: 'USD' })).toEqual({ allowed: true, penaltyAmount: 75, penaltyCurrency: 'USD' });
  });
});
