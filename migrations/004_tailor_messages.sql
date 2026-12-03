-- Customer-to-tailor direct messages and tailor inbox.
BEGIN;

CREATE TABLE IF NOT EXISTS tailor_messages (
  id text PRIMARY KEY,
  customer_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tailor_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message text NOT NULL,
  created_at text NOT NULL
);
CREATE INDEX IF NOT EXISTS tailor_messages_tailor_created_idx ON tailor_messages(tailor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS tailor_messages_customer_created_idx ON tailor_messages(customer_id, created_at DESC);

COMMIT;
