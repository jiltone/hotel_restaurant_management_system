import { z } from 'zod';

/** Rooms, rates, guests, reservations, folios and payments (spec §3.2–3.3, Phase 2). */

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const money = z.number().min(0).max(9_999_999_999.99);
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

export const MEAL_PLANS = ['RO', 'BB', 'HB', 'FB'] as const;
export type MealPlan = (typeof MEAL_PLANS)[number];
export const MEAL_PLAN_LABELS: Record<MealPlan, string> = {
  RO: 'Room only',
  BB: 'Bed & breakfast',
  HB: 'Half board',
  FB: 'Full board',
};

export const ROOM_STATUSES = ['clean', 'dirty', 'inspected', 'out_of_order'] as const;
export type RoomStatus = (typeof ROOM_STATUSES)[number];

export const RESERVATION_STATUSES = ['tentative', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show'] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];
/** Statuses that hold inventory (count against availability). */
export const ACTIVE_RESERVATION_STATUSES: ReservationStatus[] = ['tentative', 'confirmed', 'checked_in'];

export const RESERVATION_SOURCES = ['walk_in', 'phone', 'email', 'direct_web', 'booking_com', 'agoda', 'airbnb', 'expedia', 'other'] as const;
export type ReservationSource = (typeof RESERVATION_SOURCES)[number];
export const SOURCE_LABELS: Record<ReservationSource, string> = {
  walk_in: 'Walk-in',
  phone: 'Phone',
  email: 'Email',
  direct_web: 'Website',
  booking_com: 'Booking.com',
  agoda: 'Agoda',
  airbnb: 'Airbnb',
  expedia: 'Expedia',
  other: 'Other',
};

/** Charge kinds staff can post by hand. The system also posts room_night, service_charge and tax. */
export const MANUAL_CHARGE_KINDS = ['restaurant', 'minibar', 'laundry', 'tour', 'transport', 'other'] as const;
export type ManualChargeKind = (typeof MANUAL_CHARGE_KINDS)[number];

export const PAYMENT_METHODS = ['cash', 'card', 'bank_transfer', 'online', 'ota_prepaid'] as const;
export type PaymentMethodName = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_METHOD_LABELS: Record<PaymentMethodName, string> = {
  cash: 'Cash',
  card: 'Card',
  bank_transfer: 'Bank transfer',
  online: 'Online',
  ota_prepaid: 'OTA prepaid',
};

// ── Room types, rooms, rate plans ──────────────────────────────────────────

export const createRoomTypeSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(100),
  maxAdults: z.number().int().min(1).max(20),
  maxChildren: z.number().int().min(0).max(20).default(0),
  baseRate: money,
  description: optionalText(1000),
});
export type CreateRoomTypeInput = z.infer<typeof createRoomTypeSchema>;
export const updateRoomTypeSchema = createRoomTypeSchema.omit({ id: true }).partial().extend({ archived: z.boolean().optional() });
export type UpdateRoomTypeInput = z.infer<typeof updateRoomTypeSchema>;

export const createRoomSchema = z.object({
  id: z.string().uuid().optional(),
  roomTypeId: z.string().uuid(),
  number: z.string().trim().min(1).max(20),
  floorOrBlock: optionalText(50),
  notes: optionalText(1000),
});
export type CreateRoomInput = z.infer<typeof createRoomSchema>;
export const updateRoomSchema = createRoomSchema.omit({ id: true }).partial().extend({ archived: z.boolean().optional() });
export type UpdateRoomInput = z.infer<typeof updateRoomSchema>;

export const housekeepingStatusSchema = z.object({ status: z.enum(ROOM_STATUSES), notes: optionalText(1000) });
export type HousekeepingStatusInput = z.infer<typeof housekeepingStatusSchema>;

const ratePlanBase = z.object({
  id: z.string().uuid().optional(),
  roomTypeId: z.string().uuid(),
  name: z.string().trim().min(1).max(100),
  mealPlan: z.enum(MEAL_PLANS),
  validFrom: isoDate,
  validTo: isoDate,
  nightlyRate: money,
  extraAdultRate: money.default(0),
  extraChildRate: money.default(0),
});
export const createRatePlanSchema = ratePlanBase.refine((r) => r.validTo >= r.validFrom, {
  message: 'validTo must be on or after validFrom',
  path: ['validTo'],
});
export type CreateRatePlanInput = z.infer<typeof createRatePlanSchema>;
export const updateRatePlanSchema = ratePlanBase.omit({ id: true, roomTypeId: true }).partial();
export type UpdateRatePlanInput = z.infer<typeof updateRatePlanSchema>;

export interface RoomTypeDto {
  id: string;
  name: string;
  maxAdults: number;
  maxChildren: number;
  baseRate: string;
  description: string | null;
  archivedAt: string | null;
  roomCount: number;
}

export interface RoomDto {
  id: string;
  roomTypeId: string;
  roomTypeName: string;
  number: string;
  floorOrBlock: string | null;
  housekeepingStatus: RoomStatus;
  notes: string | null;
  archivedAt: string | null;
}

