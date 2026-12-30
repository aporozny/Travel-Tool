import { getDuffelClient } from "../utils/duffelClient";
import type { MarkupRule } from "./flights";

// Extra bags and seats on a Duffel fare. The browser only says which ones and how many:
// prices always come from Duffel here, so a traveller cannot set their own.

export interface ChosenExtra {
	id: string;
	quantity: number;
}

export interface ExtraPrice {
	amount: number; // Duffel's price for one
	currency: string;
	maxQuantity: number;
}

export interface ExtraMarkup {
	rate: number;
	minFee: number;
}

// Duffel charges Drift a fee of 2.00 for each paid bag or seat, so never add less than that.
const MIN_FEE = 2;

export function extraMarkup(rule: MarkupRule): ExtraMarkup {
	return { rate: rule.markup_type === "percentage" ? parseFloat(rule.markup_value) : 0, minFee: MIN_FEE };
}

// What the traveller pays for one.
export function extraChargePrice(amount: number, m: ExtraMarkup): number {
	if (amount <= 0) return 0;
	return Math.round((amount + Math.max(amount * m.rate, m.minFee)) * 100) / 100;
}

// Bags come with the offer, seats come with the seat maps. Anything else Duffel lists
// (such as cancel-for-any-reason) is not sold yet, so it is left out.
export function extrasCatalogue(offer: any, seatMaps: any[]): Map<string, ExtraPrice> {
	const catalogue = new Map<string, ExtraPrice>();
	const add = (s: any, maxQuantity: number) =>
		catalogue.set(s.id, { amount: parseFloat(s.total_amount), currency: s.total_currency, maxQuantity });
	for (const s of offer.available_services ?? []) if (s.type === "baggage") add(s, s.maximum_quantity);
	for (const map of seatMaps) {
		for (const cabin of map.cabins ?? []) {
			for (const row of cabin.rows ?? []) {
				for (const section of row.sections ?? []) {
					for (const element of section.elements ?? []) {
						if (element.type === "seat") for (const s of element.available_services ?? []) add(s, 1);
					}
				}
			}
		}
	}
	return catalogue;
}

// The offer and seat maps as the browser may see them: Drift's price on everything sold,
// and nothing that is not sold, so Duffel's own prices never leave the server.
export function withDriftPrices(offer: any, seatMaps: any[], total: string, markup: ExtraMarkup): { offer: any; seatMaps: any[] } {
	const price = (s: any) => ({ ...s, total_amount: extraChargePrice(parseFloat(s.total_amount), markup).toFixed(2) });
	const element = (e: any) => (e.available_services ? { ...e, available_services: e.available_services.map(price) } : e);
	return {
		offer: {
			...offer,
			total_amount: total,
			base_amount: total,
			tax_amount: "0.00",
			available_services: (offer.available_services ?? []).filter((s: any) => s.type === "baggage").map(price),
		},
		seatMaps: seatMaps.map((map) => ({
			...map,
			cabins: map.cabins?.map((cabin: any) => ({
				...cabin,
				rows: cabin.rows?.map((row: any) => ({
					...row,
					sections: row.sections?.map((section: any) => ({ ...section, elements: section.elements?.map(element) })),
				})),
			})),
		})),
	};
}

// null if anything chosen is not on sale for this fare (or not in this quantity or currency).
export function priceExtras(
	chosen: ChosenExtra[],
	catalogue: Map<string, ExtraPrice>,
	currency: string,
	markup: ExtraMarkup
): { cost: number; charged: number } | null {
	let cost = 0;
	let charged = 0;
	const seen = new Set<string>();
	for (const c of chosen) {
		const item = catalogue.get(c.id);
		if (!item || seen.has(c.id) || item.currency !== currency || c.quantity < 1 || c.quantity > item.maxQuantity) return null;
		seen.add(c.id);
		cost += Math.round(item.amount * 100) * c.quantity;
		charged += Math.round(extraChargePrice(item.amount, markup) * 100) * c.quantity;
	}
	return { cost: cost / 100, charged: charged / 100 };
}

export async function loadExtras(offerId: string): Promise<{ offer: any; seatMaps: any[] }> {
	const duffel = getDuffelClient();
	const offer = (await duffel.offers.get(offerId, { return_available_services: true })).data;
	// Many airlines have no seat maps; that must not stop bags being sold.
	const seatMaps = await duffel.seatMaps.get({ offer_id: offerId }).then((r) => r.data, () => []);
	return { offer, seatMaps };
}
