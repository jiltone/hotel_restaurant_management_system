# Thattagala Ella — Hotel & Restaurant Management System

Monorepo for the villa's management system: one API and database shared by a desktop app (reception, restaurant, kitchen) and a mobile app (owner).
The full design is in [docs/technical-spec.md](docs/technical-spec.md).

**Status:**
- **Phase 1 (foundation) — done:** database schema, sign-in, roles, devices, settings, audit log, and desktop and mobile apps that sign in.
- **Phase 2 (rooms & reservations) — done:** room types, rooms, rate plans, guests, availability, calendar, reservations (book, assign room, check-in, check-out, cancel, no-show), folios with charges, voids and payments (including foreign currency), invoices, housekeeping status and tasks, and the night audit.
- **Phase 3 (restaurant POS) — done:** menu with modifiers and sold-out, tables, dine-in, takeaway and room-service orders, kitchen tickets (KOT) and kitchen display, KOT and receipt printing, and bills (split, merge, discount, pay, charge to room, void).
- **Phase 4 (inventory) — done:** stock items with weighted average cost, suppliers, recipes per menu item, automatic stock deduction from kitchen tickets, wastage / housekeeping use / cash purchases / adjustments, purchase orders with partial receiving, stock counts with a tolerance, and low-stock alerts.
- **Phase 5 (staff) — done:** staff records with pay and a time-clock PIN, weekly rota, PIN time clock, attendance with manager corrections, a monthly payroll summary with service-charge shares, and housekeeping tasks you can add, assign and track.
- Modules from Phase 6 onwards show as "soon" in the apps.

### Phase 2 in the desktop app
1. An owner or manager sets up **Admin → Room setup**: room types (with a base rate), rooms, and optional rate plans for seasons and meal plans.
2. Reception uses the **Front office** pages:
   - **Front desk:** today's arrivals, departures, room board and in-house guests.
   - **Calendar:** rooms × dates. Click an empty cell to book that room.
   - **New reservation:** dates → available rooms and rates → guest → details.
   - **Reservation:** assign a room, then check in (the room must be clean or inspected). The page has the folio: add charges, record payments.
   - **Check out:** shows the final bill first, then takes payment, frees the room, marks it dirty and creates a cleaning task.
   - **Guests**, **Housekeeping**.
3. Room nights, plus service charge, SSCL and VAT from **Settings**, are posted automatically by the **night audit**. It runs after `night_audit_time`, catches up missed nights, and never posts a night twice. It also runs at check-out, and from **Room setup → Run night audit now**.
4. Only owners and managers can void charges, record refunds, or check a guest out with a balance due. Every one of these actions goes in the audit log.

### Phase 3 in the desktop app
1. An owner or manager sets up **Admin → Menu & tables**: categories, items (price, kitchen station, tax-inclusive or not, modifiers, photo) and tables by area. Photos are shrunk to 640 px JPEG on the PC before upload and shown on the order screen's item tiles.
2. Waiters and reception use **Restaurant → Tables & orders**:
   - Click a free table to seat guests, or start a takeaway or a room-service order for an in-house guest.
   - Add items (with options and notes), then **Send to kitchen**. This creates one ticket per kitchen station.
   - Move an order to another table, void a line (a manager is needed once it was sent), or cancel the order.
   - **Bill:** the whole order, a split by item, or several orders merged. Apply a discount (over the limit in Settings needs a manager), then take payment (cash with change, card, foreign currency) or **charge to room**. That adds a restaurant charge to the guest's folio.
3. The kitchen uses **Restaurant → Kitchen display**: tickets turn amber after 10 minutes and red after 20. Use Start → Ready, and the floor marks them Served. Kitchen staff can mark items sold out.
4. **Restaurant → Bills** lists the day's bills with totals for paid, charged to rooms and unpaid. Voiding a bill or refunding it needs a manager. Voiding a bill that was charged to a room also removes the folio charge.
5. **Printing:** set it up per terminal with the **Printers** button on Tables & orders or the Kitchen display. Choose a receipt printer and a KOT printer, and the paper width (80 or 58 mm). If no printer is chosen, the Windows print dialog opens instead. Switch on **Auto-print new KOTs** on one terminal only, normally the kitchen PC; otherwise each ticket prints more than once.

