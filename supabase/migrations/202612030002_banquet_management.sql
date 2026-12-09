-- Add banquet inventory and extend shared room pricing. This migration is additive.
-- Validate on a disposable/staging PostgreSQL database before applying anywhere live.

CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE public.pns_room_rate_plans
  ADD COLUMN IF NOT EXISTS tax_percent numeric(5, 2) NOT NULL DEFAULT 0
    CHECK (tax_percent >= 0 AND tax_percent <= 100),
  ADD COLUMN IF NOT EXISTS food_price_per_person numeric(12, 2) NOT NULL DEFAULT 0
    CHECK (food_price_per_person >= 0),
  ADD COLUMN IF NOT EXISTS check_in_time time NOT NULL DEFAULT '14:00',
  ADD COLUMN IF NOT EXISTS check_out_time time NOT NULL DEFAULT '11:00';

CREATE TABLE IF NOT EXISTS public.pns_banquet_halls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  description text NOT NULL DEFAULT '',
  seating_capacity integer NOT NULL CHECK (seating_capacity > 0),
  min_guests integer NOT NULL DEFAULT 1 CHECK (min_guests > 0),
  max_guests integer NOT NULL CHECK (max_guests > 0),
  dimensions text NOT NULL DEFAULT '',
  floor text NOT NULL DEFAULT '',
  facilities jsonb NOT NULL DEFAULT '[]'::jsonb,
  setup_buffer_minutes integer NOT NULL DEFAULT 60 CHECK (setup_buffer_minutes >= 0),
  cleanup_buffer_minutes integer NOT NULL DEFAULT 60 CHECK (cleanup_buffer_minutes >= 0),
  is_active boolean NOT NULL DEFAULT true,
  is_public boolean NOT NULL DEFAULT false,
  display_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pns_banquet_halls_guest_range_check
    CHECK (max_guests >= min_guests AND max_guests <= seating_capacity)
);
CREATE INDEX IF NOT EXISTS pns_banquet_halls_public_order_idx
  ON public.pns_banquet_halls (display_order, name)
  WHERE is_active AND is_public;

CREATE TABLE IF NOT EXISTS public.pns_banquet_specifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  value_type text NOT NULL CHECK (value_type IN ('text', 'number', 'boolean', 'json')),
  is_archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.pns_banquet_hall_specifications (
  hall_id uuid NOT NULL REFERENCES public.pns_banquet_halls(id) ON DELETE CASCADE,
  specification_id uuid NOT NULL REFERENCES public.pns_banquet_specifications(id) ON DELETE RESTRICT,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (hall_id, specification_id)
);

CREATE TABLE IF NOT EXISTS public.pns_banquet_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hall_id uuid NOT NULL REFERENCES public.pns_banquet_halls(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  included_services jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (hall_id, name)
);

CREATE TABLE IF NOT EXISTS public.pns_banquet_rate_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hall_id uuid NOT NULL REFERENCES public.pns_banquet_halls(id) ON DELETE RESTRICT,
  package_id uuid REFERENCES public.pns_banquet_packages(id) ON DELETE RESTRICT,
  name text NOT NULL,
  pricing_model text NOT NULL CHECK (
    pricing_model IN ('per_hour', 'half_day', 'full_day', 'per_person', 'package')
  ),
  base_price numeric(12, 2) NOT NULL DEFAULT 0 CHECK (base_price >= 0),
  per_person_price numeric(12, 2) NOT NULL DEFAULT 0 CHECK (per_person_price >= 0),
  extra_hour_price numeric(12, 2) NOT NULL DEFAULT 0 CHECK (extra_hour_price >= 0),
  decoration_charge numeric(12, 2) NOT NULL DEFAULT 0 CHECK (decoration_charge >= 0),
  tax_percent numeric(5, 2) NOT NULL DEFAULT 0 CHECK (tax_percent >= 0 AND tax_percent <= 100),
  valid_dates daterange,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pns_banquet_rate_plans_valid_dates_check
    CHECK (valid_dates IS NULL OR NOT isempty(valid_dates)),
  UNIQUE (hall_id, name)
);
CREATE INDEX IF NOT EXISTS pns_banquet_rate_plans_active_idx
  ON public.pns_banquet_rate_plans (hall_id, is_active);

