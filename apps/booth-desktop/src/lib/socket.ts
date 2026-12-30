import { io, type Socket } from 'socket.io-client';
import { normalizeServerUrl } from './config';

export type LanConnectionState = 'connected' | 'reconnecting' | 'disconnected';

export function createRoomSocket(
  serverUrl: string,
  roomId: string,
  callbacks: {
    onStateChange: (state: LanConnectionState, attempt?: number) => void;
    onConnectedOrReconnected: () => void;
  }
): Socket {
  const target = normalizeServerUrl(serverUrl) || '/';

  const socket = io(target, {
    path: '/socket.io',
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    randomizationFactor: 0.3,
    timeout: 8000,
  });

  socket.on('connect', () => {
    socket.emit('join:room', { roomId });
    callbacks.onStateChange('connected');
    callbacks.onConnectedOrReconnected();
  });

  socket.on('disconnect', () => {
    callbacks.onStateChange('reconnecting');
  });

  socket.on('connect_error', () => {
    callbacks.onStateChange('reconnecting');
  });

  socket.io.on('reconnect_attempt', (attempt: number) => {
    callbacks.onStateChange('reconnecting', attempt);
  });

  socket.io.on('reconnect', () => {
    socket.emit('join:room', { roomId });
    callbacks.onStateChange('connected');
    callbacks.onConnectedOrReconnected();
  });

  return socket;
}
