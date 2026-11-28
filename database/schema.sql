CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS public.shops (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  owner_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  shop_name TEXT NOT NULL DEFAULT 'Meri Dukaan',
  phone TEXT DEFAULT '',
  upi_id TEXT DEFAULT '',
  qr_url TEXT DEFAULT '',
  theme_palette TEXT NOT NULL DEFAULT 'Kesari',
  dark_mode BOOLEAN NOT NULL DEFAULT FALSE,
  language TEXT NOT NULL DEFAULT 'hi',
  owner_pin TEXT DEFAULT '',
  bill_seq INT NOT NULL DEFAULT 1,
  return_seq INT NOT NULL DEFAULT 1,
  seeded_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  barcode TEXT DEFAULT '',
  selling_price NUMERIC NOT NULL DEFAULT 0,
  cost_price NUMERIC NOT NULL DEFAULT 0,
  stock NUMERIC NOT NULL DEFAULT 0,
  low_stock_alert NUMERIC NOT NULL DEFAULT 5,
  img_url TEXT DEFAULT '',
  variations JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.bills (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  bill_no INT NOT NULL,
  lines JSONB NOT NULL DEFAULT '[]'::jsonb,
  sub_total NUMERIC NOT NULL DEFAULT 0,
  discount NUMERIC NOT NULL DEFAULT 0,
  total NUMERIC NOT NULL DEFAULT 0,
  paid NUMERIC NOT NULL DEFAULT 0,
  customer_name TEXT DEFAULT '',
  customer_phone TEXT DEFAULT '',
  payment_mode TEXT DEFAULT 'Cash',
  created_by TEXT DEFAULT 'Owner',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.returns_exchanges (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  return_no INT NOT NULL,
  ref_bill_id UUID REFERENCES public.bills(id) ON DELETE SET NULL,
  ref_bill_no INT,
  returned_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  exchange_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  return_value NUMERIC NOT NULL DEFAULT 0,
  exchange_value NUMERIC NOT NULL DEFAULT 0,
  settlement_amount NUMERIC NOT NULL DEFAULT 0,
  settlement_type TEXT NOT NULL DEFAULT 'settled',
  payment_mode TEXT DEFAULT 'Cash',
  reason TEXT DEFAULT '',
  customer_name TEXT DEFAULT '',
  customer_phone TEXT DEFAULT '',
  created_by TEXT DEFAULT 'Owner',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.buys (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  item_id UUID REFERENCES public.items(id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  qty NUMERIC NOT NULL DEFAULT 0,
  cost NUMERIC NOT NULL DEFAULT 0,
  supplier TEXT DEFAULT '',
  agency_name TEXT DEFAULT '',
  contact_person TEXT DEFAULT '',
  contact_phone TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