export interface RatePlanDto {
  id: string;
  roomTypeId: string;
  name: string;
  mealPlan: MealPlan;
  validFrom: string;
  validTo: string;
  nightlyRate: string;
  extraAdultRate: string;
  extraChildRate: string;
}

// ── Guests ─────────────────────────────────────────────────────────────────

export const createGuestSchema = z.object({
  id: z.string().uuid().optional(),
  fullName: z.string().trim().min(1).max(200),
  phone: optionalText(40),
  email: z.string().trim().email().max(200).nullable().optional().or(z.literal('').transform(() => null)),
  country: optionalText(80),
  passportOrNic: optionalText(40),
  dateOfBirth: isoDate.nullable().optional(),
  notes: optionalText(2000),
});
export type CreateGuestInput = z.infer<typeof createGuestSchema>;
export const updateGuestSchema = createGuestSchema.omit({ id: true }).partial();
export type UpdateGuestInput = z.infer<typeof updateGuestSchema>;

export interface GuestDto {
  id: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  country: string | null;
  passportOrNic: string | null;
  dateOfBirth: string | null;
  notes: string | null;
  createdAt: string;
  stayCount?: number;
}

// ── Availability & calendar ────────────────────────────────────────────────

const dateRange = z
  .object({ from: isoDate, to: isoDate })
  .refine((q) => q.to > q.from, { message: '"to" must be after "from"', path: ['to'] });

export const availabilityQuerySchema = z
  .object({
    from: isoDate,
    to: isoDate,
    adults: z.coerce.number().int().min(1).max(50).optional(),
    children: z.coerce.number().int().min(0).max(50).optional(),
    excludeReservationId: z.string().uuid().optional(),
  })
  .refine((q) => q.to > q.from, { message: '"to" must be after "from"', path: ['to'] });
export type AvailabilityQuery = z.infer<typeof availabilityQuerySchema>;

