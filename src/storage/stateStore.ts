import crypto from 'crypto';
import { Pool } from 'pg';
import { StoredJobRecord } from '../types';

export interface StateStore {
  readonly backend: 'upstash-redis' | 'postgres' | 'memory';
  acquireLock(key: string, ttlSeconds: number): Promise<string | null>;
  releaseLock(key: string, token: string): Promise<void>;
  getJob(id: string): Promise<StoredJobRecord | null>;
  saveJob(record: StoredJobRecord): Promise<void>;
  getMeta(key: string): Promise<string | null>;
  setMeta(key: string, value: string): Promise<void>;
  close?(): Promise<void>;
}

/**
 * In-memory store cho unit test và dry-run local.
 */
export class MemoryStore implements StateStore {
  readonly backend = 'memory' as const;
  private locks = new Map<string, { token: string; expiresAt: number }>();
  private jobs = new Map<string, StoredJobRecord>();
  private meta = new Map<string, string>();

  async acquireLock(key: string, ttlSeconds: number): Promise<string | null> {
    const now = Date.now();
    const existing = this.locks.get(key);
    if (existing && existing.expiresAt > now) {
      return null;
    }
    const token = crypto.randomUUID();
    this.locks.set(key, { token, expiresAt: now + ttlSeconds * 1000 });
    return token;
  }

  async releaseLock(key: string, token: string): Promise<void> {
    const existing = this.locks.get(key);
    if (existing && existing.token === token) {
      this.locks.delete(key);
    }
  }

  async getJob(id: string): Promise<StoredJobRecord | null> {
    return this.jobs.get(id) ?? null;
  }

  async saveJob(record: StoredJobRecord): Promise<void> {
    this.jobs.set(record.id, record);
  }

  async getMeta(key: string): Promise<string | null> {
    return this.meta.get(key) ?? null;
  }

  async setMeta(key: string, value: string): Promise<void> {
    this.meta.set(key, value);
  }
}

/**
 * Upstash Redis REST Store (không cần TCP socket, tối ưu cho Vercel Serverless).
 */
export class UpstashRedisStore implements StateStore {
  readonly backend = 'upstash-redis' as const;
  private readonly baseUrl: string;
  private readonly token: string;

  constructor(baseUrl: string, token: string) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.token = token;
  }

  private async command<T = unknown>(args: Array<string | number>): Promise<T> {
    const res = await fetch(this.baseUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(args),
    });
    if (!res.ok) {
      throw new Error(`Upstash Redis HTTP ${res.status}`);
    }
    const data = (await res.json()) as { result: T; error?: string };
    if (data.error) {
      throw new Error(`Upstash Redis error: ${data.error}`);
    }
    return data.result;
  }

  async acquireLock(key: string, ttlSeconds: number): Promise<string | null> {
    const token = crypto.randomUUID();
    const res = await this.command<string | null>(['SET', `td:lock:${key}`, token, 'NX', 'EX', ttlSeconds]);
    return res === 'OK' ? token : null;
  }

  async releaseLock(key: string, token: string): Promise<void> {
    const current = await this.command<string | null>(['GET', `td:lock:${key}`]);
    if (current === token) {
      await this.command(['DEL', `td:lock:${key}`]);
    }
  }

  async getJob(id: string): Promise<StoredJobRecord | null> {
    const raw = await this.command<string | null>(['GET', `td:job:${id}`]);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as StoredJobRecord;
    } catch {
      return null;
    }
  }

  async saveJob(record: StoredJobRecord): Promise<void> {
    // Lưu giữ 180 ngày để chống trùng lâu dài
    await this.command(['SET', `td:job:${record.id}`, JSON.stringify(record), 'EX', 180 * 86400]);
  }

  async getMeta(key: string): Promise<string | null> {
    return this.command<string | null>(['GET', `td:meta:${key}`]);
  }

  async setMeta(key: string, value: string): Promise<void> {
    await this.command(['SET', `td:meta:${key}`, value]);
  }
}

/**
 * PostgreSQL Store (Neon / Supabase / Vercel Postgres).
 */
export class PostgresStore implements StateStore {
  readonly backend = 'postgres' as const;
  private pool: Pool;
  private initialized = false;

  constructor(databaseUrl: string) {
    this.pool = new Pool({
      connectionString: databaseUrl,
      max: 3,
      idleTimeoutMillis: 10000,
    });
  }

  private async ensureTables(): Promise<void> {
    if (this.initialized) return;
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS tuyendung_jobs (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS tuyendung_locks (
        lock_key TEXT PRIMARY KEY,
        token TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tuyendung_meta (
        meta_key TEXT PRIMARY KEY,
        meta_value TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    this.initialized = true;
  }

  async acquireLock(key: string, ttlSeconds: number): Promise<string | null> {
    await this.ensureTables();
    const token = crypto.randomUUID();
    const res = await this.pool.query(
      `
      INSERT INTO tuyendung_locks (lock_key, token, expires_at)
      VALUES ($1, $2, NOW() + ($3 || ' seconds')::INTERVAL)
      ON CONFLICT (lock_key) DO UPDATE
        SET token = EXCLUDED.token, expires_at = EXCLUDED.expires_at
        WHERE tuyendung_locks.expires_at < NOW()
      RETURNING token;
      `,
      [key, token, ttlSeconds]
    );
    return res.rows[0]?.token === token ? token : null;
  }

  async releaseLock(key: string, token: string): Promise<void> {
    await this.ensureTables();
    await this.pool.query(`DELETE FROM tuyendung_locks WHERE lock_key = $1 AND token = $2`, [key, token]);
  }

  async getJob(id: string): Promise<StoredJobRecord | null> {
    await this.ensureTables();
    const res = await this.pool.query(`SELECT payload FROM tuyendung_jobs WHERE id = $1`, [id]);
    return (res.rows[0]?.payload as StoredJobRecord | undefined) ?? null;
  }

  async saveJob(record: StoredJobRecord): Promise<void> {
    await this.ensureTables();
    await this.pool.query(
      `
      INSERT INTO tuyendung_jobs (id, source_id, payload, updated_at)
      VALUES ($1, $2, $3::jsonb, NOW())
      ON CONFLICT (id) DO UPDATE
        SET payload = EXCLUDED.payload, updated_at = NOW();
      `,
      [record.id, record.sourceId, JSON.stringify(record)]
    );
  }

  async getMeta(key: string): Promise<string | null> {
    await this.ensureTables();
    const res = await this.pool.query(`SELECT meta_value FROM tuyendung_meta WHERE meta_key = $1`, [key]);
    return (res.rows[0]?.meta_value as string | undefined) ?? null;
  }

  async setMeta(key: string, value: string): Promise<void> {
    await this.ensureTables();
    await this.pool.query(
      `
      INSERT INTO tuyendung_meta (meta_key, meta_value, updated_at)
      VALUES ($1, $2, NOW())
      ON CONFLICT (meta_key) DO UPDATE
        SET meta_value = EXCLUDED.meta_value, updated_at = NOW();
      `,
      [key, value]
    );
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export function createStateStore(env: NodeJS.ProcessEnv = process.env): StateStore {
  if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) {
    return new UpstashRedisStore(env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN);
  }
  if (env.DATABASE_URL) {
    return new PostgresStore(env.DATABASE_URL);
  }
  return new MemoryStore();
}
