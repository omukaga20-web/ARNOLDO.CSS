CREATE TABLE IF NOT EXISTS public.login_verification_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  email text NOT NULL,
  identifier_hash text NOT NULL,
  code_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS login_verification_codes_identifier_created_idx
  ON public.login_verification_codes (identifier_hash, created_at DESC);

CREATE INDEX IF NOT EXISTS login_verification_codes_user_created_idx
  ON public.login_verification_codes (user_id, created_at DESC);
