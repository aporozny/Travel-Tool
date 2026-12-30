import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import { DuffelError } from "@duffel/api";
import { authenticate, AuthenticatedRequest } from "../middleware/authenticate";
import { searchFlights, listFlightOrders, routeOfOffer, getActiveMarkupRule, computeMarkup, type FlightOfferView } from "../services/flights";
import { quoteCancellation, confirmCancellation } from "../services/flightCancellation";
import { loadExtras, extraMarkup, type ChosenExtra } from "../services/flightExtras";
import {
	createCheckoutPaymentIntent, confirmCheckoutPaymentIntent, placeOrder, listOpenPayments, requestRefund, markRefunded,
	PaymentError, OrderFailedAfterPayment,
} from "../services/flightPayments";
import { passengerInputSchema } from "../services/flightPaymentRules";
import { searchTravelportFlights } from "../services/travelportFlights";
import { searchTripgicFlights } from "../services/tripgicFlights";
import { isDuffelTestMode } from "../utils/duffelClient";
import { getRateTable, convert } from "../services/fx";

// Duffel's own validation errors (expired fare, an offer that's already
// been booked from the same search, etc.) have a clear human-readable
// message -- surface that instead of a generic 500 so the traveler knows
// what actually happened and what to do about it.
function respondToDuffelError(err: unknown, res: Response): boolean {
	if (!(err instanceof DuffelError)) return false;
	// err.errors is typed as always present, but a real DuffelError thrown
	// for e.g. a network/auth-level failure can have it undefined at
	// runtime -- `err.errors[0]` crashed the entire process on this, not
	// just the request, since this itself runs inside a route's catch
	// block with nothing further to catch it. Confirmed live: took down
	// the whole backend container.
	const first = err.errors?.[0];
	console.error("Duffel API error:", err.meta, err.errors);
	res.status(422).json({ message: first?.message ?? "This request could not be completed", code: first?.code });
	return true;
}

export const flightsRouter = Router();

// While DUFFEL_API_KEY is a duffel_test_ key, a "confirmed" booking issues no
// real ticket. The Flights tab is visible to everyone, but placing a Duffel
// booking is admin-only until the key is live -- enforced here, not just by
// hiding the button, because the routes are callable directly. The role is
// read from the database by authenticate(), never from the token.
function requireAdminWhileDuffelTest(req: AuthenticatedRequest, res: Response, next: NextFunction) {
	if (isDuffelTestMode() && req.user?.role !== "admin") {
		return res.status(503).json({ message: "Flight booking is not yet available" });
	}
	next();
}

const searchSchema = z.object({
	origin: z.string().length(3).toUpperCase(),
	destination: z.string().length(3).toUpperCase(),
	departureDate: z.string().date(),
	returnDate: z.string().date().optional(),
	adults: z.number().int().min(1).max(9).default(1),
	cabinClass: z.enum(["economy", "premium_economy", "business", "first"]).optional(),
});

