import { pool } from "../utils/db";
import { getDuffelClient, isDuffelTestMode } from "../utils/duffelClient";
import { sendReviewerAlert } from "./notifications";
import { notifyOrderChanged } from "./tripNotifications";
import { PaymentError } from "./flightPayments";

// Cancelling a Duffel booking: ask Duffel what comes back (the quote), then confirm it.
// The money returns to Drift's Duffel balance, so a person sends it on to the traveller.
// Drift's booking fee is not part of the airline's refund.

export interface CancellationQuote {
	id: string;
	refundAmount: number;
	refundCurrency: string;
	expiresAt: string | null;
	selfService: boolean;
}

// An airline credit is not money we can send back, so a person has to handle those.
export function toQuote(q: any): CancellationQuote {
	return {
		id: q.id,
		refundAmount: parseFloat(q.refund_amount ?? "0"),
		refundCurrency: q.refund_currency,
		expiresAt: q.expires_at ?? null,
		selfService: q.refund_to !== "airline_credits" && q.refund_to !== "voucher",
	};
}

async function ownOrder(userId: string, orderId: string) {
	const { rows } = await pool.query(
		"SELECT id, duffel_order_id, booking_reference, status FROM flight_orders WHERE id = $1 AND user_id = $2",
		[orderId, userId]
	);
	if (!rows.length) throw new PaymentError(404, "Booking not found");
	if (rows[0].status === "cancelled" || rows[0].status === "refunded") throw new PaymentError(409, "This booking is already cancelled.");
	return rows[0];
}

export async function quoteCancellation(userId: string, orderId: string): Promise<CancellationQuote> {
	const order = await ownOrder(userId, orderId);
	const duffel = getDuffelClient();
	const live = (await duffel.orders.get(order.duffel_order_id)).data as any;
	if (!(live.available_actions ?? []).includes("cancel")) {
		throw new PaymentError(409, "The airline does not allow this booking to be cancelled online. Contact support.");
	}
	return toQuote((await duffel.orderCancellations.create({ order_id: order.duffel_order_id })).data);
}

export async function confirmCancellation(userId: string, orderId: string, quoteId: string): Promise<CancellationQuote> {
	const order = await ownOrder(userId, orderId);
	const duffel = getDuffelClient();
	let found = (await duffel.orderCancellations.get(quoteId)).data as any;
	// A quote id from the browser must belong to this traveller's own booking.
	if (found.order_id !== order.duffel_order_id) throw new PaymentError(404, "Booking not found");
	if (!toQuote(found).selfService) throw new PaymentError(409, "This fare refunds as airline credit. Contact support to cancel it.");
	// Already confirmed means an earlier try reached Duffel and only our record is behind.
	if (!found.confirmed_at) found = (await duffel.orderCancellations.confirm(quoteId)).data;

	const updated = await pool.query("UPDATE flight_orders SET status = 'cancelled', updated_at = NOW() WHERE id = $1 AND status <> 'cancelled' RETURNING id", [order.id]);
	const quote = toQuote(found);
	if (updated.rows.length) {
		const email = (await pool.query("SELECT email FROM users WHERE id = $1", [userId])).rows[0]?.email ?? "unknown";
		await sendReviewerAlert({
			subject: `${isDuffelTestMode() ? "[TEST] " : ""}Drift flights: a traveller cancelled a booking`,
			body: [
				`Traveller: ${email}`,
				`Booking: ${order.booking_reference} (${order.duffel_order_id})`,
				`To refund the traveller: ${quote.refundCurrency} ${quote.refundAmount.toFixed(2)}`,
			].join("\n"),
			urgent: quote.refundAmount > 0,
		}).catch((err) => console.error("Could not send the cancellation alert:", err));
		notifyOrderChanged("duffel", order.id);
	}
	return quote;
}
