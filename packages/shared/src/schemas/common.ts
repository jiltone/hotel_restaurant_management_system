export interface ApiError {
  statusCode: number;
  error: string;
  message: string;
  details?: unknown;
}

export interface Paged<T> {
  items: T[];
  nextCursor: string | null;
}

export interface AuditEntryDto {
  id: string;
  userId: string | null;
  username: string | null;
  deviceId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
  reason: string | null;
  at: string;
}
