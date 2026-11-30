-- 1. Purchases table mein supplier / agency contact details
ALTER TABLE IF EXISTS purchases
  ADD COLUMN IF NOT EXISTS agency_name TEXT,
  ADD COLUMN IF NOT EXISTS contact_person TEXT,
  ADD COLUMN IF NOT EXISTS contact_phone TEXT;

-- 2. Return & Exchange credit notes table (original bills untouched)
CREATE TABLE IF NOT EXISTS bill_returns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id UUID NOT NULL,
  slip_no TEXT NOT NULL UNIQUE,
  original_bill_id TEXT NOT NULL,
  reason TEXT,
  returned_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  exchange_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  return_credit NUMERIC(12,2) NOT NULL DEFAULT 0,
  exchange_total NUMERIC(12,2) NOT NULL DEFAULT 0,
  net_diff NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bill_returns_shop_created
  ON bill_returns (shop_id, created_at DESC);

-- 3. Khata settlements log table (partial / selected bill settlement)
CREATE TABLE IF NOT EXISTS khata_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id UUID NOT NULL,
  customer_id TEXT NOT NULL,
  settled_bill_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  payment_mode TEXT NOT NULL DEFAULT 'CASH',
  amount_paid NUMERIC(12,2) NOT NULL DEFAULT 0,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_khata_settlements_shop_created
  ON khata_settlements (shop_id, created_at DESC);