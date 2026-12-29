import { Injectable } from '@nestjs/common';
import type { EventName, RealtimeEvent, UserRole } from '@tev/shared';
import { RealtimeGateway } from './realtime.gateway';

export type Audience =
  | { all: true }
  | { roles?: UserRole[]; users?: string[]; devices?: string[] };

@Injectable()
export class RealtimeService {
  constructor(private readonly gateway: RealtimeGateway) {}

  emit<T>(audience: Audience, type: EventName, data: T, id?: string) {
    const server = this.gateway.server;
    if (!server) return; // not initialised (e.g. some unit tests)
    const event: RealtimeEvent<T> = { type, id, data };
    if ('all' in audience) {
      server.emit('event', event);
      return;
    }
    const rooms = [
      ...(audience.roles ?? []).map((r) => `role:${r}`),
      ...(audience.users ?? []).map((u) => `user:${u}`),
      ...(audience.devices ?? []).map((d) => `device:${d}`),
    ];
    if (rooms.length) server.to(rooms).emit('event', event);
  }
}
