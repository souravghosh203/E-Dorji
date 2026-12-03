# E-Dorji Supabase + Render setup

This guide migrates the existing E-Dorji backend from local SQLite to Supabase PostgreSQL and private Supabase Storage. Render will host the existing Node server and Vite build. The original SQLite file is opened read-only by the importer and is never deleted or edited.

## Important limits before you start

- Render's free web service can sleep after inactivity. The first request after sleep can take time to respond. Its filesystem is not permanent, so this setup stores database records and uploaded photos in Supabase rather than on Render.
- Supabase Free currently includes 500 MB of PostgreSQL and 1 GB of Storage. Free projects can pause after a week of low activity and do not receive automatic database backups. Export the database periodically and keep copies of important images elsewhere. Check the current [Supabase pricing](https://supabase.com/pricing), [pause policy](https://supabase.com/docs/guides/platform/free-project-pausing), and [backup guide](https://supabase.com/docs/guides/platform/backups).
- Do not use this free configuration for important customer data without a backup and recovery plan. Render's current free plan details are at [render.com/docs/free](https://render.com/docs/free).
- Production quick-demo endpoints are disabled in `render.yaml`. This prevents public quick access to the real administrator account. Local development demo behavior remains available only when enabled locally.
- Never put a Supabase service-role secret in frontend code, a `VITE_` variable, GitHub, screenshots, or this chat.

## What you need

- This project folder and its `data/e-dorji.sqlite` file.
- The Supabase project you created.
- A Render account connected to your GitHub repository.
- Your administrator email and a strong password. If your SQLite file already contains the admin user, use that user's existing email and password so the migration preserves its credentials; startup will not reset an existing password.

## Stage 1: Keep a private copy of the SQLite source

Open PowerShell in the project folder and check the database exists:

```powershell
Test-Path .\data\e-dorji.sqlite
```

If it prints `True`, make a backup outside the repository:

```powershell
Copy-Item .\data\e-dorji.sqlite "$env:USERPROFILE\Desktop\e-dorji-backup.sqlite"
```

Do not upload either database copy to GitHub or send it here. The importer reads the repository copy in read-only mode. Keep the Desktop backup until you have tested logins and images on Render.

## Stage 2: Apply the PostgreSQL schema in Supabase

1. Sign in to [Supabase](https://supabase.com/dashboard) and open your E-Dorji project.
2. In the left sidebar, open **SQL Editor**.
3. Click **New query**.
4. In VS Code, open `migrations/001_initial_schema.sql`, select all, and copy it.
5. Paste the full SQL into the Supabase editor and click **Run**.
6. Repeat steps 4–5 with `migrations/003_order_fabric_provider.sql` and `migrations/004_tailor_messages.sql` to update existing orders and add the tailor inbox.
7. Confirm the editor reports success. The schema files create/update the app tables and indexes, including object-path columns for private uploaded images. They do not copy your SQLite data yet.

You can rerun the schema file safely; it uses `CREATE TABLE/INDEX IF NOT EXISTS` and does not delete records.

## Stage 3: Get Supabase connection details privately

### PostgreSQL connection string

1. In the Supabase project, open **Project Settings → Database** (some dashboard versions show **Connect** at the top of the project).
2. Find **Connection string** and choose **Transaction pooler**.
3. Copy the URI. It starts with `postgresql://` and includes the pooler hostname and port, usually `6543`.
4. Keep it private. The URI contains the database password. If the password contains special characters, use the URI as Supabase presents it; do not post it in chat.

The app uses PostgreSQL SSL. `DATABASE_SSL=require` is shown in the local example; Render's code also defaults to SSL.

### Server-only Storage key

1. Open **Project Settings → API** or **API Keys**.
2. Copy the server-only **service_role** key (or the server-side secret key option shown in your Supabase dashboard). It bypasses Storage access rules, so treat it like an administrator password.
3. Copy the **Project URL**, typically `https://PROJECT_REF.supabase.co`.

These values go only into your local `.env` and Render's environment settings. Don’t add `VITE_` to these variable names.

## Stage 4: Configure local migration environment

1. In the project folder, copy the example file:

   ```powershell
   Copy-Item .env.example .env
   ```

2. Open `.env` in VS Code. Fill in `DATABASE_URL` with the transaction-pooler URI, `SUPABASE_URL` with the project URL, and `SUPABASE_SERVICE_ROLE_KEY` with the private server key.
3. Set `E_DORJI_ADMIN_EMAIL` to the email of the existing migrated admin. Set `E_DORJI_ADMIN_PASSWORD` to a strong value. For an already migrated admin this value is only used if the configured admin email has no account; it will not change an existing account's password.
4. Save `.env`. This file is ignored by Git; do not commit it or share its contents.

For password reset on the public site, the existing app needs an email-delivery service. The current server accepts a mailer webhook through `E_DORJI_MAILER_URL` and `E_DORJI_MAILER_TOKEN`. Add those values to local `.env` and later to Render if you have a compatible mailer endpoint. Without them, production deliberately does not display reset codes in the browser and returns a delivery-not-configured response.

The supported variables are listed in `.env.example`. `SUPABASE_STORAGE_BUCKET` can remain `e-dorji-media`.

## Stage 5: Create the private image bucket

In a VS Code terminal at the project folder, install the project dependencies and create the bucket:

```powershell
npm ci
npm run setup:storage
```

The script creates a **private** bucket named `e-dorji-media`, limited to JPG, PNG, and WebP images up to 3 MB. It safely accepts an already-created bucket. Image API routes use the server-only key to fetch and serve files, so browsers never receive the key.

If you need to check the bucket later, use:

```powershell
npm run setup:storage -- --check
```

## Stage 6: Preview and run the one-time data migration

First run the dry-run. It verifies the SQLite integrity, required tables and columns, PostgreSQL connection, and bucket, then prints row counts only. It does not insert rows or upload images:

```powershell
npm run migrate:sqlite
```

Review the table counts. They are compared with the actual source file; they are not fixed expectations. If you see missing tables, failed integrity, or a connection error, stop and share the error text after removing any URLs, keys, emails, or private data.

When the dry-run is clean, apply the migration:

```powershell
npm run migrate:sqlite -- --apply
```

At the prompt, type exactly `MIGRATE` and press Enter. The importer:

- Copies the 15 tables in foreign-key-safe order.
- Preserves IDs, names, email, password salts and hashes, sessions, flags, JSON text, statuses, dates, and relationships.
- Uploads any SQLite image BLOBs to private Storage and saves only object paths in PostgreSQL.
- Uses `ON CONFLICT DO NOTHING`, so rerunning does not overwrite newer destination rows.
- Reports per-table source and destination counts and checks the imported keys and foreign-key relationships.

The importer does not modify or delete the SQLite source. Keep the original until the live checks pass. If it reports an error, do not repeatedly run `--apply`; first inspect the error and counts. Image uploads that succeeded before a database failure may leave harmless unused objects in the bucket.

## Stage 7: Run local checks

Run the local tests and frontend production build:

```powershell
npm test
npm run build
```

The backend requires valid Supabase environment variables and a migrated schema. To run it locally after the migration:

```powershell
npm start
```

Open `http://localhost:5173/api/health`. A working response includes `"database":"connected"` and `"storage":"connected"`. Then use this manual test list:

1. Register a new customer and confirm duplicate registration is rejected.
2. Sign in as a migrated customer with the same password used before migration.
3. Sign in as the migrated administrator and open the admin dashboard.
4. Refresh after login; confirm the session remains. Log out and confirm the session ends.
5. Test password reset after configuring a mailer webhook. Local development without a mailer displays a demo reset code; production does not expose codes in the page.
6. Create and view a customer order; test the tailor and admin status workflows.
7. Submit a tailor application, review it as admin, approve it, then open and update the tailor profile.
8. Test notifications, notification preferences, saved tailors, measurements, and account profile editing.
9. Upload and view an avatar, an admin featured-work image, and a tailor ready-made product image. Delete/replace them and confirm the old object is removed.
10. Confirm public featured-work and ready-made catalog images load while their Storage bucket remains private.
11. In production, confirm quick-demo cards are hidden and `/api/demo/admin` does not grant access.
12. Compare importer row counts and verify no PostgreSQL foreign-key errors are reported.

Local signup and login use the same hosted Supabase database once `.env` is configured.

## Stage 8: Configure Render (do this only after the local checks)

1. Push the reviewed project changes to the GitHub repository when you are ready. **Codex has not pushed or deployed these changes.**
2. In Render, select **New → Blueprint** and choose the connected E-Dorji GitHub repository. Render reads the updated `render.yaml` and prepares a Docker web service.
3. Before creating the service, provide these values when Render asks for unsynced environment values:

   | Variable | Value |
   | --- | --- |
   | `DATABASE_URL` | Supabase transaction-pooler URI |
   | `SUPABASE_URL` | Supabase project URL |
   | `SUPABASE_SERVICE_ROLE_KEY` | Private server key |
   | `E_DORJI_ADMIN_EMAIL` | Existing admin email from the migrated database |
   | `E_DORJI_ADMIN_PASSWORD` | Strong password; existing migrated password is preserved |

   The Blueprint sets `NODE_ENV=production`, `E_DORJI_ADMIN_NAME=Amrito Ghosh`, `SUPABASE_STORAGE_BUCKET=e-dorji-media`, and `E_DORJI_ENABLE_DEMO_ACCOUNTS=false`. Do not turn public admin demo access on for a site that contains real data.

4. Create the Blueprint. Wait for the Docker build and deploy to finish. Check Render logs for a successful start; do not share screenshots that show environment values.
5. Open `https://YOUR-SERVICE.onrender.com/api/health`. It should report the database and Storage as connected.
6. Open the site. Test the migrated admin and customer logins, session refresh, logout, registration, password reset, order operations, application review, notifications, and image upload/display.
7. Upload a test image, then use Render to restart the service. Confirm the image and login still work; they are stored in Supabase and should survive the restart.

## Environment variable checklist

The updated Render Blueprint expects:

- `DATABASE_URL` — Supabase transaction-pooler URI; secret.
- `SUPABASE_URL` — project URL.
- `SUPABASE_SERVICE_ROLE_KEY` — server-only secret.
- `SUPABASE_STORAGE_BUCKET` — `e-dorji-media`.
- `E_DORJI_ADMIN_NAME` — `Amrito Ghosh`.
- `E_DORJI_ADMIN_EMAIL` — existing admin email.
- `E_DORJI_ADMIN_PASSWORD` — required bootstrap value; does not reset an existing admin.
- `E_DORJI_ENABLE_DEMO_ACCOUNTS` — `false` in production.
- `NODE_ENV` — `production`.

Optional password-reset delivery:

- `E_DORJI_MAILER_URL` — your server-side mailer webhook URL.
- `E_DORJI_MAILER_TOKEN` — private bearer token for that webhook.

Do not add `E_DORJI_DB_PATH` on Render. SQLite is used only by the one-time importer and local backup tooling after this migration.

## If something fails

- **Database connection refused:** confirm you copied the Transaction pooler URI, its port, and database password correctly. Re-enter it in `.env` or Render without sharing it.
- **Storage bucket unavailable:** run `npm run setup:storage` locally with the correct URL and server-only key, then re-run `npm run setup:storage -- --check`.
- **Health says database/storage connected, but login fails:** check the admin email matches the migrated admin. The original password hash is preserved, so try the original password. The Render environment password does not reset it.
- **A customer image is missing:** confirm the importer completed and that the expected private bucket is present. Keep the SQLite backup; do not remove it while investigating.
- **The service is slow to open:** the Render free service may have been sleeping. Wait for its first request to wake it.

## Manual integration checks not possible before credentials

Without your Supabase project connection string and service key configured locally, PostgreSQL/Storage migration and live auth tests cannot be run from this workspace. Do not send those secrets in chat. Run the dry-run and integration checks above on your machine; report only the error message with secret values removed if you want help debugging.
