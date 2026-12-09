-- ============================================================
--  KH Therapy – Site Settings & Visit Type Feature Toggles
--  Stores configurable feature flags such as enabled visit types
--  Default: clinic = false (hidden), home = true, online = true
-- ============================================================

CREATE TABLE IF NOT EXISTS public.site_settings (
  setting_key VARCHAR(100) PRIMARY KEY,
  setting_value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by VARCHAR(255)
);

COMMENT ON TABLE public.site_settings IS 'Application-wide configurable feature flags and settings managed via Admin Console';

-- Enable Row Level Security
ALTER TABLE public.site_settings ENABLE ROW LEVEL SECURITY;

-- Allow public read access so the booking & services UI can check enabled features
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'site_settings'
      AND policyname = 'Allow public read access to site_settings'
  ) THEN
    CREATE POLICY "Allow public read access to site_settings"
      ON public.site_settings
      FOR SELECT
      USING (true);
  END IF;
END $$;

-- Grant SELECT to anon and authenticated roles (writes are handled by service role / Netlify functions)
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON public.site_settings TO anon, authenticated;

-- Seed default visit type toggles (Clinic disabled by default, Home & Online enabled)
INSERT INTO public.site_settings (setting_key, setting_value, updated_by)
VALUES (
  'visit_types',
  '{"clinic": false, "home": true, "online": true}'::jsonb,
  'system_migration'
)
ON CONFLICT (setting_key) DO NOTHING;
