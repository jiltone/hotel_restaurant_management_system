import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { addDays, EVENTS, localDate, localTime, type NightAuditResultDto } from '@tev/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { FoliosService } from './folios.service';

const CHECK_EVERY_MS = 10 * 60_000;

/**
 * Posts room-night charges for every in-house stay (spec §4 "night audit").
 * Runs on a timer after `night_audit_time` (local), and can be run by hand. Every run is
 * idempotent and catches up missed nights, so a server that was off overnight is fine.
 */
@Injectable()
export class NightAuditService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('NightAudit');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly folios: FoliosService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.NIGHT_AUDIT_DISABLED === 'true') return;
    this.timer = setInterval(() => void this.tick(), CHECK_EVERY_MS);
    setTimeout(() => void this.tick(), 15_000); // shortly after start-up
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** The last business date whose night has been "closed" at this moment. */
  async closedBusinessDate(at = new Date()) {
    const s = await this.settings.getAll();
    const today = localDate(s.timezone, at);
    return localTime(s.timezone, at) >= s.night_audit_time ? addDays(today, -1) : addDays(today, -2);
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const result = await this.run(await this.closedBusinessDate(), null);
      if (result.chargesPosted) this.logger.log(`Posted ${result.chargesPosted} night(s) through ${result.businessDate}`);
    } catch (e) {
      this.logger.error(e);
    } finally {
      this.running = false;
    }
  }

  /** Post all nights up to and including `businessDate` for checked-in reservations. */
  async run(businessDate: string, actor: AuthContext | null): Promise<NightAuditResultDto> {
    const settings = await this.settings.getAll();
    const inHouse = await this.prisma.reservation.findMany({
      where: { status: 'checked_in' },
      include: { rooms: { include: { room: true, roomType: true } }, folio: true },
    });
    let posted = 0;
    const touched: string[] = [];
    for (const r of inHouse) {
      const n = await this.prisma.$transaction((tx) => this.folios.postNights(tx, r, addDays(businessDate, 1), settings, actor));
      if (n) {
        posted += n;
        if (r.folio) touched.push(r.folio.id);
      }
    }
    if (actor || posted) {
      await this.audit.record({
        actor,
        action: 'night_audit.run',
        entity: 'folio_charges',
        after: { businessDate, reservations: inHouse.length, chargesPosted: posted },
      });
    }
    for (const folioId of touched) this.realtime.emit({ roles: ['owner', 'manager', 'reception'] }, EVENTS.folioUpdated, { folioId }, folioId);
    return { businessDate, reservations: inHouse.length, chargesPosted: posted };
  }
}