// POST /api/v1/flights/search
// Ships inactive: searchFlights() throws a clear "not configured" error
// (surfaced here as 503) until DUFFEL_API_KEY is set, same fail-closed
// default as every other credential-gated route in this codebase.
//
// Travelport and TripGic are merged in alongside Duffel (not instead of),
// via Promise.allSettled: neither has a bookable path through Drift yet
// (Travelport is on a shared trial PCC; TripGic's booking flow is proven
// in their sandbox but not wired into checkout), so both are treated as
// tolerant/additive -- if either fails or isn't configured, Duffel's
// results (and the existing 503 behaviour when Duffel itself isn't
// configured) are completely unaffected.
flightsRouter.post("/search", authenticate, async (req: AuthenticatedRequest, res: Response) => {
	try {
		const body = searchSchema.parse(req.body);
		const [duffelResult, travelportResult, tripgicResult] = await Promise.allSettled([
			searchFlights(body),
			searchTravelportFlights(body),
			searchTripgicFlights(body),
		]);

		if (duffelResult.status === "rejected") throw duffelResult.reason;

		let offers: FlightOfferView[] = duffelResult.value;
		if (travelportResult.status === "fulfilled") {
			offers = offers.concat(travelportResult.value);
		} else {
			console.error("Travelport flight search failed (non-fatal, Duffel results still returned):", travelportResult.reason);
		}
		if (tripgicResult.status === "fulfilled") {
			offers = offers.concat(tripgicResult.value);
		} else {
			console.error("TripGic flight search failed (non-fatal, Duffel results still returned):", tripgicResult.reason);
		}
		// Providers quote in different currencies (Duffel AUD, TripGic and Travelport
		// USD), so comparing the raw numbers puts a USD 198 fare ahead of an AUD
		// 215 one even though it costs more. Order by value in one common currency
		// (EUR, the rate table's base). Each offer still carries its own currency.
		// If no rates are available, fall back to the raw number rather than fail.
		const rates = await getRateTable();
		const sortKey = (o: FlightOfferView) => convert(rates, o.totalAmount, o.currency, "EUR") ?? o.totalAmount;
		offers.sort((a, b) => sortKey(a) - sortKey(b));

		return res.json({ offers });
	} catch (err) {
		if (err instanceof z.ZodError) return res.status(400).json({ message: "Validation error", errors: err.errors });
		if (err instanceof Error && err.message.includes("not configured")) {
			return res.status(503).json({ message: "Flight search is not yet available" });
		}
		if (respondToDuffelError(err, res)) return;
		console.error(err);
		return res.status(500).json({ message: "Internal server error" });
	}
});

const paymentIntentSchema = z.object({
	offerId: z.string().min(1),
	// Checked, and kept, BEFORE the card is charged: a bad phone number or a wrong passenger
	// list is caught while it costs nothing to fix (it used to be found only after payment).
	passengers: z.array(passengerInputSchema).min(1).optional(),
	services: z.array(z.object({ id: z.string().min(1), quantity: z.number().int().min(1).max(10) })).max(60).optional(),
});

// Answers for the payment ledger's own errors. Returns true when it has replied.
function respondToPaymentError(err: unknown, res: Response): boolean {
	if (err instanceof PaymentError) {
		res.status(err.status).json({ message: err.message });
		return true;
	}
	if (err instanceof OrderFailedAfterPayment) {
		// The card WAS charged. Tell the screen exactly what state that leaves things in.
		res.status(422).json({
			message: err.message,
			code: "order_failed_after_payment",
			reason: err.reason,
			paymentIntentId: err.paymentIntentId,
			canRetry: err.canRetry,
			refundNeeded: err.refundNeeded,
		});
		return true;
	}
	return false;
}

function validationMessage(err: z.ZodError): string {
	const first = err.errors[0];
	return first ? `${first.path.join(".") ? first.path.join(".") + ": " : ""}${first.message}` : "Validation error";
}

// POST /api/v1/flights/payment-intents
// First step of checkout: creates a Duffel Payment Intent for the
// marked-up total and records it in the payment ledger. Returns the
// client_token the frontend needs to render the card form -- no card data
// ever reaches this server.
flightsRouter.post("/payment-intents", authenticate, requireAdminWhileDuffelTest, async (req: AuthenticatedRequest, res: Response) => {
	try {
		const { offerId, passengers, services } = paymentIntentSchema.parse(req.body);
		const intent = await createCheckoutPaymentIntent({ userId: req.user!.id, offerId, passengers, services: services as ChosenExtra[] | undefined });
		return res.json(intent);
	} catch (err) {
		if (err instanceof z.ZodError) return res.status(400).json({ message: validationMessage(err), errors: err.errors });
		if (respondToPaymentError(err, res)) return;
		if (err instanceof Error && err.message.includes("not configured")) {
			return res.status(503).json({ message: "Flight booking is not yet available" });
		}
		if (respondToDuffelError(err, res)) return;
		console.error(err);
		return res.status(500).json({ message: "Internal server error" });
	}
});

