-- Extra bags and seats chosen at checkout, as [{ "id": "ase_...", "quantity": 1 }].
ALTER TABLE flight_payments ADD COLUMN IF NOT EXISTS services JSONB;
