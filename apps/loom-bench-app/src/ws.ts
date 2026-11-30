import {WS_URL} from './config';

type Listener = (msg: any) => void;
let socket: WebSocket | null = null;
const listeners = new Set<Listener>();
const pending: string[] = [];

function ensure() {
  if (socket && socket.readyState <= 1) {
    return socket;
  }
  socket = new WebSocket(WS_URL);
  socket.onopen = () => {
    for (const p of pending.splice(0)) socket?.send(p);
  };
  socket.onmessage = e => {
    let msg: any;
    try {
      msg = JSON.parse(String(e.data));
    } catch {
      return;
    }
    for (const l of listeners) l(msg);
  };
  socket.onclose = () => {
    socket = null;
  };
  return socket;
}

export function wsSend(payload: object) {
  const s = ensure();
  const text = JSON.stringify(payload);
  if (s.readyState === 1) {
    s.send(text);
  } else {
    pending.push(text);
  }
}

export function wsSubscribe(listener: Listener): () => void {
  ensure();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
