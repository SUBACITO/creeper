// NetTransport over Colyseus.
import { Client } from '@colyseus/sdk';
import { NetError, type NetLink, type NetReason, type NetState, type NetTransport } from '../runtime/net';
import { ELSEWHERE, KICKED, LOGIN_NEEDED, ROOM } from './name';

const address = (url: string) => url || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname || 'localhost'}:2567`;

/** What Colyseus answers when a room cannot be joined. */
const INVALID_ROOM = 522;

function reasonOf(error: unknown): NetReason {
  const { code, message = '' } = (error ?? {}) as { code?: unknown; message?: string };
  if (message.includes(LOGIN_NEEDED)) return 'login';
  if (/locked|full/.test(message)) return 'full';
  if (code === INVALID_ROOM) return 'not found';
  return typeof code === 'number' && code >= 520 && code < 530 ? 'refused' : 'unreachable';
}

const pageMemory = () => { try { return globalThis.localStorage; } catch { return undefined; } };
const memory = pageMemory();

export const colyseus: NetTransport = {
  ...(memory ? { memory } : {}),
  async join({ url, how, code, ...options }) {
    if (how === 'code' && !code) throw new NetError('not found', 'no room code');
    const client = new Client(address(url));
    const room = await (how === 'code' ? client.joinById(code!, options)
      : how === 'create' ? client.create(ROOM, options)
        : client.joinOrCreate(ROOM, options)).catch((error: unknown) => {
      const reason = reasonOf(error);
      throw new NetError(reason, reason === 'unreachable' ? `no server at ${address(url)}` : error instanceof Error ? error.message : String(error));
    });
    // The server keeps the place for 15 seconds
    Object.assign(room.reconnection, { minUptime: 0, maxRetries: 8, maxDelay: 3000 });
    let state: NetState | null = null;
    // What is empty, or has nothing in view, is left out of the state
    const read = () => { state = { scene: '', players: {}, objects: {}, vars: {}, ...(room.state as unknown as { toJSON(): Partial<NetState> }).toJSON() }; };
    room.onStateChange(read);
    // Messages may come before the game listens
    const early: [string, unknown][] = [];
    let handle = (type: string, data: unknown) => { early.push([type, data]); };
    room.onMessage('*', (type, data) => handle(String(type), data));
    const link: NetLink = {
      id: room.sessionId,
      roomId: room.roomId,
      state: () => state,
      send: (type, data) => room.send(type, data),
      receive(handler) {
        handle = handler;
        for (const [type, data] of early.splice(0)) handler(type, data);
      },
      interrupted(handler) {
        room.onDrop(() => handler(true));
        room.onReconnect(() => handler(false));
      },
      closed: (handler) => { room.onLeave((closeCode) => handler(closeCode === KICKED ? 'kicked' : closeCode === ELSEWHERE ? 'elsewhere' : 'lost')); },
      leave: () => {
        globalThis.removeEventListener?.('pagehide', link.leave);
        void room.leave();
      },
    };
    // Closing or reloading the page is leaving, not a lost connection to wait for
    globalThis.addEventListener?.('pagehide', link.leave);
    return link;
  },
  async account(url, game, ask) {
    const response = await fetch(`${address(url).replace(/^ws/, 'http')}/creeper/account`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ game, ...ask }),
    });
    if (!response.ok) throw new Error(`the server answered ${response.status}`);
    return await response.json();
  },
  async rooms(url, game) {
    const response = await fetch(`${address(url).replace(/^ws/, 'http')}/creeper/rooms?game=${encodeURIComponent(game)}`);
    if (!response.ok) throw new Error(`the server answered ${response.status}`);
    return await response.json();
  },
};
