import { extraMarkup, extraChargePrice, extrasCatalogue, priceExtras, withDriftPrices } from '../src/services/flightExtras';

const markup = extraMarkup({ id: 'r', markup_type: 'percentage', markup_value: '0.08', min_fee: '5', max_fee: '150' });
const offer = {
  available_services: [
    { id: 'bag', type: 'baggage', total_amount: '50.00', total_currency: 'AUD', maximum_quantity: 2 },
    { id: 'cfar', type: 'cancel_for_any_reason', total_amount: '9.00', total_currency: 'AUD', maximum_quantity: 1 },
  ],
};
const seatMaps = [{ cabins: [{ rows: [{ sections: [{ elements: [
  { type: 'seat', available_services: [{ id: 'seat', total_amount: '10.00', total_currency: 'AUD' }] },
  { type: 'lavatory' },
] }] }] }] }];
const catalogue = extrasCatalogue(offer, seatMaps);

describe('extra bags and seats', () => {
  it('adds the percentage, but never less than the Duffel fee, and nothing to a free seat', () => {
    expect(extraChargePrice(50, markup)).toBe(54);
    expect(extraChargePrice(10, markup)).toBe(12);
    expect(extraChargePrice(0, markup)).toBe(0);
  });

  it('totals cost and charge', () => {
    expect(priceExtras([{ id: 'bag', quantity: 2 }, { id: 'seat', quantity: 1 }], catalogue, 'AUD', markup)).toEqual({ cost: 110, charged: 120 });
  });

  it("sends the browser only Drift's prices, and only what is sold", () => {
    const seen = withDriftPrices(offer, seatMaps, '500.00', markup);
    expect(seen.offer.available_services.map((s: any) => [s.id, s.total_amount])).toEqual([['bag', '54.00']]);
    expect(seen.seatMaps[0].cabins[0].rows[0].sections[0].elements[0].available_services[0].total_amount).toBe('12.00');
    expect(offer.available_services[0].total_amount).toBe('50.00');
  });

  it('refuses anything not on sale for the fare', () => {
    const no = (chosen: { id: string; quantity: number }[], currency = 'AUD') => expect(priceExtras(chosen, catalogue, currency, markup)).toBeNull();
    no([{ id: 'nope', quantity: 1 }]);
    no([{ id: 'cfar', quantity: 1 }]);
    no([{ id: 'bag', quantity: 3 }]);
    no([{ id: 'seat', quantity: 2 }]);
    no([{ id: 'bag', quantity: 1 }, { id: 'bag', quantity: 1 }]);
    no([{ id: 'bag', quantity: 1 }], 'USD');
  });
});