// What the seat and bag picker needs. The fare's totals are replaced with Drift's price,
// so the browser never sees what Drift pays.
flightsRouter.get("/offers/:offerId/extras", authenticate, requireAdminWhileDuffelTest, async (req: AuthenticatedRequest, res: Response) => {
	try {
		const { offer, seatMaps } = await loadExtras(req.params.offerId);
		const rule = await getActiveMarkupRule(routeOfOffer(offer));
		const total = computeMarkup(parseFloat(offer.total_amount), rule).totalAmount.toFixed(2);
		return res.json({
			offer: { ...offer, total_amount: total, base_amount: total, tax_amount: "0.00" },
			seatMaps,
			markup: extraMarkup(rule),
		});
	} catch (err) {
		if (respondToDuffelError(err, res)) return;
		console.error(err);
		return res.status(500).json({ message: "Internal server error" });
	}
});

flightsRouter.post("/orders/:orderId/cancellation", authenticate, requireAdminWhileDuffelTest, async (req: AuthenticatedRequest, res: Response) => {
	try {
		const orderId = z.string().uuid().parse(req.params.orderId);
		return res.json(await quoteCancellation(req.user!.id, orderId));
	} catch (err) {
		if (err instanceof z.ZodError) return res.status(404).json({ message: "Booking not found" });
		if (respondToPaymentError(err, res)) return;
		if (respondToDuffelError(err, res)) return;
		console.error(err);
		return res.status(500).json({ message: "Internal server error" });
	}
});

flightsRouter.post("/orders/:orderId/cancellation/confirm", authenticate, requireAdminWhileDuffelTest, async (req: AuthenticatedRequest, res: Response) => {
	try {
		const orderId = z.string().uuid().parse(req.params.orderId);
		const { quoteId } = z.object({ quoteId: z.string().regex(/^[A-Za-z0-9_]+$/) }).parse(req.body);
		return res.json(await confirmCancellation(req.user!.id, orderId, quoteId));
	} catch (err) {
		if (err instanceof z.ZodError) return res.status(400).json({ message: "Validation error", errors: err.errors });
		if (respondToPaymentError(err, res)) return;
		if (respondToDuffelError(err, res)) return;
		console.error(err);
		return res.status(500).json({ message: "Internal server error" });
	}
});

const confirmPaymentIntentSchema = z.object({
	paymentIntentId: z.string().min(1),
});

// POST /api/v1/flights/payment-intents/confirm
// Second step: called once the traveler has submitted their card client-side.
// Confirms the charge and credits Drift's Balance. Only for a payment this
// user created.
flightsRouter.post("/payment-intents/confirm", authenticate, requireAdminWhileDuffelTest, async (req: AuthenticatedRequest, res: Response) => {
	try {
		const { paymentIntentId } = confirmPaymentIntentSchema.parse(req.body);
		const result = await confirmCheckoutPaymentIntent({ userId: req.user!.id, paymentIntentId });
		return res.json(result);
	} catch (err) {
		if (err instanceof z.ZodError) return res.status(400).json({ message: validationMessage(err), errors: err.errors });
		if (respondToPaymentError(err, res)) return;
		if (err instanceof Error && err.message.includes("not configured")) {
			return res.status(503).json({ message: "Flight booking is not yet available" });
		}
		if (respondToDuffelError(err, res)) return;
		console.error(err);
		return res.status(500).json({ message: "Internal server error" });
	}
});

const createOrderSchema = z.object({
	paymentIntentId: z.string().min(1),
	// The fare is taken from the payment record, never from the caller. Sent only so a
	// mismatch can be refused.
	offerId: z.string().min(1).optional(),
	// Optional: the passengers given when the payment was created are used otherwise.
	passengers: z.array(passengerInputSchema).min(1).optional(),
});

