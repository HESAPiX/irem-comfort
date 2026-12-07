# Local-only architecture update — 2026-12-07

## Storage and runtime
- SQLite and all uploaded assets are rooted under `/var/lib/irem-comfort` in production.
- Catalog metadata, PDF library files, private catalog groups/files, appointments, newsletter subscribers, contact leads, CRM records, visitor CRM, conversation history, and AI learning state are persisted by the local Express API.
- Private catalog PDF chunks remain AES-256-GCM encrypted on the local server disk.
- Local backup/restore scripts write/read only the server's local backup directory.

## Removed from runtime
- Removed the Vercel deployment manifest(s) and GitHub/Vercel deployment controls from the admin dashboard.
- Removed GitHub repository/branch fields from runtime settings.
- Removed deployment status polling; the optional video screen is a local presentation only.
- No runtime GitHub API, Vercel API, data synchronization, background data refresh, or GitHub backup is configured.

## Git source-only protection
- `.gitignore` excludes operational uploads, PDFs, catalogs, and settings JSON.
- `scripts/prepare-source-only-git.sh` removes previously tracked operational data from the Git index only after the local data directories exist; it preserves the working files.
- `scripts/migrate-private-catalogs.mjs` is an optional one-time legacy import tool only. It is not called by the application runtime and never writes to the old source.

## Secrets
- Added `npm run setup-local-secrets` to generate a missing local AES key and transfer available SMTP values from the protected server settings snapshot into `.env` without printing secrets.
- Existing admin/session secrets are not overwritten. The legacy private-catalog encryption key is never generated or replaced by this script.

## Validation performed
- TypeScript/TSX transpile syntax check: 158 files passed.
- Node syntax check: all `.mjs` scripts passed.
- SQLite schema migration SQL: both migrations executed successfully against an in-memory SQLite database.
- Full dependency installation and production build were not completed in this environment; run `npm ci`, `npm run lint`, and `npm run build` on the Ubuntu Node 22 server before replacing the live service.
