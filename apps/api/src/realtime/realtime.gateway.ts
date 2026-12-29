import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  OnGatewayConnection,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { WS_NAMESPACE } from '@tev/shared';
import { verifyAccessToken } from '../common/jwt-auth.guard';
import { PrismaService } from '../common/prisma.service';

/**
 * Clients connect with `io(url + '/v1/ws', { auth: { token } })`.
 * Each socket joins `role:<role>`, `user:<id>` and `device:<id>` rooms.
 */
@WebSocketGateway({ namespace: WS_NAMESPACE, cors: { origin: true } })
export class RealtimeGateway implements OnGatewayConnection {
  private readonly logger = new Logger('Realtime');
  @WebSocketServer() server!: Namespace;

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(socket: Socket) {
    const token =
      (socket.handshake.auth?.token as string | undefined) ??
      (socket.handshake.headers.authorization ?? '').replace(/^Bearer /, '');
    try {
      const auth = await verifyAccessToken(token, this.jwt, this.prisma);
      socket.data.auth = auth;
      await socket.join([`role:${auth.role}`, `user:${auth.userId}`, `device:${auth.deviceId}`]);
      socket.emit('ready', { userId: auth.userId, role: auth.role });
    } catch {
      socket.emit('unauthorized');
      socket.disconnect(true);
    }
  }
}
