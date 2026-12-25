// Runs the server of released games until it is told to stop.
import type { NetGame } from './game';
import { NET_PORT, startNetServer } from './server';

export async function hostGames(games: readonly NetGame[]): Promise<void> {
  const byName = new Map(games.map((game) => [game.name, game]));
  for (const { name, scenes, scripts } of games) {
    console.log(`${name}: ${scenes.size} scenes, ${scripts.map((script) => script.name).join(', ') || 'no server scripts'}`);
  }
  const port = Number(process.env.PORT) || NET_PORT;
  const server = await startNetServer(port, undefined, { game: async (name) => byName.get(name) ?? null });
  console.log(`Creeper server on port ${port}`);
  let stopping = false;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) {
    process.on(signal, () => {
      if (stopping) process.exit(1);
      stopping = true;
      console.log('Saving, then stopping');
      void server.close().finally(() => process.exit(0));
    });
  }
}
