import type { Server as SocketIOServer } from 'socket.io';
import type { DatabaseSync } from 'node:sqlite';
import { verifySocketAuth } from './auth.service.js';

export class RealtimeHub {
  private io: SocketIOServer | null = null;

  attach(io: SocketIOServer, db?: DatabaseSync): void {
    this.io = io;

    io.on('connection', (socket) => {
      const cookieHeader = socket.handshake.headers.cookie;
      const authToken =
        typeof socket.handshake.auth?.token === 'string'
          ? socket.handshake.auth.token
          : null;

      socket.on('join:admin', () => {
        if (db) {
          const owner = verifySocketAuth(db, cookieHeader, authToken, 'owner');
          if (!owner || owner.role !== 'OWNER') {
            socket.emit('auth:error', { error: 'Yêu cầu quyền Chủ Studio (OWNER).' });
            return;
          }
        }
        socket.join('admin');
      });

      socket.on('join:staff', () => {
        if (db) {
          const staff = verifySocketAuth(db, cookieHeader, authToken, 'staff');
          if (!staff) {
            socket.emit('auth:error', { error: 'Yêu cầu đăng nhập ca nhân viên (/staff).' });
            return;
          }
        }
        socket.join('staff');
      });

      socket.on('join:queue', () => {
        socket.join('queue');
      });

      // Strict room isolation for Phase 2/3 remote trigger & Kiosk
      socket.on('join:room', (payload: { roomId: string; sessionToken?: string }) => {
        if (payload?.roomId) {
          socket.join(`room:${payload.roomId}`);
        }
      });

      socket.on('join:order', (payload: { orderId: string }) => {
        if (payload?.orderId) {
          socket.join(`order:${payload.orderId}`);
        }
      });
    });
  }

  emitAdmin(event: string, payload: unknown): void {
    this.io?.to('admin').emit(event, payload);
  }

  emitStaff(event: string, payload: unknown): void {
    this.io?.to('staff').emit(event, payload);
  }

  emitQueue(event: string, payload: unknown): void {
    this.io?.to('queue').emit(event, payload);
    this.io?.to('admin').emit(event, payload);
    if (event === 'rooms:updated') {
      this.io?.to('staff').emit('staff:updated', { reason: 'rooms_updated' });
    }
  }

  emitRoom(roomId: string, event: string, payload: unknown): void {
    this.io?.to(`room:${roomId}`).emit(event, payload);
  }

  emitOrder(orderId: string, event: string, payload: unknown): void {
    this.io?.to(`order:${orderId}`).emit(event, payload);
  }

  emitAll(event: string, payload: unknown): void {
    this.io?.emit(event, payload);
  }
}

export const realtimeHub = new RealtimeHub();
