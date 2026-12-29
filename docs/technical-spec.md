# Hotel + Restaurant Management System — Technical Specification

Property: Thattagala Ella Nature Villa (rooms/villas + restaurant)
Status: Draft v0.1 — 2026-12-16

This document defines the data model, API, real-time events, screens and sync rules
shared by every part of the system. It is intentionally framework-neutral: the schema is
PostgreSQL, the API is REST + WebSocket, and the choice of backend framework
(NestJS / FastAPI), desktop shell (Tauri / Electron) and mobile framework
(React Native / Flutter) does not change anything below.

---

## 1. Architecture

```mermaid
flowchart LR
  subgraph Site["On-site (villa)"]
    R[Desktop app<br/>Reception]
    K[Desktop app<br/>Kitchen / Waiter]
    P[(Thermal printer<br/>KOT + bills)]
    K --> P
    R --> P
  end
  subgraph Cloud["VPS"]
    API[Backend API<br/>REST + WebSocket]
    DB[(PostgreSQL)]
    BK[(Daily backups<br/>off-site)]
    API --> DB
    DB --> BK
  end
  O[Mobile app<br/>Owner]
  R <-- HTTPS / WSS --> API
  K <-- HTTPS / WSS --> API
  O <-- HTTPS / WSS --> API
```

- **One backend, one database.** All clients read and write through the API; no client
  talks to the database directly.
- **Desktop clients keep a local SQLite cache + outbox** so reception and kitchen keep
  working through internet outages (see §6).
- **Owner mobile app is online-only and read-mostly** (plus a few approvals).

---

## 2. Roles and permissions

| Permission area            | Owner | Manager | Reception | Waiter | Kitchen | Inventory |
|----------------------------|:-----:|:-------:|:---------:|:------:|:-------:|:---------:|
| Reservations / check-in    | RW    | RW      | RW        | –      | –       | –         |
| Room status (housekeeping) | RW    | RW      | RW        | –      | –       | –         |
| Guest folio / billing      | RW    | RW      | RW        | R      | –       | –         |
| Restaurant orders          | RW    | RW      | RW        | RW     | R       | –         |
| KOT status                 | RW    | RW      | R         | R      | RW      | –         |
| Menu & prices              | RW    | RW      | R         | R      | R       | –         |
| Inventory / suppliers      | RW    | RW      | –         | –      | R       | RW        |
| Staff, shifts, attendance  | RW    | RW      | own       | own    | own     | own       |
| Reports & dashboard        | R     | R       | daily     | –      | –       | stock     |
| Users, settings, taxes     | RW    | –       | –         | –      | –       | –         |
| Void / discount > limit    | RW    | RW      | request   | request| –       | –         |

"Manager" is optional (owner can delegate). Voids, refunds and discounts above a
configurable limit create an **approval request** that the owner/manager accepts from the
mobile app or desktop.

---

## 3. Database schema (PostgreSQL)

Conventions:
- Primary keys are `uuid` (generated **on the client** for offline-created rows).
- Money is `numeric(12,2)` in LKR. Every table has `created_at`, `updated_at`.
- Soft delete via `archived_at` for master data (menu items, rooms, staff); transactional
  rows are never deleted — they are voided/cancelled with a reason.
- `version int` on mutable rows for optimistic concurrency.

### 3.1 Identity & settings

```sql
create type user_role as enum ('owner','manager','reception','waiter','kitchen','inventory');

create table staff (
  id uuid primary key,
  full_name text not null,
  phone text,
  nic text,                      -- national ID
  position text,
  hourly_rate numeric(12,2),
  monthly_salary numeric(12,2),
  joined_on date,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table users (
  id uuid primary key,
  staff_id uuid references staff(id),
  username text unique not null,
  password_hash text not null,
  pin_hash text,                 -- 4–6 digit quick-switch PIN on shared terminals
  role user_role not null,
  is_active boolean not null default true,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table devices (
  id uuid primary key,
  name text not null,            -- "Reception PC", "Kitchen tablet"
  kind text not null check (kind in ('desktop','mobile')),
  last_seen_at timestamptz,
  revoked_at timestamptz
);

create table settings (          -- single-row-per-key config
  key text primary key,          -- 'service_charge_pct', 'vat_pct', 'sscl_pct',
  value jsonb not null,          -- 'check_in_time', 'check_out_time', 'discount_limit_pct'
  updated_at timestamptz not null default now()
);

create table audit_log (
  id bigserial primary key,
  user_id uuid references users(id),
  device_id uuid references devices(id),
  action text not null,          -- 'order.void', 'reservation.cancel', ...
  entity text not null,
  entity_id uuid,
  before jsonb,
  after jsonb,
  reason text,
  at timestamptz not null default now()
);
```

