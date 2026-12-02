-- Customer ratings and feedback for live and E-Dorji demo clothing posts.
BEGIN;

CREATE TABLE IF NOT EXISTS ready_made_reviews (
  id text PRIMARY KEY,
  product_id text NOT NULL,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  feedback text NOT NULL CHECK (char_length(feedback) BETWEEN 3 AND 1000),
  created_at text NOT NULL,
  updated_at text NOT NULL,
  UNIQUE (product_id, user_id)
);
CREATE INDEX IF NOT EXISTS ready_made_reviews_product_idx ON ready_made_reviews(product_id, created_at DESC);

COMMIT;
