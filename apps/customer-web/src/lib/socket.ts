import { io, type Socket } from 'socket.io-client';

let socket: Socket | null = null;

export function getCustomerSocket(): Socket {
  if (!socket) {
    socket = io('/', {
      path: '/socket.io',
      transports: ['websocket', 'polling'],
    });
    socket.on('connect', () => {
      socket?.emit('join:queue');
    });
  }
  return socket;
}