### 3.2 Rooms & reservations (PMS)

```sql
create table room_types (
  id uuid primary key,
  name text not null,            -- "Deluxe Double", "Family Villa"
  max_adults int not null,
  max_children int not null default 0,
  base_rate numeric(12,2) not null,
  description text,
  archived_at timestamptz
);

create type room_status as enum ('clean','dirty','inspected','out_of_order');

create table rooms (
  id uuid primary key,
  room_type_id uuid not null references room_types(id),
  number text unique not null,
  floor_or_block text,
  housekeeping_status room_status not null default 'clean',
  notes text,
  archived_at timestamptz,
  version int not null default 1
);

create table rate_plans (        -- seasonal / meal-plan pricing
  id uuid primary key,
  room_type_id uuid not null references room_types(id),
  name text not null,            -- "High season BB", "Low season HB"
  meal_plan text not null check (meal_plan in ('RO','BB','HB','FB')),
  valid_from date not null,
  valid_to date not null,
  nightly_rate numeric(12,2) not null,
  extra_adult_rate numeric(12,2) default 0,
  extra_child_rate numeric(12,2) default 0
);

create table guests (
  id uuid primary key,
  full_name text not null,
  phone text,
  email text,
  country text,
  passport_or_nic text,
  date_of_birth date,
  notes text,                    -- preferences, allergies
  created_at timestamptz not null default now()
);

create type reservation_status as enum
  ('tentative','confirmed','checked_in','checked_out','cancelled','no_show');

create table reservations (
  id uuid primary key,
  code text unique not null,     -- human-friendly, e.g. TEV-24-0153
  primary_guest_id uuid not null references guests(id),
  source text not null,          -- 'walk_in','phone','booking_com','agoda','airbnb','direct_web'
  external_ref text,             -- OTA booking number
  status reservation_status not null default 'confirmed',
  arrival date not null,
  departure date not null,
  adults int not null,
  children int not null default 0,
  special_requests text,
  created_by uuid references users(id),
  version int not null default 1,
  created_at timestamptz not null default now(),
  check (departure > arrival)
);

create table reservation_rooms (
  id uuid primary key,
  reservation_id uuid not null references reservations(id),
  room_id uuid references rooms(id),        -- null until assigned
  room_type_id uuid not null references room_types(id),
  rate_plan_id uuid references rate_plans(id),
  nightly_rate numeric(12,2) not null,      -- locked at booking time
  stay daterange not null,                  -- [arrival, departure)
  -- prevent double-booking a physical room:
  exclude using gist (room_id with =, stay with &&)
    where (room_id is not null)             -- requires btree_gist extension
);
-- cancelled reservations must release rooms: on cancel, set room_id = null
-- (keep room_type_id for history).
```

### 3.3 Folios & payments (shared by rooms and restaurant)

A **folio** is a running bill. Each reservation gets one; walk-in restaurant customers get
a bill instead (§3.4). Restaurant orders can be "posted to room" onto a folio.

