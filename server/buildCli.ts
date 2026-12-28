// `bun run build <project folder>`: what Build in the editor does, for a machine without it such as CI.
import path from 'node:path';
import { buildGame } from './build';
import { loadProject } from './projects';

const folder = process.argv[2];
if (!folder) {
  console.error('Say which game: bun run build path/to/project');
  process.exit(1);
}
// The build only needs the files of the scripts, not an address for a browser
const modules = { add() {}, urlOf: (file: string) => file, check: async () => null };
const built = await buildGame(await loadProject('game', path.resolve(folder)), modules);
console.log(`Game: ${built.folder}${built.server ? `\nServer: ${built.server}` : ''}`);
process.exit(0);
