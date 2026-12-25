// `bun run server <project folder…>`: the server of released games.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { hostGames } from './host';
import { loadNetGame } from './project';

const folders = process.argv.slice(2);
if (!folders.length) {
  console.error('Say which games: bun run server path/to/project');
  process.exit(1);
}
await hostGames(await Promise.all(folders.map((folder) => loadNetGame(path.resolve(folder), (file) => import(pathToFileURL(file).href)))));