```sql
create table folios (
  id uuid primary key,
  reservation_id uuid unique references reservations(id),
  status text not null default 'open' check (status in ('open','settled','void')),
  created_at timestamptz not null default now()
);

create table folio_charges (
  id uuid primary key,
  folio_id uuid not null references folios(id),
  kind text not null,            -- 'room_night','restaurant','minibar','laundry','tour','other'
  description text not null,
  quantity numeric(10,2) not null default 1,
  unit_price numeric(12,2) not null,
  amount numeric(12,2) not null,
  source_order_id uuid,          -- when posted from the restaurant
  service_date date not null,
  voided_at timestamptz,
  void_reason text,
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);

create type payment_method as enum ('cash','card','bank_transfer','online','ota_prepaid');

create table payments (
  id uuid primary key,
  folio_id uuid references folios(id),
  bill_id uuid,                  -- references bills(id); one of folio_id / bill_id
  method payment_method not null,
  amount numeric(12,2) not null, -- negative = refund
  currency char(3) not null default 'LKR',
  fx_rate numeric(12,4),         -- if paid in USD/EUR
  reference text,                -- card slip / transfer ref
  received_by uuid references users(id),
  received_at timestamptz not null default now()
);
```

### 3.4 Restaurant POS

```sql
create table dining_tables (
  id uuid primary key,
  label text not null,           -- "T1", "Garden 3", "Balcony"
  seats int not null,
  area text,
  archived_at timestamptz
);

create table menu_categories (
  id uuid primary key,
  name text not null,
  kitchen_station text,          -- 'kitchen','bar' → routes KOT to the right printer
  sort_order int not null default 0
);

create table menu_items (
  id uuid primary key,
  category_id uuid not null references menu_categories(id),
  name text not null,
  price numeric(12,2) not null,
  is_available boolean not null default true,
  tax_inclusive boolean not null default false,
  archived_at timestamptz
);

create table menu_item_modifiers (   -- "extra spicy", "no onion", "+ egg (LKR 150)"
  id uuid primary key,
  menu_item_id uuid not null references menu_items(id),
  name text not null,
  price_delta numeric(12,2) not null default 0
);

create type order_status as enum ('open','sent','served','billed','void');
create type order_type as enum ('dine_in','room_service','takeaway','staff_meal');

create table orders (
  id uuid primary key,
  number int not null,           -- daily running number shown on KOT
  business_date date not null,
  type order_type not null,
  table_id uuid references dining_tables(id),
  reservation_id uuid references reservations(id),  -- room service / post to room
  covers int,
  waiter_id uuid references users(id),
  status order_status not null default 'open',
  notes text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  unique (business_date, number)
);

create table order_items (
  id uuid primary key,
  order_id uuid not null references orders(id),
  menu_item_id uuid not null references menu_items(id),
  name_snapshot text not null,
  unit_price numeric(12,2) not null,
  quantity int not null,
  modifiers jsonb not null default '[]',
  notes text,
  kot_id uuid,                   -- set when sent to kitchen
  voided_at timestamptz,
  void_reason text
);

create type kot_status as enum ('new','preparing','ready','served','cancelled');

create table kots (
  id uuid primary key,
  order_id uuid not null references orders(id),
  station text not null,
  status kot_status not null default 'new',
  printed_at timestamptz,
  ready_at timestamptz,
  created_at timestamptz not null default now()
);

create table bills (
  id uuid primary key,
  number text unique not null,   -- invoice number, sequential per year
  subtotal numeric(12,2) not null,
  discount numeric(12,2) not null default 0,
  discount_reason text,
  service_charge numeric(12,2) not null default 0,
  taxes jsonb not null default '{}',   -- {"vat": 0, "sscl": 0} — rates from settings
  total numeric(12,2) not null,
  status text not null default 'open' check (status in ('open','paid','posted_to_room','void')),
  folio_id uuid references folios(id), -- when posted to room
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);

create table bill_orders (            -- many-to-many: supports merge and split
  bill_id uuid not null references bills(id),
  order_item_id uuid not null references order_items(id),
  quantity int not null,              -- split one line across bills
  primary key (bill_id, order_item_id)
);
```

### 3.5 Inventory

