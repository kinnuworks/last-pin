// The slice of the Devvit Redis client this app uses. The real client
// (@devvit/web/server `redis`) satisfies it on Reddit; MemoryRedis does locally.

export interface TxLike {
  multi(): Promise<void>;
  exec(): Promise<unknown[]>;
  unwatch(): Promise<unknown>;
  set(key: string, value: string): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
  incrBy(key: string, value: number): Promise<unknown>;
  expire(key: string, seconds: number): Promise<unknown>;
  hSet(key: string, fieldValues: Record<string, string>): Promise<unknown>;
  hIncrBy(key: string, field: string, value: number): Promise<unknown>;
}

export interface RedisLike {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string, options?: { nx?: boolean }): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
  incrBy(key: string, value: number): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
  hGet(key: string, field: string): Promise<string | undefined>;
  hGetAll(key: string): Promise<Record<string, string>>;
  hLen(key: string): Promise<number>;
  hSet(key: string, fieldValues: Record<string, string>): Promise<number>;
  hIncrBy(key: string, field: string, value: number): Promise<number>;
  hDel(key: string, fields: string[]): Promise<number>;
  watch(...keys: string[]): Promise<TxLike>;
}
