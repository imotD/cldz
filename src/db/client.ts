import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { logger } from '../logger.js';

const { Pool } = pg;

export const ADVISORY_LOCK_ID = 728391001;

const DEFAULT_MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

export function createDbPool(connectionString: string): pg.Pool {
  const pool = new Pool({ connectionString });
  pool.on('error', (err) => {
    logger.error('Kesalahan tak terduga pada koneksi pool PostgreSQL', { err });
  });
  return pool;
}

export async function checkDbHealth(pool: pg.Pool): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch (err) {
    logger.error('Healthcheck PostgreSQL gagal', { err });
    return false;
  }
}

export async function runMigrations(
  pool: pg.Pool,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): Promise<string[]> {
  const client = await pool.connect();
  const applied: string[] = [];

  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const files = (await readdir(migrationsDir))
      .filter((file) => file.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));

    const existingResult = await client.query<{ version: string }>(
      'SELECT version FROM schema_migrations',
    );
    const existing = new Set(existingResult.rows.map((row) => row.version));

    for (const file of files) {
      if (existing.has(file)) {
        continue;
      }

      const sql = await readFile(path.join(migrationsDir, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
        await client.query('COMMIT');
        applied.push(file);
        logger.info('Migrasi database diterapkan', { version: file });
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }

    return applied;
  } finally {
    client.release();
  }
}