```sql
create table suppliers (
  id uuid primary key,
  name text not null,
  phone text,
  address text,
  notes text,
  archived_at timestamptz
);

create table stock_items (
  id uuid primary key,
  name text not null,            -- "Basmati rice", "Coconut oil", "Toilet roll"
  category text not null,        -- 'kitchen','bar','housekeeping','maintenance'
  unit text not null,            -- 'kg','l','pcs'
  reorder_level numeric(12,3) not null default 0,
  quantity_on_hand numeric(12,3) not null default 0,  -- maintained from movements
  avg_cost numeric(12,2),        -- weighted average, for food-cost reports
  preferred_supplier_id uuid references suppliers(id),
  archived_at timestamptz
);

create table recipes (           -- what one menu item consumes
  menu_item_id uuid not null references menu_items(id),
  stock_item_id uuid not null references stock_items(id),
  quantity numeric(12,3) not null,
  primary key (menu_item_id, stock_item_id)
);

create type movement_kind as enum
  ('purchase','sale_consumption','adjustment','wastage','transfer','housekeeping_use');

create table stock_movements (   -- append-only ledger; on-hand = sum(delta)
  id uuid primary key,
  stock_item_id uuid not null references stock_items(id),
  kind movement_kind not null,
  delta numeric(12,3) not null,  -- + in, − out
  unit_cost numeric(12,2),
  source_order_item_id uuid references order_items(id),
  source_po_id uuid,
  reason text,
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);

create table purchase_orders (
  id uuid primary key,
  supplier_id uuid not null references suppliers(id),
  status text not null default 'draft'
    check (status in ('draft','ordered','partially_received','received','cancelled')),
  expected_on date,
  total numeric(12,2),
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);

create table purchase_order_lines (
  id uuid primary key,
  purchase_order_id uuid not null references purchase_orders(id),
  stock_item_id uuid not null references stock_items(id),
  quantity_ordered numeric(12,3) not null,
  quantity_received numeric(12,3) not null default 0,
  unit_cost numeric(12,2) not null
);
```

Stock deduction rule: when a KOT moves to **`preparing`** (not when the order is typed),
insert one `sale_consumption` movement per recipe line. A voided item after preparation
records `wastage` instead of reversing the movement.

### 3.6 Staff & operations

```sql
create table shifts (
  id uuid primary key,
  staff_id uuid not null references staff(id),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  role_note text
);

create table attendance (
  id uuid primary key,
  staff_id uuid not null references staff(id),
  clock_in timestamptz not null,
  clock_out timestamptz,
  device_id uuid references devices(id),
  edited_by uuid references users(id),  -- manual corrections are audited
  note text
);

create table housekeeping_tasks (
  id uuid primary key,
  room_id uuid not null references rooms(id),
  task text not null,            -- 'checkout_clean','stayover_service','deep_clean','repair'
  assigned_to uuid references staff(id),
  status text not null default 'pending' check (status in ('pending','in_progress','done','inspected')),
  due_date date not null,
  completed_at timestamptz,
  notes text
);
```

### 3.7 Sync support

```sql
create table applied_operations (   -- idempotency for offline outbox replays
  op_id uuid primary key,           -- generated by the client per mutation
  device_id uuid not null references devices(id),
  applied_at timestamptz not null default now(),
  result jsonb not null             -- response returned on replay
);

-- every mutable table also gets a monotonically increasing change sequence:
create sequence change_seq;
-- each mutable table: add column change_no bigint not null default nextval('change_seq')
-- and update it in an UPDATE trigger. Clients pull "everything with change_no > cursor".
```

---

## 4. REST API

Base: `https://api.<domain>/v1`. JSON. Auth via short-lived access token (15 min) +
refresh token bound to a registered device. All mutating requests accept an
`Idempotency-Key` header (the client `op_id`).

### Auth & admin
| Method | Path | Notes |
|---|---|---|
| POST | `/auth/login` | username + password (+ device id) |
| POST | `/auth/pin` | quick user switch on a shared terminal |
| POST | `/auth/refresh` | |
| POST | `/auth/logout` | |
| GET/POST/PATCH | `/users`, `/users/:id` | owner only |
| GET/POST/DELETE | `/devices`, `/devices/:id` | register / revoke terminals |
| GET/PATCH | `/settings` | taxes, service charge, check-in times, limits |

