ALTER TABLE public.pns_room_rate_plans
  ADD COLUMN IF NOT EXISTS booking_policy text NOT NULL DEFAULT '';
