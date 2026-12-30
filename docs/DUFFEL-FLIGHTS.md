# Duffel flights: how it works, how to fix it, how to rebuild it

Written 30 Dec 2026 for the `cancel-booking` branch. Short status is in `docs/STATUS.md`. Update this file when the flight code changes.

## 1. State

| Feature | Code | Tested |
|---|---|---|
| Airport search by city, name or code | Built | Seen in a browser, desktop and phone width |
| No retry after an uncertain order failure | Built | Unit tests only |
| Included bags, refund and change rules | Built | Unit tests only; not seen on screen with a real fare |
| Extra bags and seats at checkout | Built | Unit tests; bag picker seen on a test page with a made-up fare; seats never seen |
| Cancel a booking | Built | Unit tests only; not seen on screen |
| Change a booking | Not built | Needs a decision on fees and refunds |
| Legal notices at booking | Not built | Duffel asks for them; exact wording not yet read |
| Traveller IP and browser headers on orders | Not built | Duffel says they become mandatory in API v3 |

**None of the new endpoints has run against Duffel or a real database.** Nothing here is deployed.

The live site hides Flights and Stays (`FLIGHTS_STAYS_LIVE = false` in `web/src/screens/AppShell.web.tsx`), so deploying this changes nothing a traveller sees. While the Duffel key is a test key, booking routes are also admin-only (`requireAdminWhileDuffelTest` in `backend/src/routes/flights.ts`).

## 2. Accounts and settings

| Item | Where |
|---|---|
| `DUFFEL_API_KEY` | Server environment, passed in by `docker-compose.yml`. A `duffel_test_` key books no real ticket |
| `DUFFEL_WEBHOOK_SECRET` | Same. Webhook address is `/api/v1/webhooks/duffel` |
| `PAYMENT_RECONCILER=off` | Optional. Turns off the five-minute check for paid bookings that never completed |
| Markup | Table `markup_rules`: one active global rule, plus optional route rules that override it |

Markup as found on 30 Dec 2026: global 8% (minimum 5, maximum 150), and active 12% route rules for SYD, MEL and BNE to DPS, created 22 Sep 2026 with no record in the repo. **Open: is 12% intended?**

Outside this repo:
- Duffel's documentation says Duffel Payment Intents, which this checkout uses, takes no new customers. Ask Duffel whether this account can use it with a live key. If not, the plan discussed (not decided) is Drift's own Stripe checkout, paying Duffel from the Duffel balance.
- Duffel Stays answers 403 (access not granted), seen since 24 Aug 2026.

## 3. Where the code is

| File | Job |
|---|---|
| `backend/src/routes/flights.ts` | All flight endpoints, under `/api/v1/flights` |
| `backend/src/services/flights.ts` | Search, markup, included bags and fare rules, booking list |
| `backend/src/services/flightPayments.ts` | Payment record, order placement, refund requests, reconciler |
| `backend/src/services/flightPaymentRules.ts` | Decisions on failures and retries, no database or network |
| `backend/src/services/flightExtras.ts` | Bags and seats: catalogue and pricing |
| `backend/src/services/flightCancellation.ts` | Cancellation quote and confirm |
| `backend/src/utils/duffelClient.ts` | The one Duffel client; test-mode check |
| `web/src/screens/FlightsScreen.web.tsx` | Search, results, checkout |
| `web/src/components/AirportInput.web.tsx` | Airport picker. Data: `backend/src/data/airports.json`. Ranking list `MAJOR` and extra names `ALIASES` are in this file |
| `web/src/components/FareDetails.web.tsx` | Bags and refund/change wording |
| `web/src/components/FlightExtras.web.tsx` | Duffel's bag and seat picker (`DuffelAncillaries`; styles load from assets.duffel.com) |
| `web/src/components/CancelBooking.web.tsx` | Cancel button and refund amount |

Endpoints added by this branch:
- `GET /offers/:offerId/extras`
- `POST /orders/:orderId/cancellation`
- `POST /orders/:orderId/cancellation/confirm` with `{ "quoteId": "..." }`

`POST /payment-intents` also accepts `services: [{ id, quantity }]`.

## 4. How money moves

1. `POST /payment-intents`: the server prices the fare and extras itself, creates a Duffel Payment Intent, and records a row in `flight_payments`.
2. The traveller pays in Duffel's card form. Card data never reaches Drift.
3. `POST /payment-intents/confirm`: Duffel captures the card and credits Drift's Duffel balance.
4. `POST /orders`: the order is placed and paid from that balance, then saved to `flight_orders`.

Payment states: `created`, `paid`, `ordering`, `ordered`, `order_failed`, `refund_requested`, `refunded`.

**Price of extras:** Duffel's price plus the markup percentage, and never less than 2.00 more per paid item (Duffel charges Drift 2.00 each). Free items stay free. A fixed-amount markup rule adds only the 2.00. The same sum is in `flightExtras.ts` and `FlightExtras.web.tsx`; change both together.