// POST /api/v1/flights/orders
// Final step: places the actual booking with the supplier, paid from
// Drift's Balance. Refuses unless the payment is recorded, belongs to this
// user, is confirmed paid and has not already been used (a repeat call
// returns the same booking).
flightsRouter.post("/orders", authenticate, requireAdminWhileDuffelTest, async (req: AuthenticatedRequest, res: Response) => {
	try {
		const body = createOrderSchema.parse(req.body);
		const order = await placeOrder({ userId: req.user!.id, paymentIntentId: body.paymentIntentId, offerId: body.offerId, passengers: body.passengers });
		return res.status(201).json(order);
	} catch (err) {
		if (err instanceof z.ZodError) return res.status(400).json({ message: validationMessage(err), errors: err.errors });
		if (respondToPaymentError(err, res)) return;
		if (err instanceof Error && err.message.includes("not configured")) {
			return res.status(503).json({ message: "Flight booking is not yet available" });
		}
		if (respondToDuffelError(err, res)) return;
		console.error(err);
		return res.status(500).json({ message: "Internal server error" });
	}
});

// GET /api/v1/flights/payments/pending
// Payments the traveller has made that have not become a booking (yet), so a closed
// browser or a failed order never leaves them wondering where their money is.
flightsRouter.get("/payments/pending", authenticate, async (req: AuthenticatedRequest, res: Response) => {
	try {
		return res.json({ payments: await listOpenPayments(req.user!.id) });
	} catch (err) {
		console.error(err);
		return res.status(500).json({ message: "Internal server error" });
	}
});

// POST /api/v1/flights/payments/:paymentIntentId/retry
// Try placing the booking again for a payment that is already made. No new charge.
flightsRouter.post("/payments/:paymentIntentId/retry", authenticate, requireAdminWhileDuffelTest, async (req: AuthenticatedRequest, res: Response) => {
	try {
		const passengers = z.object({ passengers: z.array(passengerInputSchema).min(1).optional() }).parse(req.body ?? {}).passengers;
		const order = await placeOrder({ userId: req.user!.id, paymentIntentId: req.params.paymentIntentId, passengers });
		return res.status(200).json(order);
	} catch (err) {
		if (err instanceof z.ZodError) return res.status(400).json({ message: validationMessage(err), errors: err.errors });
		if (respondToPaymentError(err, res)) return;
		if (respondToDuffelError(err, res)) return;
		console.error(err);
		return res.status(500).json({ message: "Internal server error" });
	}
});

// POST /api/v1/flights/payments/:paymentIntentId/refund-request
// The traveller asks for their payment back. Refunds are done by a person in the Duffel
// dashboard (the Duffel SDK has no refund call), so this marks the payment and alerts the owner.
flightsRouter.post("/payments/:paymentIntentId/refund-request", authenticate, requireAdminWhileDuffelTest, async (req: AuthenticatedRequest, res: Response) => {
	try {
		await requestRefund(req.user!.id, req.params.paymentIntentId);
		return res.json({ ok: true, message: "Refund requested. We will refund your payment in full." });
	} catch (err) {
		if (respondToPaymentError(err, res)) return;
		console.error(err);
		return res.status(500).json({ message: "Internal server error" });
	}
});

// POST /api/v1/flights/payments/:paymentIntentId/mark-refunded  (admin)
// Records that the refund has been done in the Duffel dashboard.
flightsRouter.post("/payments/:paymentIntentId/mark-refunded", authenticate, async (req: AuthenticatedRequest, res: Response) => {
	try {
		if (req.user!.role !== "admin") return res.status(403).json({ message: "Admin only" });
		await markRefunded(req.params.paymentIntentId);
		return res.json({ ok: true });
	} catch (err) {
		if (respondToPaymentError(err, res)) return;
		console.error(err);
		return res.status(500).json({ message: "Internal server error" });
	}
});

// GET /api/v1/flights/orders
// The traveler's own past bookings -- previously there was no way to see
// a confirmed flight again once the checkout modal closed.
flightsRouter.get("/orders", authenticate, async (req: AuthenticatedRequest, res: Response) => {
	try {
		const orders = await listFlightOrders(req.user!.id);
		return res.json({ orders });
	} catch (err) {
		console.error(err);
		return res.status(500).json({ message: "Internal server error" });
	}
});
