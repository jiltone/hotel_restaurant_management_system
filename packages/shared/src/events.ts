/** WebSocket event names (docs/technical-spec.md §5). */
export const WS_NAMESPACE = '/v1/ws';

export const EVENTS = {
  reservationCreated: 'reservation.created',
  reservationUpdated: 'reservation.updated',
  reservationCancelled: 'reservation.cancelled',
  guestCheckedIn: 'guest.checked_in',
  guestCheckedOut: 'guest.checked_out',
  roomHousekeepingChanged: 'room.housekeeping_changed',
  roomsChanged: 'rooms.changed', // room types / rooms / rate plans edited
  folioUpdated: 'folio.updated',
  guestUpdated: 'guest.updated',
  orderCreated: 'order.created',
  orderUpdated: 'order.updated',
  kotCreated: 'kot.created',
  kotStatusChanged: 'kot.status_changed',
  billPaid: 'bill.paid',
  billPostedToRoom: 'bill.posted_to_room',
  billUpdated: 'bill.updated', // created, discount changed, part-paid, voided
  menuChanged: 'menu.changed', // categories / items / modifiers / availability
  tablesChanged: 'tables.changed',
  stockBelowReorder: 'stock.below_reorder',
  stockChanged: 'stock.changed', // items added/edited, movements, counts, recipes
  purchaseOrderUpdated: 'purchase_order.updated',
  suppliersChanged: 'suppliers.changed',
  approvalRequested: 'approval.requested',
  approvalResolved: 'approval.resolved',
  attendanceClocked: 'attendance.clocked', // someone clocked in or out on a time clock
  attendanceChanged: 'attendance.changed', // a manager added, corrected or removed a record
  shiftsChanged: 'shifts.changed',
  staffChanged: 'staff.changed',
  housekeepingTasksChanged: 'housekeeping.tasks_changed',
  settingsUpdated: 'settings.updated',
  userUpdated: 'user.updated',
} as const;
export type EventName = (typeof EVENTS)[keyof typeof EVENTS];

export interface RealtimeEvent<T = unknown> {
  type: EventName;
  id?: string;
  changeNo?: string;
  data: T;
}