### Reservations / PMS
| Method | Path | Notes |
|---|---|---|
| GET | `/availability?from=&to=&adults=&children=` | free rooms per type + price |
| GET | `/calendar?from=&to=` | grid data: rooms × dates with bookings |
| GET/POST | `/reservations` | filter by status, date, guest, source |
| GET/PATCH | `/reservations/:id` | |
| POST | `/reservations/:id/assign-room` | body: `reservation_room_id`, `room_id` |
| POST | `/reservations/:id/check-in` | validates room is clean/inspected |
| POST | `/reservations/:id/check-out` | requires folio balance = 0 (or owner override) |
| POST | `/reservations/:id/cancel` | reason required; releases rooms |
| POST | `/reservations/:id/no-show` | |
| GET/POST/PATCH | `/guests`, `/guests/:id` | search by name/phone/passport |
| GET/POST/PATCH | `/room-types`, `/rooms`, `/rate-plans` | |
| PATCH | `/rooms/:id/housekeeping` | status change |
| GET/POST/PATCH | `/housekeeping-tasks` | |

### Folios & payments
| Method | Path | Notes |
|---|---|---|
| GET | `/folios/:id` | charges, payments, balance |
| POST | `/folios/:id/charges` | |
| POST | `/folios/:id/charges/:chargeId/void` | reason; above-limit → approval |
| POST | `/folios/:id/payments` | |
| GET | `/folios/:id/invoice.pdf` | printable invoice |

Room-night charges are posted automatically by a **night-audit job** (configurable time,
e.g. 02:00) for every checked-in reservation.

### Restaurant POS
| Method | Path | Notes |
|---|---|---|
| GET/POST/PATCH | `/menu/categories`, `/menu/items`, `/menu/items/:id/modifiers` | |
| PATCH | `/menu/items/:id/availability` | 86 an item quickly |
| GET/POST/PATCH | `/tables` | |
| GET | `/tables/status` | which tables are occupied, order totals |
| GET/POST | `/orders` | filter by status, table, date |
| GET/PATCH | `/orders/:id` | |
| POST | `/orders/:id/items` | add lines |
| POST | `/orders/:id/items/:itemId/void` | reason |
| POST | `/orders/:id/send` | creates KOT(s) per station, triggers print |
| POST | `/orders/:id/transfer` | move to another table |
| GET | `/kots?station=&status=` | kitchen display |
| PATCH | `/kots/:id` | status: preparing / ready / served |
| POST | `/kots/:id/reprint` | |
| POST | `/bills` | from order(s) — supports merge (many orders) and split (item quantities) |
| GET | `/bills/:id` | |
| POST | `/bills/:id/payments` | |
| POST | `/bills/:id/post-to-room` | body: `reservation_id`; becomes a folio charge |
| POST | `/bills/:id/void` | approval required |
| GET | `/bills/:id/receipt` | print payload (ESC/POS-ready text) |

### Inventory
| Method | Path | Notes |
|---|---|---|
| GET/POST/PATCH | `/stock-items` | `?below_reorder=true` for low-stock list |
| GET/POST | `/stock-items/:id/movements` | adjustments, wastage |
| PUT | `/menu/items/:id/recipe` | replace recipe lines |
| GET/POST/PATCH | `/suppliers` | |
| GET/POST/PATCH | `/purchase-orders` | |
| POST | `/purchase-orders/:id/receive` | partial receipts → `purchase` movements |
| POST | `/stock-counts` | physical count → adjustment movements |

### Staff
| Method | Path | Notes |
|---|---|---|
| GET/POST/PATCH | `/staff` | |
| GET/POST/PATCH | `/shifts?from=&to=` | |
| POST | `/attendance/clock-in`, `/attendance/clock-out` | by PIN on a desktop terminal |
| GET | `/attendance?from=&to=&staff_id=` | |
| GET | `/payroll/summary?month=` | hours, overtime, service-charge share (inputs only) |

### Approvals
| Method | Path | Notes |
|---|---|---|
| GET | `/approvals?status=pending` | |
| POST | `/approvals/:id/approve` / `/reject` | owner / manager |