CREATE TABLE IF NOT EXISTS public.pns_banquet_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hall_id uuid NOT NULL REFERENCES public.pns_banquet_halls(id) ON DELETE CASCADE,
  source_type text NOT NULL CHECK (source_type IN ('storage', 'external')),
  storage_path text,
  external_url text,
  image_category text NOT NULL DEFAULT 'gallery'
    CHECK (image_category IN ('gallery', 'reference')),
  alt_text text NOT NULL DEFAULT '',
  display_order integer NOT NULL DEFAULT 0 CHECK (display_order >= 0),
  is_primary boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pns_banquet_images_source_check CHECK (
    (source_type = 'storage' AND storage_path IS NOT NULL AND external_url IS NULL)
    OR (source_type = 'external' AND storage_path IS NULL AND external_url IS NOT NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS pns_banquet_primary_image_idx
  ON public.pns_banquet_images (hall_id) WHERE is_primary;
CREATE INDEX IF NOT EXISTS pns_banquet_images_gallery_idx
  ON public.pns_banquet_images (hall_id, image_category, display_order);

CREATE TABLE IF NOT EXISTS public.pns_banquet_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.pns_bookings(id) ON DELETE RESTRICT,
  hall_id uuid NOT NULL REFERENCES public.pns_banquet_halls(id) ON DELETE RESTRICT,
  package_id uuid REFERENCES public.pns_banquet_packages(id) ON DELETE RESTRICT,
  rate_plan_id uuid NOT NULL REFERENCES public.pns_banquet_rate_plans(id) ON DELETE RESTRICT,
  event_start_at timestamptz NOT NULL,
  event_end_at timestamptz NOT NULL,
  reserved_during tstzrange NOT NULL,
  expected_guests integer NOT NULL CHECK (expected_guests > 0),
  status text NOT NULL DEFAULT 'held'
    CHECK (status IN ('held', 'confirmed', 'cancelled', 'expired', 'completed')),
  hold_expires_at timestamptz,
  price_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pns_banquet_reservations_interval_check
    CHECK (event_end_at > event_start_at),
  CONSTRAINT pns_banquet_reservations_range_check
    CHECK (NOT isempty(reserved_during) AND lower_inc(reserved_during) AND NOT upper_inc(reserved_during)),
  CONSTRAINT pns_banquet_reservations_hold_expiry_check
    CHECK (status <> 'held' OR hold_expires_at IS NOT NULL),
  CONSTRAINT pns_banquet_reservations_no_overlap
    EXCLUDE USING gist (hall_id WITH =, reserved_during WITH &&)
    WHERE (status IN ('held', 'confirmed'))
);
CREATE INDEX IF NOT EXISTS pns_banquet_reservations_hall_date_idx
  ON public.pns_banquet_reservations (hall_id, event_start_at);
CREATE INDEX IF NOT EXISTS pns_banquet_reservations_expiry_idx
  ON public.pns_banquet_reservations (hold_expires_at) WHERE status = 'held';

CREATE TABLE IF NOT EXISTS public.pns_banquet_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hall_id uuid NOT NULL REFERENCES public.pns_banquet_halls(id) ON DELETE RESTRICT,
  blocked_during tstzrange NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pns_banquet_blocks_range_check
    CHECK (NOT isempty(blocked_during) AND lower_inc(blocked_during) AND NOT upper_inc(blocked_during))
);
CREATE INDEX IF NOT EXISTS pns_banquet_blocks_active_range_idx
  ON public.pns_banquet_blocks USING gist (hall_id, blocked_during)
  WHERE status = 'active';

ALTER TABLE public.pns_banquet_halls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_banquet_specifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_banquet_hall_specifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_banquet_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_banquet_rate_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_banquet_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_banquet_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_banquet_blocks ENABLE ROW LEVEL SECURITY;

INSERT INTO public.admin_permissions (permission_key, label, area)
VALUES
  ('rooms.read', 'Read room inventory', 'Room management'),
  ('rooms.create', 'Create room types', 'Room management'),
  ('rooms.update', 'Update room types', 'Room management'),
  ('rooms.archive', 'Archive room types', 'Room management'),
  ('rooms.inventory.manage', 'Manage physical rooms', 'Room management'),
  ('rooms.pricing.manage', 'Manage room pricing', 'Room management'),
  ('rooms.images.manage', 'Manage room images', 'Room management'),
  ('rooms.reservations.read', 'Read room reservations', 'Room management'),
  ('rooms.reservations.manage', 'Manage room reservations', 'Room management'),
  ('banquet.read', 'Read banquet halls', 'Banquet management'),
  ('banquet.create', 'Create banquet halls', 'Banquet management'),
  ('banquet.update', 'Update banquet halls', 'Banquet management'),
  ('banquet.archive', 'Archive banquet halls', 'Banquet management'),
  ('banquet.specifications.manage', 'Manage banquet specifications', 'Banquet management'),
  ('banquet.pricing.manage', 'Manage banquet pricing', 'Banquet management'),
  ('banquet.images.manage', 'Manage banquet images', 'Banquet management'),
  ('banquet.availability.manage', 'Manage banquet availability', 'Banquet management'),
  ('banquet.reservations.read', 'Read banquet reservations', 'Banquet management'),
  ('banquet.reservations.manage', 'Manage banquet reservations', 'Banquet management')
ON CONFLICT (permission_key) DO NOTHING;

INSERT INTO public.admin_group_permissions (group_id, permission_id, effect)
SELECT g.id, p.id, 'allow'::public.permission_effect
  FROM public.admin_groups AS g
 CROSS JOIN public.admin_permissions AS p
 WHERE g.name = 'Super Admins'
   AND (p.permission_key LIKE 'rooms.%' OR p.permission_key LIKE 'banquet.%')
ON CONFLICT (group_id, permission_id) DO NOTHING;
