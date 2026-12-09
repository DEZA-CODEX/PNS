-- Idempotent follow-up migration for already-provisioned databases:
-- 1. Deactivates legacy bundled hero image rows whose files do not exist in public/asset-images/
-- 2. Seeds verified bundled hero, vajra room, and previously unseeded room/dining asset rows
-- 3. Hardens admin_touch_updated_at() with fixed search_path
-- 4. Adds missing updated_at triggers, defaults, constraints, and FK/query indexes

UPDATE public.managed_images
   SET is_active = false,
       selected_hero_background = false,
       selected_hero_container = false
 WHERE source_type = 'bundled'
   AND legacy_id IN (
     'hero:hero_background/screenshot 2026-10-15 183625.png',
     'hero:hero_background/screenshot 2026-10-15 183636.png',
     'hero:hero_background/screenshot 2026-10-15 184654.png',
     'hero:hero_background/image.png',
     'hero:hero_container/screenshot 2026-10-15 183541.png',
     'hero:hero_container/screenshot 2026-10-15 183607.png',
     'hero:hero_container/screenshot 2026-10-15 183636.png',
     'hero:hero_container/screenshot 2026-10-15 183710.png',
     'hero:hero_container/screenshot 2026-10-15 183721.png',
     'hero:hero_container/screenshot 2026-10-15 184725.png',
     'hero:hero_container/screenshot 2026-10-15 184740.png',
     'hero:hero_container/image.webp'
   );

INSERT INTO public.managed_images (
  category_type, category_id, source_type, public_url, storage_path,
  display_location, display_order, is_active, legacy_id,
  selected_homepage, selected_rooms_page, selected_gallery
) VALUES
  ('room', 'vajra', 'bundled', '/asset-images/rooms/vajra/room-premier.jpg', 'asset-images/rooms/vajra/room-premier.jpg', 'gallery', 1, true, 'vajra:vajra/room-premier.jpg', true, true, true),
  ('room', 'vajra', 'bundled', '/asset-images/rooms/vajra/room-suite.jpg', 'asset-images/rooms/vajra/room-suite.jpg', 'gallery', 2, true, 'vajra:vajra/room-suite.jpg', true, true, true),
  ('room', 'vajra', 'bundled', '/asset-images/rooms/vajra/room-deluxe.jpg', 'asset-images/rooms/vajra/room-deluxe.jpg', 'gallery', 3, true, 'vajra:vajra/room-deluxe.jpg', true, true, true),
  ('room', 'arohana', 'bundled', '/asset-images/rooms/arohana/room-deluxe.jpg', 'asset-images/rooms/arohana/room-deluxe.jpg', 'gallery', 5, true, 'arohana:arohana/room-deluxe.jpg', true, true, true)
ON CONFLICT (legacy_id) DO NOTHING;

