1CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE IF NOT EXISTS public.pns_room_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  description text NOT NULL DEFAULT '',
  max_adults integer NOT NULL CHECK (max_adults >= 0),
  max_children integer NOT NULL DEFAULT 0 CHECK (max_children >= 0),
  max_occupancy integer NOT NULL CHECK (max_occupancy > 0),
  bed_configuration text NOT NULL DEFAULT '',
  room_size_sqm numeric(8, 2) CHECK (room_size_sqm IS NULL OR room_size_sqm > 0),
  display_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  is_public boolean NOT NULL DEFAULT false,
  seo jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pns_room_types_capacity_check
    CHECK (max_occupancy >= max_adults + max_children)
);

CREATE TABLE IF NOT EXISTS public.pns_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_type_id uuid NOT NULL REFERENCES public.pns_room_types(id) ON DELETE RESTRICT,
  room_number text NOT NULL UNIQUE,
  floor text,
  operational_status text NOT NULL DEFAULT 'active'
    CHECK (operational_status IN ('active', 'out_of_service', 'retired')),
  housekeeping_status text NOT NULL DEFAULT 'clean'
    CHECK (housekeeping_status IN ('clean', 'dirty', 'in_progress', 'inspected')),
  maintenance_notes text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pns_room_types_public_order_idx
  ON public.pns_room_types (display_order, name)
  WHERE is_active AND is_public;
CREATE INDEX IF NOT EXISTS pns_rooms_type_status_idx
  ON public.pns_rooms (room_type_id, operational_status, housekeeping_status)
  WHERE is_active;

CREATE TABLE IF NOT EXISTS public.pns_room_specifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  value_type text NOT NULL CHECK (value_type IN ('text', 'number', 'boolean', 'json')),
  is_archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.pns_room_type_specifications (
  room_type_id uuid NOT NULL REFERENCES public.pns_room_types(id) ON DELETE CASCADE,
  specification_id uuid NOT NULL REFERENCES public.pns_room_specifications(id) ON DELETE RESTRICT,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_type_id, specification_id)
);

CREATE TABLE IF NOT EXISTS public.pns_room_amenities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  description text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.pns_room_type_amenities (
  room_type_id uuid NOT NULL REFERENCES public.pns_room_types(id) ON DELETE CASCADE,
  amenity_id uuid NOT NULL REFERENCES public.pns_room_amenities(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_type_id, amenity_id)
);

CREATE TABLE IF NOT EXISTS public.pns_room_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_type_id uuid REFERENCES public.pns_room_types(id) ON DELETE CASCADE,
  room_id uuid REFERENCES public.pns_rooms(id) ON DELETE CASCADE,
  source_type text NOT NULL CHECK (source_type IN ('storage', 'external', 'bundled')),
  storage_path text,
  external_url text,
  bundled_url text,
  image_category text NOT NULL DEFAULT 'gallery'
    CHECK (image_category IN ('gallery', 'reference')),
  alt_text text NOT NULL DEFAULT '',
  display_order integer NOT NULL DEFAULT 0 CHECK (display_order >= 0),
  is_primary boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pns_room_images_single_owner_check
    CHECK ((room_type_id IS NOT NULL) <> (room_id IS NOT NULL)),
  CONSTRAINT pns_room_images_source_check CHECK (
    (source_type = 'storage' AND storage_path IS NOT NULL AND external_url IS NULL AND bundled_url IS NULL)
    OR (source_type = 'external' AND storage_path IS NULL AND external_url IS NOT NULL AND bundled_url IS NULL)
    OR (source_type = 'bundled' AND storage_path IS NULL AND external_url IS NULL AND bundled_url IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS pns_room_type_primary_image_idx
  ON public.pns_room_images (room_type_id)
  WHERE room_type_id IS NOT NULL AND is_primary;
CREATE UNIQUE INDEX IF NOT EXISTS pns_room_primary_image_idx
  ON public.pns_room_images (room_id)
  WHERE room_id IS NOT NULL AND is_primary;
CREATE INDEX IF NOT EXISTS pns_room_images_gallery_idx
  ON public.pns_room_images (room_type_id, image_category, display_order);

CREATE TABLE IF NOT EXISTS public.pns_room_rate_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_type_id uuid NOT NULL REFERENCES public.pns_room_types(id) ON DELETE RESTRICT,
  name text NOT NULL,
  meal_plan text NOT NULL DEFAULT 'room_only',
  pricing_unit text NOT NULL DEFAULT 'night'
    CHECK (pricing_unit IN ('night', 'hour')),
  booking_mode text NOT NULL DEFAULT 'overnight'
    CHECK (booking_mode IN ('overnight', 'hourly', 'both')),
  base_price numeric(12, 2) NOT NULL CHECK (base_price >= 0),
  extra_adult_price numeric(12, 2) NOT NULL DEFAULT 0 CHECK (extra_adult_price >= 0),
  extra_child_price numeric(12, 2) NOT NULL DEFAULT 0 CHECK (extra_child_price >= 0),
  currency char(3) NOT NULL DEFAULT 'INR',
  valid_dates daterange,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pns_room_rate_plans_valid_dates_check
    CHECK (valid_dates IS NULL OR NOT isempty(valid_dates)),
  UNIQUE (room_type_id, name)
);
CREATE INDEX IF NOT EXISTS pns_room_rate_plans_active_idx
  ON public.pns_room_rate_plans (room_type_id, is_active);

CREATE TABLE IF NOT EXISTS public.pns_room_daily_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rate_plan_id uuid NOT NULL REFERENCES public.pns_room_rate_plans(id) ON DELETE CASCADE,
  rate_date date NOT NULL,
  override_price numeric(12, 2) CHECK (override_price IS NULL OR override_price >= 0),
  adjustment_type text CHECK (
    adjustment_type IN ('fixed_increase', 'fixed_decrease', 'percentage_increase', 'percentage_decrease')
  ),
  adjustment_value numeric(12, 2) CHECK (adjustment_value IS NULL OR adjustment_value >= 0),
  priority integer NOT NULL DEFAULT 0,
  reason text NOT NULL DEFAULT '',
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pns_room_daily_rates_adjustment_check CHECK (
    (override_price IS NOT NULL AND adjustment_type IS NULL AND adjustment_value IS NULL)
    OR (override_price IS NULL AND adjustment_type IS NOT NULL AND adjustment_value IS NOT NULL)
  ),
  CONSTRAINT pns_room_daily_rates_percentage_decrease_check
    CHECK (adjustment_type <> 'percentage_decrease' OR adjustment_value <= 100)
);
CREATE UNIQUE INDEX IF NOT EXISTS pns_room_daily_rates_override_idx
  ON public.pns_room_daily_rates (rate_plan_id, rate_date)
  WHERE override_price IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS pns_room_daily_rates_adjustment_priority_idx
  ON public.pns_room_daily_rates (rate_plan_id, rate_date, priority)
  WHERE override_price IS NULL;
