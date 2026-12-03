-- E-Dorji PostgreSQL schema. Safe to run repeatedly; it does not remove data.
BEGIN;

CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL,
  phone text NOT NULL,
  city text NOT NULL,
  address text NOT NULL DEFAULT '',
  salt text NOT NULL,
  password_hash text NOT NULL,
  is_admin boolean NOT NULL DEFAULT false,
  is_demo boolean NOT NULL DEFAULT false,
  tailor_suspended boolean NOT NULL DEFAULT false,
  avatar_type text NOT NULL DEFAULT '',
  avatar_path text,
  created_at text NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_uidx ON users (lower(email));
CREATE INDEX IF NOT EXISTS users_phone_lower_idx ON users (lower(phone));

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at bigint NOT NULL,
  created_at text NOT NULL
);
CREATE INDEX IF NOT EXISTS session_expiry_idx ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);

CREATE TABLE IF NOT EXISTS tailor_applications (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  experience integer NOT NULL,
  specialties text NOT NULL,
  workshop text NOT NULL,
  portfolio text NOT NULL DEFAULT '',
  introduction text NOT NULL,
  status text NOT NULL CHECK (status IN ('SUBMITTED','UNDER_REVIEW','APPROVED','REJECTED','NEEDS_INFORMATION')),
  review_message text NOT NULL DEFAULT '',
  internal_note text NOT NULL DEFAULT '',
  submitted_at text NOT NULL,
  reviewed_at text
);
CREATE INDEX IF NOT EXISTS application_status_idx ON tailor_applications(status);
CREATE INDEX IF NOT EXISTS applications_user_submitted_idx ON tailor_applications(user_id, submitted_at DESC);

CREATE TABLE IF NOT EXISTS tailor_profiles (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  shop_name text NOT NULL DEFAULT '',
  biography text NOT NULL DEFAULT '',
  services text NOT NULL DEFAULT '[]',
  portfolio text NOT NULL DEFAULT '[]',
  availability text NOT NULL DEFAULT 'available',
  public boolean NOT NULL DEFAULT false,
  verification text NOT NULL DEFAULT 'pending'
);
CREATE INDEX IF NOT EXISTS tailor_profiles_public_idx ON tailor_profiles(public);

CREATE TABLE IF NOT EXISTS orders (
  id text PRIMARY KEY,
  customer_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tailor_name text NOT NULL,
  garment text NOT NULL,
  fabric_provider text NOT NULL DEFAULT 'own' CHECK (fabric_provider IN ('own', 'tailor')),
  budget integer NOT NULL DEFAULT 0,
  needed_by text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  design text NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'New request',
  created_at text NOT NULL,
  updated_at text NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_customer_idx ON orders(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_tailor_lower_idx ON orders(lower(tailor_name), created_at DESC);
CREATE INDEX IF NOT EXISTS orders_created_idx ON orders(created_at DESC);

CREATE TABLE IF NOT EXISTS saved_tailors (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tailor_name text NOT NULL,
  created_at text NOT NULL,
  PRIMARY KEY(user_id, tailor_name)
);
CREATE INDEX IF NOT EXISTS saved_tailors_created_idx ON saved_tailors(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS measurements (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  values_json text NOT NULL DEFAULT '{}',
  updated_at text NOT NULL
);

CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  preferences_json text NOT NULL DEFAULT '{"inApp":true,"email":false,"sms":false}',
  updated_at text NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  message text NOT NULL,
  created_at text NOT NULL,
  read_at text
);
CREATE INDEX IF NOT EXISTS notifications_user_created_idx ON notifications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS tailor_messages (
  id text PRIMARY KEY,
  customer_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tailor_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message text NOT NULL,
  created_at text NOT NULL
);
CREATE INDEX IF NOT EXISTS tailor_messages_tailor_created_idx ON tailor_messages(tailor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS tailor_messages_customer_created_idx ON tailor_messages(customer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS password_resets (
  email text PRIMARY KEY,
  code_hash text NOT NULL,
  expires_at bigint NOT NULL,
  attempts integer NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS password_resets_email_lower_uidx ON password_resets(lower(email));

CREATE TABLE IF NOT EXISTS audit_logs (
  id text PRIMARY KEY,
  actor_id text REFERENCES users(id),
  action text NOT NULL,
  subject_id text,
  created_at text NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_actor_idx ON audit_logs(actor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS featured_work (
  id text PRIMARY KEY,
  payload text NOT NULL,
  created_at text NOT NULL
);

CREATE TABLE IF NOT EXISTS featured_images (
  item_id text PRIMARY KEY REFERENCES featured_work(id) ON DELETE CASCADE,
  content_type text NOT NULL,
  object_path text
);

CREATE TABLE IF NOT EXISTS ready_made_products (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL,
  category text NOT NULL,
  description text NOT NULL,
  price integer NOT NULL,
  time text NOT NULL,
  image_type text NOT NULL,
  image_path text,
  created_at text NOT NULL,
  updated_at text NOT NULL
);
CREATE INDEX IF NOT EXISTS ready_made_owner_idx ON ready_made_products(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ready_made_created_idx ON ready_made_products(created_at DESC);

CREATE TABLE IF NOT EXISTS app_settings (
  key text PRIMARY KEY,
  value text NOT NULL
);

COMMIT;
