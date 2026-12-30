import { io, type Socket } from 'socket.io-client';

let socketInstance: Socket | null = null;

export function getAdminSocket(): Socket {
  if (!socketInstance) {
    socketInstance = io('/', {
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      withCredentials: true,
    });
    socketInstance.on('connect', () => {
      socketInstance?.emit('join:admin');
    });
  } else if (!socketInstance.connected) {
    socketInstance.connect();
  } else {
    socketInstance.emit('join:admin');
  }
  return socketInstance;
}

export function disconnectAdminSocket(): void {
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }
}