INSERT INTO public.managed_images (
  category_type, category_id, source_type, public_url, storage_path,
  display_location, display_order, is_active, legacy_id,
  selected_homepage, selected_dining_page, selected_dining_hero,
  selected_about_page, selected_gallery
) VALUES
  ('dining', 'clinq', 'bundled', '/asset-images/dining/clinq/Screenshot 2026-10-15 183457.webp', 'asset-images/dining/clinq/Screenshot 2026-10-15 183457.webp', 'gallery', 2, true, 'clinq:clinq/screenshot 2026-10-15 183457.webp', false, true, false, false, true),
  ('dining', 'clinq', 'bundled', '/asset-images/dining/clinq/Screenshot 2026-10-15 183541.webp', 'asset-images/dining/clinq/Screenshot 2026-10-15 183541.webp', 'gallery', 3, true, 'clinq:clinq/screenshot 2026-10-15 183541.webp', false, true, false, false, true),
  ('dining', 'cloud9', 'bundled', '/asset-images/dining/cloud9/Screenshot 2026-10-15 184841.webp', 'asset-images/dining/cloud9/Screenshot 2026-10-15 184841.webp', 'gallery', 2, true, 'cloud9:cloud9/screenshot 2026-10-15 184841.webp', false, true, false, false, true),
  ('dining', 'cloud9', 'bundled', '/asset-images/dining/cloud9/Screenshot 2026-10-15 184906.webp', 'asset-images/dining/cloud9/Screenshot 2026-10-15 184906.webp', 'gallery', 3, true, 'cloud9:cloud9/screenshot 2026-10-15 184906.webp', false, true, false, false, true),
  ('dining', 'vrindavan', 'bundled', '/asset-images/dining/vrindavan/Screenshot 2026-10-15 183721.webp', 'asset-images/dining/vrindavan/Screenshot 2026-10-15 183721.webp', 'gallery', 2, true, 'vrindavan:vrindavan/screenshot 2026-10-15 183721.webp', false, true, false, false, true),
  ('dining', 'vrindavan', 'bundled', '/asset-images/dining/vrindavan/Screenshot 2026-10-15 183740.webp', 'asset-images/dining/vrindavan/Screenshot 2026-10-15 183740.webp', 'gallery', 3, true, 'vrindavan:vrindavan/screenshot 2026-10-15 183740.webp', false, true, false, false, true),
  ('dining', 'vrindavan', 'bundled', '/asset-images/dining/vrindavan/Screenshot 2026-10-15 183801.webp', 'asset-images/dining/vrindavan/Screenshot 2026-10-15 183801.webp', 'gallery', 4, true, 'vrindavan:vrindavan/screenshot 2026-10-15 183801.webp', false, true, false, false, true),
  ('dining', 'vrindavan', 'bundled', '/asset-images/dining/vrindavan/Screenshot 2026-10-15 183828.webp', 'asset-images/dining/vrindavan/Screenshot 2026-10-15 183828.webp', 'gallery', 5, true, 'vrindavan:vrindavan/screenshot 2026-10-15 183828.webp', false, true, false, false, true)
ON CONFLICT (legacy_id) DO NOTHING;

INSERT INTO public.managed_images (
  category_type, category_id, source_type, public_url, storage_path,
  display_location, display_order, is_active, legacy_id,
  selected_hero_container
) VALUES
  ('hero', 'hero_container', 'bundled', '/asset-images/hero-container-img/Screenshot 2026-10-15 185103.webp', 'asset-images/hero-container-img/Screenshot 2026-10-15 185103.webp', 'hero_container', 1, true, 'hero:hero_container/screenshot 2026-10-15 185103.webp', true),
  ('hero', 'hero_container', 'bundled', '/asset-images/hero-container-img/Screenshot 2026-10-15 185155.webp', 'asset-images/hero-container-img/Screenshot 2026-10-15 185155.webp', 'hero_container', 2, true, 'hero:hero_container/screenshot 2026-10-15 185155.webp', true),
  ('hero', 'hero_container', 'bundled', '/asset-images/hero-container-img/Screenshot 2026-10-15 185245.webp', 'asset-images/hero-container-img/Screenshot 2026-10-15 185245.webp', 'hero_container', 3, true, 'hero:hero_container/screenshot 2026-10-15 185245.webp', true),
  ('hero', 'hero_container', 'bundled', '/asset-images/hero-container-img/Screenshot 2026-10-15 185305.webp', 'asset-images/hero-container-img/Screenshot 2026-10-15 185305.webp', 'hero_container', 4, true, 'hero:hero_container/screenshot 2026-10-15 185305.webp', true),
  ('hero', 'hero_container', 'bundled', '/asset-images/hero-container-img/Screenshot 2026-10-15 185401.webp', 'asset-images/hero-container-img/Screenshot 2026-10-15 185401.webp', 'hero_container', 5, true, 'hero:hero_container/screenshot 2026-10-15 185401.webp', true)
