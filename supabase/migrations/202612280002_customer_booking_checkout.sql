-- Extend the existing shared hotel customer and reservation schema. This is additive:
-- existing customer contact columns and booking references remain in place.

ALTER TABLE public.pns_customers
  ADD COLUMN IF NOT EXISTS email_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS mobile_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

ALTER TABLE public.pns_bookings
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'unpaid'
    CHECK (payment_status IN ('unpaid', 'pending', 'paid', 'failed', 'refunded', 'partially_refunded')),
  ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'pay_at_hotel'
    CHECK (payment_method IN ('pay_at_hotel', 'online'));

CREATE TABLE IF NOT EXISTS public.pns_customer_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES public.pns_customers(id) ON DELETE CASCADE,
  consent_type text NOT NULL,
  consent_given boolean NOT NULL,
  policy_version text NOT NULL,
  consented_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pns_customer_consents_customer_idx
  ON public.pns_customer_consents (customer_id, consented_at DESC);
DO $$
BEGIN
  IF EXISTS (
    SELECT lower(email)
    FROM public.pns_customers
    WHERE email IS NOT NULL
    GROUP BY lower(email)
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Cannot add normalized customer email uniqueness: duplicate email addresses must be reviewed first';
  END IF;
END
$$;
CREATE UNIQUE INDEX IF NOT EXISTS pns_customers_email_normalized_uidx
  ON public.pns_customers (lower(email))
  WHERE email IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.pns_customer_email_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES public.pns_customers(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  code_salt text NOT NULL,
  proposed_full_name text NOT NULL,
  proposed_phone text NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pns_customer_email_verifications_pending_idx
  ON public.pns_customer_email_verifications (customer_id, expires_at DESC)
  WHERE consumed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.pns_customer_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES public.pns_customers(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pns_customer_sessions_customer_idx
  ON public.pns_customer_sessions (customer_id, expires_at DESC)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS public.pns_booking_email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid REFERENCES public.pns_bookings(id) ON DELETE CASCADE,
  customer_id uuid REFERENCES public.pns_customers(id) ON DELETE CASCADE,
  recipient_email text NOT NULL,
  email_type text NOT NULL CHECK (
    email_type IN ('customer_verification', 'booking_confirmation', 'hotel_notification')
  ),
  subject text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  CONSTRAINT pns_booking_email_outbox_parent_check
    CHECK (booking_id IS NOT NULL OR customer_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS pns_booking_email_outbox_pending_idx
  ON public.pns_booking_email_outbox (created_at, id)
  WHERE status IN ('pending', 'sending');
CREATE UNIQUE INDEX IF NOT EXISTS pns_booking_email_outbox_booking_type_uidx
  ON public.pns_booking_email_outbox (booking_id, email_type)
  WHERE booking_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.pns_payment_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.pns_bookings(id) ON DELETE RESTRICT,
  provider text NOT NULL,
  provider_reference text,
  amount numeric(12, 2) NOT NULL CHECK (amount >= 0),
  currency char(3) NOT NULL DEFAULT 'INR',
  status text NOT NULL CHECK (status IN ('pending', 'authorized', 'captured', 'failed', 'refunded')),
  idempotency_key text NOT NULL UNIQUE,
  provider_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pns_payment_transactions_booking_idx
  ON public.pns_payment_transactions (booking_id, created_at DESC);

ALTER TABLE public.pns_customer_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_customer_email_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_customer_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_booking_email_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pns_payment_transactions ENABLE ROW LEVEL SECURITY;

INSERT INTO public.admin_permissions (permission_key, label, area)
VALUES
  ('customers.read', 'View customer records and history', 'Customers'),
  ('customers.manage', 'Update customer contact information', 'Customers')
ON CONFLICT (permission_key) DO NOTHING;

INSERT INTO public.admin_group_permissions (group_id, permission_id, effect)
SELECT g.id, p.id, 'allow'::public.permission_effect
FROM public.admin_groups g
CROSS JOIN public.admin_permissions p
WHERE g.name = 'Super Admins'
  AND p.permission_key IN ('customers.read', 'customers.manage')
ON CONFLICT (group_id, permission_id) DO NOTHING;