### Phase 4 in the desktop app
The **Inventory** group is for owners, managers and the inventory role. Kitchen staff can see it but not change it.
1. **Suppliers** come first, then **Stock → New item**. Each item has a name, a category (kitchen, bar, housekeeping or maintenance), a unit (kg, l, pcs…), a reorder level, a usual supplier, and optional opening stock with its cost. The unit is fixed once stock has moved.
2. **Recipes:** list what one portion of each dish uses, in each item's unit (e.g. 0.2 kg rice). The page shows the food cost and the cost % of the price.
3. **Automatic deduction:** stock for a recipe is taken out when the kitchen **starts** a ticket, or at its next step if Start was skipped. It is taken once per line, even if two screens press Start together. If a dish is voided after cooking started, its stock stays used and is filed as wastage. A dish voided before cooking uses nothing.
4. **Stock → an item:** record wastage, housekeeping use, goods bought without a PO (e.g. cash at the market, with the price), or an adjustment. Wastage and adjustments need a reason. The item's history lists every movement and where it came from.
5. **Purchase orders:** create a draft (it can add the supplier's low items for you), then **Mark as ordered**. **Receive delivery** takes what actually arrived at the invoice price, and deliveries can come in parts. You can cancel an order before anything arrives, or close it short after a partial delivery.
6. **Stock counts → New count:** enter what is on the shelf. System quantities are hidden unless you choose to show them, and items left blank are not counted. Posting sets each counted item to the counted quantity with an adjustment. Lines further off than **Settings → Stock count tolerance %** (default 2%) are flagged, and the count keeps the difference in quantity and value.
7. **Low stock:** an item at or below its reorder level is highlighted on Stock, counted on Home, and sent as a `stock.below_reorder` event. Push notifications to the owner's phone come in Phase 6.
8. The stock ledger (`stock_movements`) is append-only: the database refuses edits and deletes. Mistakes are corrected with a new adjustment. On-hand may go negative if the kitchen uses stock that was never booked in; the next count fixes it.

### Phase 5 in the desktop app
The **Staff** group. Owners and managers see everyone; other roles see only their own shifts and hours (their login must be linked to a staff record under Admin → Users).
1. **Staff:** add each person with their position, joined date and pay (monthly salary or hourly rate), and give them a **time-clock PIN** of 4–6 digits. People without an app login can still clock in. **Archive** someone who has left; their records stay.
2. **Time clock:** leave it open on a shared terminal. Staff tap their name and type their PIN; the same steps clock them in or out. After 5 wrong PINs in 10 minutes that person is locked out for a while. A clock-in older than 16 hours is shown as "never clocked out", and a manager has to fix it before that person can clock in again.
3. **Rota:** a week per page. Click a day to add a shift, or click a shift to change or delete it. A shift that ends at or before its start time runs into the next morning. **Copy last week** copies the previous week's shifts and skips any that clash. One person can't have two shifts at the same time.
4. **Attendance:** records for any date range, with hours, the planned shift, lateness (more than 5 minutes after the shift start) and forgotten clock-outs. Managers can correct a record or add a missed one. Every change needs a reason, is stored with the record, and goes in the audit log. Records for one person can't overlap.
5. **Payroll:** pick a month to see, per person: days worked, hours, overtime (beyond **Settings → Overtime after**, 8 h a day by default), scheduled hours and late starts. It also shows each person's share of the month's service charge, from room folios and paid restaurant bills, split by days worked. **Export CSV** for the accountant. Records still open are flagged so you can fix them first. The app doesn't work out pay itself.
6. **Housekeeping:** check-out cleans still appear when guests leave. **Create stay-over tasks** adds one service task per occupied room for today; running it twice does nothing. **New task** adds a deep clean or repair for any room. A repair marks the room out of order until it is fixed. Tasks can be assigned to a person and filtered by who they belong to.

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

## Desktop installer and updates

```bash
npm run dist -w @tev/desktop     # builds apps/desktop/release/Thattagala-Ella-Setup-<version>.exe
```

- **Install:** run the setup .exe on each reception, restaurant or kitchen PC. It adds Desktop and Start-menu shortcuts.
  - On the first sign-in screen, open **Server** and enter the API server's address (e.g. `http://192.168.1.10:4000/v1`).
  - The installer isn't code-signed, so Windows SmartScreen may say "Windows protected your PC". Choose **More info → Run anyway**.
- **Updates come from GitHub Releases.**
  - The installed app checks for a new release a few seconds after it starts, and again every 4 hours.
  - It downloads the update in the background, then shows **Update ready → Restart now**.
  - If staff pick **Later**, the update installs the next time the app closes.
  - The sidebar foot shows the version, with a **Check for updates** link.
- **To publish a new version:**
  1. Raise `"version"` in `apps/desktop/package.json` (e.g. `0.4.0` → `0.4.1`) and commit.
  2. Run `git tag v0.4.1` and `git push origin main v0.4.1`.
  3. The **Desktop release** GitHub Action (`.github/workflows/desktop-release.yml`) builds the installer and publishes the release. Every installed PC then updates itself.
  - To publish from this PC instead, run `npm run release -w @tev/desktop` with a GitHub token in `GH_TOKEN`.
- Updates only replace the app. The database lives on the API server, and each PC's sign-in, printer and server settings are kept.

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
| `NIGHT_AUDIT_DISABLED` | `true` turns off the automatic night-audit timer (it is always off in tests) |

Desktop app (environment of the Electron process): `TEV_API_URL` sets the default API address. `TEV_USER_DATA` sets a separate profile folder (device id, saved session), for example for a second terminal on the same PC.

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
  - Bookings, room moves, and reservation and invoice numbers (`TEV-26-0001`, `INV-26-0001`) are serialised with a Postgres advisory lock, so two terminals can't oversell a room type.
- **Business dates:** stays and charges use plain dates in the property timezone (`Asia/Colombo`, from Settings). Departure is exclusive: a stay from 30/12 to 02/01 is 3 nights (30th, 31st, 1st).
- **Money:** folios are append-only. Voiding marks a charge (and its service charge and tax lines) void with a reason instead of deleting it. Balance = charges − payments, with foreign-currency payments converted at the rate entered.
- **Audit log:** admin changes are written to `audit_log` in the same transaction as the change, with secrets removed.
- **Real time:** clients connect to `/v1/ws` with their access token and receive `event` messages (spec §5).

## Working on the database

Edit `apps/api/prisma/schema.prisma`, then run `npx prisma migrate dev --name <change>` in `apps/api`.
The first migration contains hand-written SQL that Prisma can't express (marked at its top and bottom): the `btree_gist` extension, the generated `stay` range, the exclusion constraint, CHECK constraints, and the `change_no` sequence and trigger.
New synced tables need a `changeNo BigInt @default(dbgenerated("next_change_no()"))` column and a `CREATE TRIGGER … bump_change_no()` line in their migration.
