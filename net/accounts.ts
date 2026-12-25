// Names and passwords of the players of a game.
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { LoginProblem } from '../runtime/net';
import type { Store } from './store';

interface Account { readonly id: string; readonly name: string; readonly salt: string; readonly hash: string }
interface Session { readonly id: string; readonly name: string; readonly until: number }
export interface LoggedIn { readonly id: string; readonly name: string }
export type LoginAnswer = { readonly name: string; readonly token: string } | { readonly problem: LoginProblem };

const DAY = 86_400_000;
/** Days a player stays logged in without playing. */
const STAY = 30;
const MIN_PASSWORD = 8;
/** Tries a minute, for one name. */
const TRIES = 10;
/** New accounts a minute, for one game. */
const NEW_ACCOUNTS = 60;
/** Passwords waiting to be checked. Each takes a moment of the processor, on purpose. */
const MAX_WAITING = 50;

let waiting = 0;
let last: Promise<unknown> = Promise.resolve();

/** One at a time, so that many logins do not slow the rooms down. */
function hashOf(password: string, salt: string): Promise<Buffer> {
  waiting++;
  const hash = last.then(() => new Promise<Buffer>((done, fail) => {
    scrypt(password.normalize('NFKC'), salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 2 ** 26 }, (error, key) => (error ? fail(error) : done(key)));
  })).finally(() => { waiting--; });
  last = hash.catch(() => {});
  return hash;
}

const tries = new Map<string, { count: number; until: number }>();
function mayTry(what: string, most: number): boolean {
  const now = Date.now();
  if (tries.size > 10_000) for (const [key, { until }] of tries) if (until < now) tries.delete(key);
  const entry = tries.get(what);
  if (!entry || entry.until < now) tries.set(what, { count: 1, until: now + 60_000 });
  else if (++entry.count > most) return false;
  return true;
}

/** `An` and `an` are one name. */
const keyOf = (name: string) => `accounts/${name.toLowerCase()}`;
// What the store holds does not let anyone in
const sessionOf = (token: string) => `sessions/${createHash('sha256').update(token).digest('hex')}`;

export class Accounts {
  constructor(private readonly store: Store, private readonly game: string) {}

  async register(name: unknown, password: unknown): Promise<LoginAnswer> {
    const wanted = typeof name === 'string' ? name.normalize('NFKC').trim() : '';
    if (!/^[\p{L}\p{M}\p{N}_ .-]{2,24}$/u.test(wanted)) return { problem: 'bad name' };
    if (typeof password !== 'string' || password.length < MIN_PASSWORD || password.length > 200) return { problem: 'weak password' };
    if (await this.store.get(keyOf(wanted))) return { problem: 'taken' };
    if (waiting >= MAX_WAITING || !mayTry(`new ${this.game}`, NEW_ACCOUNTS)) return { problem: 'wait' };
    const salt = randomBytes(16).toString('hex');
    const made: Account = { id: randomUUID(), name: wanted, salt, hash: (await hashOf(password, salt)).toString('hex') };
    // Somebody may have taken the name meanwhile
    const kept = await this.store.change(keyOf(wanted), (present: Account | undefined) => present ?? made);
    return kept.id === made.id ? this.enter(made) : { problem: 'taken' };
  }

  async login(name: unknown, password: unknown): Promise<LoginAnswer> {
    if (typeof name !== 'string' || name.length > 100 || typeof password !== 'string' || password.length > 200) return { problem: 'wrong' };
    const key = keyOf(name.normalize('NFKC').trim());
    if (waiting >= MAX_WAITING || !mayTry(`${this.game} ${key}`, TRIES)) return { problem: 'wait' };
    const account = await this.store.get(key) as Account | undefined;
    // As slow for a name that does not exist, which tells nobody who plays here
    const hash = await hashOf(password, account?.salt ?? 'nobody');
    if (!account || !timingSafeEqual(hash, Buffer.from(account.hash, 'hex'))) return { problem: 'wrong' };
    return this.enter(account);
  }

  async logout(token: unknown): Promise<void> {
    if (typeof token === 'string') await this.store.set(sessionOf(token), undefined);
  }

  /** Who has this token. */
  async find(token: string): Promise<LoggedIn | null> {
    const key = sessionOf(token);
    const session = await this.store.get(key) as Session | undefined;
    if (!session) return null;
    const left = session.until - Date.now();
    if (left <= 0) {
      await this.store.set(key, undefined);
      return null;
    }
    if (left < (STAY - 1) * DAY) await this.store.set(key, { ...session, until: Date.now() + STAY * DAY });
    return { id: session.id, name: session.name };
  }

  private async enter({ id, name }: Account): Promise<LoginAnswer> {
    const token = randomBytes(32).toString('base64url');
    await this.store.set(sessionOf(token), { id, name, until: Date.now() + STAY * DAY } satisfies Session);
    return { name, token };
  }
}
