import { io } from 'socket.io-client';
import { getStoredToken } from './services/apiClient';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || undefined;

/**
 * Shared Socket.IO client instance configured to align with backend
 * socketAuthMiddleware (`handshake.auth.token`) and Vite/Express CORS rules.
 */
export const socket = io(SOCKET_URL, {
  autoConnect: false,
  withCredentials: true,
  transports: ['websocket', 'polling'],
  reconnection: true,
  reconnectionAttempts: 10,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
  timeout: 10000,
  auth: (cb) => {
    const token = getStoredToken();
    cb(token ? { token } : {});
  },
});

/**
 * Updates the token sent on subsequent Socket.IO handshakes / reconnects.
 */
export function updateSocketAuth(token) {
  socket.auth = token ? { token } : {};
}

/**
 * Connects the shared Socket.IO client using the latest stored or supplied JWT.
 */
export function connectSocket(tokenOverride = null) {
  const token = tokenOverride ?? getStoredToken();
  updateSocketAuth(token);

  if (!socket.connected) {
    socket.connect();
  }
  return socket;
}

/**
 * Gracefully disconnects the Socket.IO client.
 */
export function disconnectSocket() {
  if (socket.connected || socket.active) {
    socket.disconnect();
  }
}

/**
 * Emits a Socket.IO event expecting a backend callback ack `{ ok, ... }`.
 */
export function emitWithAck(eventName, payload = {}, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    if (!socket.connected) {
      reject(new Error('Socket is not connected to the race server.'));
      return;
    }

    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`Server timed out responding to "${eventName}".`));
    }, timeoutMs);

    socket.emit(eventName, payload, (ack) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      if (ack && ack.ok === false) {
        const err = new Error(ack.error || `Event "${eventName}" failed.`);
        err.ack = ack;
        reject(err);
        return;
      }

      resolve(ack || { ok: true });
    });
  });
}

export default socket;