**Cancellations:** the airline's refund returns to Drift's Duffel balance. Nothing is refunded to the traveller automatically: the owner gets an alert and sends it. Drift keeps its booking fee. **Open: check this against Australian Consumer Law.** Fares that refund as airline credit or voucher cannot be cancelled by the traveller.

## 5. Fixing problems

**Alert "a traveller paid but the booking did not complete".** Find the payment in the Duffel dashboard by its payment intent ID. Never refund before checking whether an order exists.

| `error_code` | Meaning | What to do |
|---|---|---|
| `stuck` | The order may or may not exist (500, 502, lost connection, or server stopped) | Check Duffel for the order first. Never retried automatically |
| `unrecorded_order` | Booked, but Drift failed to save it | Do not book again. A retry with the saved order ID only records it |
| `fare_expired`, `price_changed` | Cannot be booked | Refund in the Duffel dashboard |
| `passenger_details`, `supplier_balance`, `temporary` | Can be retried, three attempts at most | Fix the cause (top up the balance if needed) |

After refunding, call `POST /api/v1/flights/payments/<payment intent id>/mark-refunded` as an admin.

**"Could not start payment" on screen.** On 30 Dec 2026 this was the server being down (HTTP 530), not Duffel. Check the site answers first.

**"Extra bags and seats can't be loaded".** The fare has probably expired; search again. Many airlines have no seat maps, and bags still work without them.

**Checkout fails with a database error about `services`.** Migration 052 has not been applied.

## 6. Deploying

Each server step needs the owner's go-ahead. Order: database first, then backend, then web.

1. Back up: `docker exec traveller-postgres pg_dump -U traveller -Fc traveller_dev > ~/backups/before-052.dump`, then check the file is not empty.
2. Pull: `cd ~/projects/drift && git pull --ff-only origin main`
3. Migrate: `docker exec -i traveller-postgres psql -U traveller -d traveller_dev < backend/src/utils/migrations/052_flight_payment_services.sql`
4. Rebuild: `docker compose up -d --build backend`, then `docker ps`. On 15 Dec 2026 this also recreated Postgres and left the backend under a temporary name.
5. Web: `bash deploy/deploy-web.sh`
6. Refresh the CI schema: `backend/scripts/refresh-ci-schema.sh`, then commit `backend/src/utils/schema.sql`.

**Rollback:** the new column can stay. Before putting old code back, check for unfinished payments that include extras, and refund them: old code would accept the payment but book without the bags or seats, so the traveller pays for something they do not get.

```
select duffel_payment_intent_id, status from flight_payments
where services is not null and status in ('paid','order_failed');
```

## 7. Testing

- Unit tests, no services needed: `cd backend && npx jest flight duffelWebhooks`
- Type checks: `npx tsc --noEmit` in `backend` and in `web`. Backend lint: `npm run lint`
- The full suite needs Postgres and Redis (CI provides both).
- Server tests against the deployed backend: `backend/scripts/duffel-webhook-api-test.js` and `backend/scripts/flight-payments-api-test.js`. On 30 Dec 2026, on the code then deployed (not this branch): webhook 12/12; payments 72/0 with a route-aware price expectation. The committed script still expects the global 8% (around line 80) and fails on a route with its own rule.
- Browser checkout cases: `docs/pm/testplan/E-flights-stays-bookings.md` section 3.5 (E-061 onwards). Not yet run. Test cards: 4242 4242 4242 4242 succeeds, 4000 0000 0000 0002 is declined.

To see Flights on a local web copy, make these two edits and **never commit them**: set `FLIGHTS_STAYS_LIVE = true`, and point the dev server proxy in `web/webpack.config.js` at the backend you want to test (with `changeOrigin`). Pointing at the live site runs the live server's code, so new endpoints work only after they are deployed.

## 8. Known gaps

- The extras endpoint shows the fare total with markup, but each bag and seat still carries Duffel's own price in the response. A traveller could read Drift's cost in the browser tools. Fix before opening booking to travellers.
- No record of whether a cancellation refund has been sent.
- Cancel-for-any-reason is available from Duffel and deliberately not sold.
- Not built: pay later, frequent flyer numbers, airline credits, private fares, split tickets, car rental.

## 9. Rebuilding from nothing

1. Get the repo and check out with LF line endings (`core.autocrlf=false`).
2. Database: `backend/src/utils/schema.sql` plus any migration newer than it. Older migrations alone cannot rebuild it (see `refresh-ci-schema.sh`).
3. Set the environment values in section 2 and add one active global row in `markup_rules`.
4. In the Duffel dashboard, create the webhook for the address above and copy its secret.
5. Follow section 6.

Duffel reference: https://duffel.com/docs (orders, offers, ancillaries component, order cancellations, response handling).
