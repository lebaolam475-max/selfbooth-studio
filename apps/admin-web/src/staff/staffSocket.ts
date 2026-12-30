import { io, type Socket } from 'socket.io-client';

let staffSocket: Socket | null = null;

export function connectStaffSocket(): Socket {
  if (!staffSocket) {
    staffSocket = io('/', {
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      withCredentials: true,
    });
    staffSocket.on('connect', () => {
      staffSocket?.emit('join:staff');
    });
  } else if (!staffSocket.connected) {
    staffSocket.connect();
  } else {
    staffSocket.emit('join:staff');
  }
  return staffSocket;
}

export function disconnectStaffSocket(): void {
  if (staffSocket) {
    staffSocket.disconnect();
    staffSocket = null;
  }
}