### Reports (owner dashboard + desktop)
| Method | Path | Notes |
|---|---|---|
| GET | `/reports/dashboard?date=` | today: revenue split, occupancy, arrivals/departures, open orders, low stock, staff on shift |
| GET | `/reports/revenue?from=&to=&group=day\|week\|month` | rooms vs restaurant vs other |
| GET | `/reports/occupancy?from=&to=` | occupancy %, ADR, RevPAR |
| GET | `/reports/top-items?from=&to=` | qty + revenue per menu item |
| GET | `/reports/food-cost?from=&to=` | theoretical (recipes) vs actual (purchases − stock change) |
| GET | `/reports/sources?from=&to=` | bookings by channel (Booking.com, walk-in, …) |
| GET | `/reports/end-of-day?date=` | cash-up per user and payment method |

### Sync (desktop offline support)
| Method | Path | Notes |
|---|---|---|
| GET | `/sync/pull?cursor=` | changed rows since cursor (all tables the role can read) |
| POST | `/sync/push` | batch of outbox operations, each with `op_id`; returns per-op result |

---

## 5. Real-time events (WebSocket)

Clients connect to `wss://api.<domain>/v1/ws` with their access token and receive the
events their role is permitted to see. Every event carries `{type, id, change_no, data}`
so clients can tell when they missed something and need `/sync/pull`.

| Event | Typical consumers |
|---|---|
| `reservation.created / updated / cancelled` | reception, owner |
| `guest.checked_in / checked_out` | reception, owner, housekeeping |
| `room.housekeeping_changed` | reception |
| `order.created / updated` | waiters, reception |
| `kot.created` | kitchen (+ print) |
| `kot.status_changed` | waiters (food ready) |
| `bill.paid / posted_to_room` | reception, owner |
| `stock.below_reorder` | inventory, owner (push notification) |
| `approval.requested / resolved` | owner, manager (push notification) |
| `attendance.clocked` | owner |

The owner app also receives **push notifications** (FCM/APNs) for: approval requests,
low stock, large cancellations, end-of-day summary.

---

## 6. Offline behaviour (desktop)

Rural connectivity is the main operational risk, so the desktop apps are built
**local-first**:

1. **Local store.** SQLite holds a copy of all data the terminal needs (rooms,
   reservations for the next/last 60 days, menu, open orders, stock items).
2. **Outbox.** Every mutation is written locally first and appended to an outbox with a
   client `op_id`. The UI updates immediately.
3. **Push.** When online, the outbox is sent in order to `/sync/push`. The server
   records each `op_id` in `applied_operations`, so replays are harmless.
4. **Pull.** After push, the client pulls changes since its cursor and applies them.
5. **Conflicts.** Server is authoritative:
   - Room double-booking → the exclusion constraint rejects the second booking; the
     client shows it in a **"Needs attention"** tray for reception to reassign.
   - Edits to the same row → last-write-wins on non-financial fields; financial records
     (charges, payments, bills) are append-only so they never conflict.
   - Order numbers and invoice numbers are assigned **by the server**; offline orders
     show a temporary `OFF-xx` label until synced.
6. **LAN fallback (recommended).** Kitchen and reception still need to see each other's
   orders when the internet is down. Option: the reception PC runs a small local relay
   that other on-site terminals sync with over Wi-Fi, which itself syncs to the cloud.
   This can be added in a later phase; v1 can accept "kitchen gets printed KOTs only"
   during outages because printing is local to each terminal.
7. **Visible status.** A banner shows Online / Offline (n pending changes) / Sync error.

The owner mobile app does not need offline write support; it shows last-loaded data with
a "last updated" timestamp when offline.

---

## 7. Screens per role

### Reception (desktop)
- Login / PIN switch
- **Front desk dashboard** — today's arrivals, departures, in-house guests, room status board
- **Calendar / tape chart** — rooms × dates, drag to move/extend bookings
- New reservation wizard (dates → availability → guest → rate → deposit)
- Reservation detail (rooms, guests, folio, history)
- Check-in (ID capture, room assignment, deposit) / Check-out (folio review, payment, invoice)
- Guest directory
- Housekeeping board (room status, tasks)
- Folio / payments, invoice print
- End-of-day cash-up

