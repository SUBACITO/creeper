// The server of every Creeper game. The editor starts one; host `bun run server <project>` for a released game.
import { LocalDriver, LocalPresence, Server, createEndpoint, createRouter, matchMaker } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { connect } from 'node:net';
import { Accounts } from './accounts';
import { ROOM } from './name';
import { CreeperRoom, everyoneGone, type LoadGame } from './room';
import { storesIdle } from './store';

export { ROOM };
export const NET_PORT = 2567;

export interface NetServerOptions {
  /** The project of a game. A game it does not know is refused. */
  readonly game: LoadGame;
  /** For making games: what a player says about the scene counts, since theirs may not be saved, and errors of server scripts reach the players. */
  readonly developing?: boolean;
}

/** Colyseus never answers when the port is taken, so ask first whether somebody is there. */
const ensureFree = (port: number) => new Promise<void>((done, fail) => {
  const probe = connect({ port, host: '127.0.0.1' });
  probe.once('connect', () => { probe.destroy(); fail(new Error(`port ${port} is in use`)); });
  probe.once('error', () => done());
});

export async function startNetServer(port: number, hostname: string | undefined, { game: loadGame, developing = false }: NetServerOptions): Promise<{ close(): Promise<void> }> {
  await ensureFree(port);
  const server = new Server({
    transport: new WebSocketTransport({ maxPayload: 64 * 1024 }),
    presence: new LocalPresence(),
    driver: new LocalDriver(),
    greet: false,
    gracefullyShutdown: false,
  });
  // Quick play joins a room that began in the same scene. It stays that scene when a server script takes the room to another
  server.define(ROOM, class extends CreeperRoom {
    protected override loadGame = loadGame;
    protected override developing = developing;
  }).filterBy(['game', 'scene']);
  server.router = createRouter({
    account: createEndpoint('/creeper/account', { method: 'POST' }, async (context) => {
      const { game: name, how, name: player, password, token } = (context.body ?? {}) as Record<string, unknown>;
      const game = typeof name === 'string' ? await loadGame(name) : null;
      if (!game) return { problem: 'unreachable' };
      if (game.scripts.some((script) => typeof script.auth === 'function')) {
        console.error(`[server] ${game.name} has its own auth: log in at your backend, then net.connect({ token })`);
        return { problem: 'unreachable' };
      }
      const accounts = new Accounts(game.store, game.name);
      if (how === 'login') return accounts.login(player, password);
      if (how === 'register') return accounts.register(player, password);
      if (how === 'logout') await accounts.logout(token);
      return {};
    }),
    rooms: createEndpoint('/creeper/rooms', { method: 'GET' }, async (context) => {
      const game = String((context.query as Record<string, unknown> | undefined)?.game ?? '');
      const rooms = await matchMaker.query({ name: ROOM, private: false, locked: false });
      return rooms.map((room) => ({ room, about: (room.metadata ?? {}) as { game?: unknown; scene?: unknown } }))
        .filter(({ about }) => about.game === game)
        .map(({ room, about }) => ({ code: room.roomId, scene: String(about.scene ?? ''), players: room.clients, maxPlayers: room.maxClients }));
    }),
  });
  await server.listen(port, hostname);
  return {
    async close() {
      // Every player leaves, and what they have is saved
      await server.gracefullyShutdown(false);
      await everyoneGone();
      await storesIdle();
    },
  };
}