CREATE INDEX IF NOT EXISTS pns_room_daily_rates_lookup_idx
  ON public.pns_room_daily_rates (rate_plan_id, rate_date, priority DESC);

CREATE TABLE IF NOT EXISTS public.pns_customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL,
  email text,
  phone text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pns_customers_email_lower_idx
  ON public.pns_customers (lower(email))
  WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS pns_customers_phone_idx
  ON public.pns_customers (phone);

CREATE TABLE IF NOT EXISTS public.pns_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_reference text NOT NULL UNIQUE,
  customer_id uuid NOT NULL REFERENCES public.pns_customers(id) ON DELETE RESTRICT,
  booking_type text NOT NULL CHECK (booking_type IN ('room', 'banquet')),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'held', 'pending_payment', 'confirmed', 'cancelled', 'completed', 'expired')),
  currency char(3) NOT NULL DEFAULT 'INR',
  subtotal numeric(12, 2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount_total numeric(12, 2) NOT NULL DEFAULT 0 CHECK (discount_total >= 0),
  tax_total numeric(12, 2) NOT NULL DEFAULT 0 CHECK (tax_total >= 0),
  total numeric(12, 2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  pricing_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pns_bookings_customer_created_idx
  ON public.pns_bookings (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS pns_bookings_status_created_idx
  ON public.pns_bookings (status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.pns_booking_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.pns_bookings(id) ON DELETE RESTRICT,
  room_type_id uuid NOT NULL REFERENCES public.pns_room_types(id) ON DELETE RESTRICT,
  rate_plan_id uuid NOT NULL REFERENCES public.pns_room_rate_plans(id) ON DELETE RESTRICT,
  check_in_at timestamptz NOT NULL,
  check_out_at timestamptz NOT NULL,
  adults integer NOT NULL CHECK (adults >= 0),
  children integer NOT NULL DEFAULT 0 CHECK (children >= 0),
  price_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pns_booking_rooms_interval_check CHECK (check_out_at > check_in_at)
);
CREATE INDEX IF NOT EXISTS pns_booking_rooms_booking_idx
  ON public.pns_booking_rooms (booking_id);

CREATE TABLE IF NOT EXISTS public.pns_room_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_room_id uuid NOT NULL REFERENCES public.pns_booking_rooms(id) ON DELETE RESTRICT,
  room_id uuid NOT NULL REFERENCES public.pns_rooms(id) ON DELETE RESTRICT,
  reserved_during tstzrange NOT NULL,
  status text NOT NULL DEFAULT 'held'
    CHECK (status IN ('held', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'expired')),
  hold_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pns_room_reservations_range_check
    CHECK (NOT isempty(reserved_during) AND lower_inc(reserved_during) AND NOT upper_inc(reserved_during)),
  CONSTRAINT pns_room_reservations_hold_expiry_check
    CHECK (status <> 'held' OR hold_expires_at IS NOT NULL),
  CONSTRAINT pns_room_reservations_no_overlap
    EXCLUDE USING gist (room_id WITH =, reserved_during WITH &&)
    WHERE (status IN ('held', 'confirmed', 'checked_in'))
);
CREATE INDEX IF NOT EXISTS pns_room_reservations_booking_room_idx
  ON public.pns_room_reservations (booking_room_id);
CREATE INDEX IF NOT EXISTS pns_room_reservations_expiry_idx
  ON public.pns_room_reservations (hold_expires_at)
  WHERE status = 'held';

CREATE TABLE IF NOT EXISTS public.pns_booking_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.pns_bookings(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'confirmed', 'cancelled', 'expired')),
  expires_at timestamptz NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pns_booking_holds_expiry_idx
  ON public.pns_booking_holds (expires_at)
  WHERE status = 'active';

CREATE TABLE IF NOT EXISTS public.pns_room_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.pns_rooms(id) ON DELETE RESTRICT,
  blocked_during tstzrange NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pns_room_blocks_range_check
    CHECK (NOT isempty(blocked_during) AND lower_inc(blocked_during) AND NOT upper_inc(blocked_during))
);
CREATE INDEX IF NOT EXISTS pns_room_blocks_active_range_idx
  ON public.pns_room_blocks USING gist (room_id, blocked_during)
  WHERE status = 'active';

ALTER TABLE public.pns_room_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_room_specifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_room_type_specifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_room_amenities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_room_type_amenities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_room_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_room_rate_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_room_daily_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_booking_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_room_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_booking_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_room_blocks ENABLE ROW LEVEL SECURITY;
