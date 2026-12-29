# Thattagala Ella — Hotel & Restaurant Management System

Monorepo for the villa's management system: one API and database shared by a desktop app (reception, restaurant, kitchen) and a mobile app (owner).
The full design is in [docs/technical-spec.md](docs/technical-spec.md).

**Status:** Phase 1 (foundation) is done: database schema, sign-in, roles, devices, settings, audit log, and desktop and mobile apps that sign in.
Modules from Phase 2 onwards show as "soon" in the apps.

| Path | What it is |
|---|---|
| `apps/api` | NestJS + Prisma REST API with a socket.io gateway, on port **4000** |
| `apps/desktop` | Electron + React app for on-site terminals |
| `apps/mobile` | Expo (React Native) app for the owner |
| `packages/shared` | Roles and the permission matrix, zod schemas, API client and event names, used by all three apps |

## Requirements

- **Node.js 22.13 or newer.** Use the current LTS. Electron 45 and Expo SDK 58 both refuse Node 22.11 and older.
- Docker Desktop, for PostgreSQL.

## First-time setup

```bash
npm install                      # also builds packages/shared
cp .env.example apps/api/.env    # then edit apps/api/.env:
                                 #   JWT_SECRET: a long random string (48+ chars)
                                 #   SEED_OWNER_PASSWORD: the first owner's password
npm run db:up                    # starts Postgres (dev on :5432, tests on :5433)
npm run db:migrate               # applies migrations to the dev database
npm run db:seed                  # creates the owner account + default settings
```

To generate a secret: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`

## Running

```bash
npm run dev:api        # http://localhost:4000/v1  (health: /v1/health)
npm run dev:desktop    # opens the Electron app
npm run dev:mobile     # Expo dev server; scan the QR code with Expo Go, or press "w" for web
```

- **Desktop:** sign in as the seeded owner.
  - The first password sign-in on a terminal registers that terminal as a device.
  - After that, staff with a PIN can use **Switch user**.
  - The API address is under **Server settings** on the sign-in screen (default `http://localhost:4000/v1`, or set `TEV_API_URL`).
- **Mobile:** points at the dev machine's LAN IP on port 4000 automatically when run through Expo.
  - Change the address with "Server address" on the sign-in screen.
  - For the web preview, add `http://localhost:8081` to `CORS_ORIGINS` in `apps/api/.env`.

## Tests and checks

```bash
npm test               # API end-to-end tests against the test database (needs `npm run db:up`)
npm run typecheck      # all workspaces
```

The tests apply migrations to the test database and empty it between tests. They never touch the dev database.

## Environment variables (`apps/api/.env`)

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Dev/production Postgres |
| `TEST_DATABASE_URL` | Throwaway Postgres used by `npm test` |
| `JWT_SECRET` | Signs access tokens (at least 32 characters) |
| `ACCESS_TOKEN_TTL_SECONDS` | Access-token lifetime (default 900) |
| `REFRESH_TOKEN_TTL_DAYS` | Refresh-token lifetime (default 30) |
| `PORT` | API port (default 4000) |
| `CORS_ORIGINS` | Comma-separated browser origins allowed to call the API (the desktop and native mobile apps don't need this) |
| `AUTH_RATE_LIMIT` | Login/PIN attempts per IP per minute (default 10) |
| `SEED_OWNER_USERNAME`, `SEED_OWNER_PASSWORD` | Used once by `npm run db:seed` |

## How it fits together

- **Auth**
  - Short-lived access tokens (JWT, 15 min) plus refresh tokens that are tied to a device and rotated on every use.
  - Reusing an old refresh token revokes the whole chain.
  - Deactivating a user or revoking a device takes effect on the next request.
- **Permissions:** `packages/shared/src/roles.ts` holds the spec §2 matrix. The API enforces it with `@Can(area, action)`, and the apps use the same `can()` to decide which screens to show.
- **Desktop security**
  - Tokens live only in Electron's main process.
  - The refresh token is stored encrypted with the OS keychain (`safeStorage`).
  - The page code never sees any token: it calls the API through IPC.
- **Retries:** every change request carries an `Idempotency-Key`. A replayed request returns the stored response instead of running twice. This is the base for the offline outbox in Phase 7.
- **Sync groundwork:** every synced table has a `change_no` column that a database trigger bumps on update.
- **Double-booking guard:** a PostgreSQL exclusion constraint on `reservation_rooms` rejects overlapping stays for the same room.
- **Audit log:** admin changes are written to `audit_log` in the same transaction as the change, with secrets removed.
- **Real time:** clients connect to `/v1/ws` with their access token and receive `event` messages (spec §5).

## Working on the database

Edit `apps/api/prisma/schema.prisma`, then run `npx prisma migrate dev --name <change>` in `apps/api`.
The first migration contains hand-written SQL that Prisma can't express (marked at its top and bottom): the `btree_gist` extension, the generated `stay` range, the exclusion constraint, CHECK constraints, and the `change_no` sequence and trigger.
New synced tables need a `changeNo BigInt @default(dbgenerated("next_change_no()"))` column and a `CREATE TRIGGER … bump_change_no()` line in their migration.
