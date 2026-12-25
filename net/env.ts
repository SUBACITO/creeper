// Settings of the machine a server runs on, such as the address and key of a backend.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

/** What came from a file. The rest was set by whoever started the server, and wins. */
const fromFile = new Map<string, string>();

/** Take in the `.env` file of a folder, again when it changed. */
export function readEnv(dir: string): void {
  let text: string;
  try {
    text = readFileSync(path.join(dir, '.env'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return;
  }
  for (const [key, value] of Object.entries(parseEnv(text))) {
    if (value === undefined || (process.env[key] !== undefined && process.env[key] !== fromFile.get(key))) continue;
    process.env[key] = value;
    fromFile.set(key, value);
  }
}
