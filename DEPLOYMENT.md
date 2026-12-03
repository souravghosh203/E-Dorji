# E-Dorji deployment

The production architecture uses Render for the Node/Vite application and Supabase PostgreSQL plus private Supabase Storage for persistent data and uploaded images. Do not deploy the old SQLite-backed build to Render's ephemeral filesystem for real user persistence.

Follow [MIGRATION_GUIDE.md](./MIGRATION_GUIDE.md) for the full beginner walkthrough: applying the database schema, creating the private image bucket, dry-running and applying the local SQLite migration, setting Render environment variables, and verifying login and images.

Important project files:

- `migrations/001_initial_schema.sql` — repeatable PostgreSQL schema setup.
- `migrations/003_order_fabric_provider.sql` — adds fabric provider to an existing orders table.
- `migrations/004_tailor_messages.sql` — adds customer-to-tailor direct messages.
- `scripts/migrate-sqlite-to-postgres.js` — read-only dry run by default; requires `--apply` and typing `MIGRATE` to write data.
- `scripts/setup-storage.js` — creates/checks the private Storage bucket.
- `.env.example` — placeholder-only local environment template.
- `render.yaml` — Docker Render Blueprint; production demo access is disabled.

Never commit `.env`, SQLite database files, database URLs, or Supabase server keys. No production deployment or Git push is performed by the migration scripts.
