-- Record whether the customer or tailor will provide the order fabric.
BEGIN;

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS fabric_provider text NOT NULL DEFAULT 'own';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'orders_fabric_provider_check'
      AND conrelid = 'orders'::regclass
  ) THEN
    ALTER TABLE orders
      ADD CONSTRAINT orders_fabric_provider_check
      CHECK (fabric_provider IN ('own', 'tailor'));
  END IF;
END $$;

COMMIT;