ON CONFLICT (legacy_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.admin_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

ALTER TABLE IF EXISTS public.background_jobs
  ALTER COLUMN id SET DEFAULT gen_random_uuid();

DROP INDEX IF EXISTS public.super_admins_email_idx;
DROP INDEX IF EXISTS public.admin_sessions_token_hash_idx;

CREATE INDEX IF NOT EXISTS admin_users_role_id_idx ON public.admin_users (role_id);
CREATE INDEX IF NOT EXISTS admin_sessions_user_id_idx ON public.admin_sessions (user_id);
CREATE INDEX IF NOT EXISTS admin_audit_events_actor_user_id_idx ON public.admin_audit_events (actor_user_id);
CREATE INDEX IF NOT EXISTS managed_images_created_by_idx ON public.managed_images (created_by);
CREATE INDEX IF NOT EXISTS background_jobs_actor_user_id_idx ON public.background_jobs (actor_user_id);
CREATE INDEX IF NOT EXISTS background_jobs_dispatch_scan_idx
  ON public.background_jobs (created_at)
  WHERE (status = 'pending' AND dispatched_at IS NULL)
     OR (status = 'queued' AND started_at IS NULL);

CREATE INDEX IF NOT EXISTS pns_booking_rooms_room_type_id_idx ON public.pns_booking_rooms (room_type_id);
CREATE INDEX IF NOT EXISTS pns_booking_rooms_rate_plan_id_idx ON public.pns_booking_rooms (rate_plan_id);
CREATE INDEX IF NOT EXISTS pns_booking_holds_booking_id_idx ON public.pns_booking_holds (booking_id);
CREATE INDEX IF NOT EXISTS pns_room_images_room_id_idx ON public.pns_room_images (room_id);
CREATE INDEX IF NOT EXISTS pns_room_type_specs_spec_id_idx ON public.pns_room_type_specifications (specification_id);
CREATE INDEX IF NOT EXISTS pns_room_type_amenities_amenity_id_idx ON public.pns_room_type_amenities (amenity_id);
CREATE INDEX IF NOT EXISTS pns_banquet_hall_specs_spec_id_idx ON public.pns_banquet_hall_specifications (specification_id);
CREATE INDEX IF NOT EXISTS pns_banquet_rate_plans_package_id_idx ON public.pns_banquet_rate_plans (package_id);
CREATE INDEX IF NOT EXISTS pns_banquet_reservations_booking_id_idx ON public.pns_banquet_reservations (booking_id);
CREATE INDEX IF NOT EXISTS pns_banquet_reservations_rate_plan_id_idx ON public.pns_banquet_reservations (rate_plan_id);

DO $$
DECLARE
  tbl text;
  trig text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'super_admins',
    'pns_room_types',
    'pns_rooms',
    'pns_room_specifications',
    'pns_room_type_specifications',
    'pns_room_amenities',
    'pns_room_images',
    'pns_room_rate_plans',
    'pns_room_daily_rates',
    'pns_customers',
    'pns_bookings',
    'pns_room_reservations',
    'pns_booking_holds',
    'pns_banquet_halls',
    'pns_banquet_specifications',
    'pns_banquet_hall_specifications',
    'pns_banquet_packages',
    'pns_banquet_rate_plans',
    'pns_banquet_images',
    'pns_banquet_reservations'
  ]
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      trig := tbl || '_touch_updated_at';
      IF NOT EXISTS (
        SELECT 1 FROM pg_trigger
        WHERE tgname = trig AND tgrelid = to_regclass('public.' || tbl)
      ) THEN
        EXECUTE format(
          'CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.admin_touch_updated_at()',
          trig,
          tbl
        );
      END IF;
    END IF;
  END LOOP;

  IF to_regclass('public.pns_banquet_reservations') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pns_banquet_reservations_range_covers_event_chk'
      AND conrelid = 'public.pns_banquet_reservations'::regclass
  ) THEN
    ALTER TABLE public.pns_banquet_reservations
      ADD CONSTRAINT pns_banquet_reservations_range_covers_event_chk
      CHECK (reserved_during @> tstzrange(event_start_at, event_end_at, '[)')) NOT VALID;
  END IF;

  IF to_regclass('public.pns_banquet_halls') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pns_banquet_halls_facilities_array_chk'
      AND conrelid = 'public.pns_banquet_halls'::regclass
  ) THEN
    ALTER TABLE public.pns_banquet_halls
      ADD CONSTRAINT pns_banquet_halls_facilities_array_chk
      CHECK (jsonb_typeof(facilities) = 'array') NOT VALID;
  END IF;

  IF to_regclass('public.pns_banquet_packages') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pns_banquet_packages_services_array_chk'
      AND conrelid = 'public.pns_banquet_packages'::regclass
  ) THEN
    ALTER TABLE public.pns_banquet_packages
      ADD CONSTRAINT pns_banquet_packages_services_array_chk
      CHECK (jsonb_typeof(included_services) = 'array') NOT VALID;
  END IF;
END;
$$;
