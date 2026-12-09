-- Add stable administrator-controlled ordering for dynamic hotel specifications.

ALTER TABLE public.pns_room_specifications
  ADD COLUMN IF NOT EXISTS display_order integer NOT NULL DEFAULT 0
    CHECK (display_order >= 0);

ALTER TABLE public.pns_banquet_specifications
  ADD COLUMN IF NOT EXISTS display_order integer NOT NULL DEFAULT 0
    CHECK (display_order >= 0);

CREATE INDEX IF NOT EXISTS pns_room_specifications_display_order_idx
  ON public.pns_room_specifications (display_order, name);

CREATE INDEX IF NOT EXISTS pns_banquet_specifications_display_order_idx
  ON public.pns_banquet_specifications (display_order, name);