### Waiter (desktop/tablet)
- Table map with status
- Order entry (categories, items, modifiers, notes, covers)
- Send to kitchen, add items, transfer table
- Bill: merge / split / discount request / payment / post to room

### Kitchen (desktop/tablet — kitchen display)
- KOT queue by station, colour-coded by age
- Mark preparing / ready; reprint
- Mark item unavailable (86)

### Inventory manager (desktop)
- Stock list with low-stock highlighting
- Stock movement entry (wastage, adjustments, housekeeping use)
- Stock count
- Suppliers; purchase orders; goods receiving
- Recipe editor per menu item

### Manager / Owner (desktop admin)
- Menu & price management; room types, rate plans, seasons
- Users, roles, devices; settings (taxes, service charge, limits)
- Staff, shifts, attendance corrections, payroll summary
- Reports (all of §4 Reports), export to Excel/PDF
- Audit log viewer

### Owner (mobile)
- **Today** — revenue (rooms / restaurant), occupancy, arrivals/departures, in-house count
- Revenue trend (7/30/90 days), occupancy trend, booking sources
- Top menu items, food-cost %
- Low-stock alerts
- Staff on shift / attendance
- Approvals inbox (voids, discounts, refunds)
- Notifications

---

## 8. Business rules to confirm with the owner

These change the implementation and should be settled before Phase 2–3:

1. Taxes: is the villa VAT-registered? Service charge %? SSCL applicable? Are menu prices
   shown tax-inclusive?
2. Meal plans: are rooms sold BB/HB/FB, and should included meals be tracked in the
   restaurant (zero-priced orders against the room)?
3. OTA bookings (Booking.com, Agoda, Airbnb): entered manually at first, or is a
   channel-manager integration required? (Recommend manual for v1.)
4. Foreign-currency payments (USD/EUR) — accepted? Which rate source?
5. Service-charge distribution to staff — should the system calculate shares?
6. Invoice numbering format and whether the business needs tax-invoice wording.
7. Number of terminals and printers (receipt printer at reception? KOT printer in kitchen?)
8. Should guests' passport/ID images be stored? (If yes: encrypted storage + retention policy.)

---

## 9. Non-functional requirements

- **Security:** HTTPS only; bcrypt/argon2 password hashes; per-device refresh tokens that
  can be revoked; role checks on every endpoint; audit log for financial changes.
- **Backups:** nightly `pg_dump` to off-site object storage, 30-day retention; monthly
  restore test.
- **Performance:** all desktop screens usable on a modest PC (4 GB RAM); API p95 < 300 ms.
- **Printing:** ESC/POS thermal printers (80 mm) over USB or LAN from the desktop app.
- **Localisation:** English UI first; Sinhala labels as a later option. Dates in
  `dd/MM/yyyy`, currency LKR with optional USD display.
- **Time:** all timestamps stored UTC; business day and reports in Asia/Colombo.

---

## 10. Delivery phases

| Phase | Scope | Exit criteria |
|---|---|---|
| 1 | Backend skeleton, DB migrations, auth, roles, devices, settings, audit log | Users can log in on desktop and mobile shells |
| 2 | Rooms, rates, guests, reservations, calendar, check-in/out, folios, payments, night audit | Reception runs a full stay end-to-end |
| 3 | Menu, tables, orders, KOT + printing, bills (split/merge/post-to-room) | Restaurant runs a full service |
| 4 | Stock items, recipes, auto-deduction, suppliers, POs, counts, low-stock alerts | Stock levels match a physical count within tolerance |
| 5 | Staff, shifts, attendance, housekeeping tasks, payroll summary | One month of attendance recorded |
| 6 | Owner mobile app: dashboard, reports, approvals, push notifications | Owner uses it daily for a week |
| 7 | Offline hardening, LAN relay (optional), report exports, polish | Survives a simulated 4-hour outage without data loss |
