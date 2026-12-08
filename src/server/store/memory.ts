// In-memory stand-in for the Devvit Redis client, used by the local harness and
// the server tests. It covers only the calls this app makes, and it keeps the
// part that matters most: WATCH/MULTI/EXEC aborts when a watched key changed.
// On Reddit the real client is used; nothing here runs there.

import type { RedisLike, TxLike } from './types.ts';

type Value =
  { kind: 'str'; v: string } | { kind: 'hash'; v: Map<string, string> };

export class MemoryRedis implements RedisLike {
  private data = new Map<string, Value>();
  private versions = new Map<string, number>();
  private expiries = new Map<string, number>();
  /** How many EXECs were aborted because a watched key changed. */
  conflicts = 0;

  private bump(key: string) {
    this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
  }

  private live(key: string): Value | undefined {
    const exp = this.expiries.get(key);
    if (exp !== undefined && Date.now() >= exp) {
      this.data.delete(key);
      this.expiries.delete(key);
      this.bump(key);
    }
    return this.data.get(key);
  }

  private hash(key: string, create: boolean): Map<string, string> | undefined {
    const cur = this.live(key);
    if (cur?.kind === 'hash') return cur.v;
    if (cur) throw new Error(`WRONGTYPE ${key}`);
    if (!create) return undefined;
    const m = new Map<string, string>();
    this.data.set(key, { kind: 'hash', v: m });
    return m;
  }

  version(key: string): number {
    this.live(key);
    return this.versions.get(key) ?? 0;
  }

  async get(key: string) {
    const cur = this.live(key);
    if (cur && cur.kind !== 'str') throw new Error(`WRONGTYPE ${key}`);
    return cur?.v;
  }

  async set(key: string, value: string, options?: { nx?: boolean }) {
    return this.setSync(key, value, options);
  }

  setSync(key: string, value: string, options?: { nx?: boolean }) {
    if (options?.nx && this.live(key)) return '';
    this.data.set(key, { kind: 'str', v: value });
    this.expiries.delete(key);
    this.bump(key);
    return 'OK';
  }

  async del(...keys: string[]) {
    this.delSync(...keys);
  }

  delSync(...keys: string[]) {
    for (const k of keys) {
      if (this.data.delete(k)) this.bump(k);
      this.expiries.delete(k);
    }
  }

  async incrBy(key: string, value: number) {
    return this.incrBySync(key, value);
  }

  incrBySync(key: string, value: number) {
    const cur = this.live(key);
    if (cur && cur.kind !== 'str') throw new Error(`WRONGTYPE ${key}`);
    const next = (cur ? parseInt(cur.v, 10) : 0) + value;
    const exp = this.expiries.get(key);
    this.setSync(key, String(next));
    if (exp !== undefined) this.expiries.set(key, exp);
    return next;
  }

  async expire(key: string, seconds: number) {
    this.expireSync(key, seconds);
  }

  expireSync(key: string, seconds: number) {
    if (this.live(key)) this.expiries.set(key, Date.now() + seconds * 1000);
  }

  async hLen(key: string) {
    return this.hash(key, false)?.size ?? 0;
  }

  async hGet(key: string, field: string) {
    return this.hash(key, false)?.get(field);
  }

  async hGetAll(key: string) {
    return Object.fromEntries(
      this.hash(key, false) ?? new Map<string, string>()
    );
  }

  async hSet(key: string, fieldValues: Record<string, string>) {
    return this.hSetSync(key, fieldValues);
  }

  hSetSync(key: string, fieldValues: Record<string, string>) {
    const h = this.hash(key, true)!;
    let added = 0;
    for (const [f, v] of Object.entries(fieldValues)) {
      if (!h.has(f)) added++;
      h.set(f, v);
    }
    this.bump(key);
    return added;
  }

  async hIncrBy(key: string, field: string, value: number) {
    return this.hIncrBySync(key, field, value);
  }

  hIncrBySync(key: string, field: string, value: number) {
    const h = this.hash(key, true)!;
    const next = (h.has(field) ? parseInt(h.get(field)!, 10) : 0) + value;
    h.set(field, String(next));
    this.bump(key);
    return next;
  }

  async hDel(key: string, fields: string[]) {
    const h = this.hash(key, false);
    let n = 0;
    for (const f of fields) if (h?.delete(f)) n++;
    if (n) this.bump(key);
    return n;
  }

  async watch(...keys: string[]): Promise<TxLike> {
    return new MemoryTx(this, keys);
  }
}

class MemoryTx implements TxLike {
  private seen: Map<string, number>;
  private queued: (() => unknown)[] | null = null;
  private done = false;

  private db: MemoryRedis;

  constructor(db: MemoryRedis, keys: string[]) {
    this.db = db;
    this.seen = new Map(keys.map((k) => [k, db.version(k)]));
  }

  async multi() {
    this.queued = [];
  }

  async unwatch() {
    this.done = true;
    return this;
  }

  private q(fn: () => unknown) {
    if (!this.queued) throw new Error('command queued before MULTI');
    this.queued.push(fn);
  }

  async set(key: string, value: string) {
    this.q(() => this.db.setSync(key, value));
  }
  async del(...keys: string[]) {
    this.q(() => this.db.delSync(...keys));
  }
  async incrBy(key: string, value: number) {
    this.q(() => this.db.incrBySync(key, value));
  }
  async expire(key: string, seconds: number) {
    this.q(() => this.db.expireSync(key, seconds));
  }
  async hSet(key: string, fieldValues: Record<string, string>) {
    this.q(() => this.db.hSetSync(key, fieldValues));
  }
  async hIncrBy(key: string, field: string, value: number) {
    this.q(() => this.db.hIncrBySync(key, field, value));
  }

  async exec(): Promise<unknown[]> {
    if (this.done) throw new Error('EXEC after UNWATCH');
    if (!this.queued) throw new Error('EXEC without MULTI');
    this.done = true;
    for (const [k, v] of this.seen) {
      if (this.db.version(k) !== v) {
        this.db.conflicts++;
        // The real client is reported to throw on a WATCH abort; mirror that.
        throw new Error('ERR transaction aborted: watched key changed');
      }
    }
    // Synchronous from the version check to the last write: no other caller can run
    // in between, so the transaction is atomic.
    return this.queued.map((fn) => fn());
  }
}
