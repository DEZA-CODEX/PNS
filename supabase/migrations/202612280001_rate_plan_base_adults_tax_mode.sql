ALTER TABLE public.pns_room_rate_plans
  ADD COLUMN IF NOT EXISTS base_adults integer NOT NULL DEFAULT 2
    CHECK (base_adults >= 1),
  ADD COLUMN IF NOT EXISTS tax_mode text NOT NULL DEFAULT 'flat'
    CHECK (tax_mode IN ('flat', 'gst_slab'));