export const calendarQuerySchema = dateRange.refine(
  (q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 <= 92,
  { message: 'At most 92 days at a time', path: ['to'] },
);
export type CalendarQuery = z.infer<typeof calendarQuerySchema>;

export interface RateQuoteDto {
  ratePlanId: string | null; // null = base rate
  name: string;
  mealPlan: MealPlan | null;
  nightlyRate: string; // rate for the arrival night (locked at booking)
}

export interface AvailabilityDto {
  from: string;
  to: string;
  nights: number;
  roomTypes: {
    roomTypeId: string;
    name: string;
    maxAdults: number;
    maxChildren: number;
    totalRooms: number;
    available: number;
    freeRooms: { id: string; number: string; housekeepingStatus: RoomStatus }[];
    rates: RateQuoteDto[];
  }[];
}

export interface CalendarBookingDto {
  reservationRoomId: string;
  reservationId: string;
  code: string;
  guestName: string;
  status: ReservationStatus;
  roomId: string | null;
  roomTypeId: string;
  startDate: string;
  endDate: string;
}

export interface CalendarDto {
  from: string;
  to: string;
  rooms: RoomDto[];
  bookings: CalendarBookingDto[];
}

// ── Reservations ───────────────────────────────────────────────────────────

export const reservationRoomInputSchema = z.object({
  id: z.string().uuid().optional(),
  roomTypeId: z.string().uuid(),
  ratePlanId: z.string().uuid().nullable().optional(),
  /** Overrides the quoted rate (e.g. a negotiated price). */
  nightlyRate: money.optional(),
  roomId: z.string().uuid().nullable().optional(),
});

export const createReservationSchema = z
  .object({
    id: z.string().uuid().optional(),
    guestId: z.string().uuid().optional(),
    guest: createGuestSchema.optional(),
    source: z.enum(RESERVATION_SOURCES),
    externalRef: optionalText(100),
    status: z.enum(['tentative', 'confirmed']).default('confirmed'),
    arrival: isoDate,
    departure: isoDate,
    adults: z.number().int().min(1).max(50),
    children: z.number().int().min(0).max(50).default(0),
    specialRequests: optionalText(2000),
    rooms: z.array(reservationRoomInputSchema).min(1).max(20),
  })
  .refine((r) => r.departure > r.arrival, { message: 'Departure must be after arrival', path: ['departure'] })
  .refine((r) => !!r.guestId !== !!r.guest, { message: 'Give either guestId or a new guest', path: ['guestId'] });
export type CreateReservationInput = z.infer<typeof createReservationSchema>;

export const updateReservationSchema = z
  .object({
    source: z.enum(RESERVATION_SOURCES).optional(),
    externalRef: optionalText(100),
    status: z.enum(['tentative', 'confirmed']).optional(),
    arrival: isoDate.optional(),
    departure: isoDate.optional(),
    adults: z.number().int().min(1).max(50).optional(),
    children: z.number().int().min(0).max(50).optional(),
    specialRequests: optionalText(2000),
    primaryGuestId: z.string().uuid().optional(),
  })
  .strict();
export type UpdateReservationInput = z.infer<typeof updateReservationSchema>;

export const assignRoomSchema = z.object({
  reservationRoomId: z.string().uuid(),
  roomId: z.string().uuid().nullable(),
});
export type AssignRoomInput = z.infer<typeof assignRoomSchema>;

export const reasonSchema = z.object({ reason: z.string().trim().min(3).max(500) });
export type ReasonInput = z.infer<typeof reasonSchema>;

export const checkOutSchema = z.object({
  /** Owner/manager only: check out with a non-zero balance. */
  override: z.boolean().optional(),
  reason: z.string().trim().max(500).optional(),
});
export type CheckOutInput = z.infer<typeof checkOutSchema>;

/** Result of a dry-run check-out: the balance after any unposted nights are charged. */
export interface CheckOutPreviewDto {
  departure: string;
  nightsToPost: number;
  balance: string;
  currency: string;
}

export const reservationListQuerySchema = z.object({
  status: z.enum(RESERVATION_STATUSES).optional(),
  from: isoDate.optional(), // stays overlapping [from, to)
  to: isoDate.optional(),
  q: z.string().trim().max(100).optional(), // code, guest name, phone, external ref
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type ReservationListQuery = z.infer<typeof reservationListQuerySchema>;

export interface ReservationRoomDto {
  id: string;
  roomTypeId: string;
  roomTypeName: string;
  roomId: string | null;
  roomNumber: string | null;
  roomStatus: RoomStatus | null;
  ratePlanId: string | null;
  ratePlanName: string | null;
  mealPlan: MealPlan | null;
  nightlyRate: string;
  startDate: string;
  endDate: string;
}

export interface ReservationSummaryDto {
  id: string;
  code: string;
  status: ReservationStatus;
  source: ReservationSource;
  externalRef: string | null;
  arrival: string;
  departure: string;
  nights: number;
  adults: number;
  children: number;
  guest: { id: string; fullName: string; phone: string | null };
  rooms: ReservationRoomDto[];
  createdAt: string;
}

export interface ReservationDto extends ReservationSummaryDto {
  specialRequests: string | null;
  cancelReason: string | null;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  guest: GuestDto;
  folio: { id: string; status: string; balance: string; invoiceNumber: string | null } | null;
}

export interface FrontDeskDto {
  date: string;
  arrivals: ReservationSummaryDto[];
  departures: ReservationSummaryDto[];
  inHouse: ReservationSummaryDto[];
  rooms: (RoomDto & { occupiedBy: { reservationId: string; code: string; guestName: string } | null })[];
  counts: { rooms: number; occupied: number; arrivals: number; departures: number; dirty: number; outOfOrder: number };
}

// ── Folios & payments ──────────────────────────────────────────────────────

export const createChargeSchema = z.object({
  id: z.string().uuid().optional(),
  kind: z.enum(MANUAL_CHARGE_KINDS),
  description: z.string().trim().min(1).max(200),
  quantity: z.number().positive().max(10_000).default(1),
  unitPrice: money,
  serviceDate: isoDate.optional(),
});
export type CreateChargeInput = z.infer<typeof createChargeSchema>;

export const createPaymentSchema = z
  .object({
    id: z.string().uuid().optional(),
    method: z.enum(PAYMENT_METHODS),
    /** In `currency`. Negative = refund (owner/manager only). */
    amount: z.number().min(-9_999_999_999.99).max(9_999_999_999.99).refine((n) => n !== 0, 'Amount cannot be zero'),
    currency: z.string().trim().length(3).toUpperCase().default('LKR'),
    /** LKR per 1 unit of `currency`; required when currency is not LKR. */
    fxRate: z.number().positive().max(100_000).nullable().optional(),
    reference: optionalText(100),
  })
  .refine((p) => p.currency === 'LKR' || !!p.fxRate, { message: 'Exchange rate is required for foreign currency', path: ['fxRate'] });
export type CreatePaymentInput = z.infer<typeof createPaymentSchema>;

export const nightAuditRunSchema = z.object({ businessDate: isoDate.optional() });
export type NightAuditRunInput = z.infer<typeof nightAuditRunSchema>;

export interface FolioChargeDto {
  id: string;
  kind: string;
  description: string;
  quantity: string;
  unitPrice: string;
  amount: string;
  serviceDate: string;
  voidedAt: string | null;
  voidReason: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface PaymentDto {
  id: string;
  method: PaymentMethodName;
  amount: string;
  currency: string;
  fxRate: string | null;
  amountLkr: string;
  reference: string | null;
  receivedBy: string | null;
  receivedAt: string;
}

export interface FolioDto {
  id: string;
  reservationId: string | null;
  status: string;
  invoiceNumber: string | null;
  charges: FolioChargeDto[];
  payments: PaymentDto[];
  totals: { charges: string; payments: string; balance: string };
}

export interface InvoiceDto {
  propertyName: string;
  invoiceNumber: string | null;
  issuedAt: string;
  guest: GuestDto;
  reservation: { code: string; arrival: string; departure: string; nights: number; rooms: string[] };
  lines: FolioChargeDto[];
  payments: PaymentDto[];
  totals: { charges: string; payments: string; balance: string };
  currency: string;
}

export interface NightAuditResultDto {
  businessDate: string;
  reservations: number;
  chargesPosted: number;
}
