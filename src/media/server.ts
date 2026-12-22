import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';

const MEDIA_TOKEN_REGEX = /^[0-9a-f]{64}$/i;
const DEFAULT_TTL_HOURS = 24;

export function generateMediaToken(): string {
  return randomBytes(32).toString('hex');
}

export async function createMediaToken(
  pool: pg.Pool,
  jobId: number | string,
  filePath: string,
  ttlHours: number = DEFAULT_TTL_HOURS,
): Promise<{ token: string; expiresAt: Date }> {
  const token = generateMediaToken();
  const expiresAt = new Date(Date.now() + ttlHours * 60 * 60 * 1000);
  await pool.query(
    `INSERT INTO media (token, job_id, file_path, expires_at)
     VALUES ($1, $2, $3, $4)`,
    [token, jobId, path.resolve(filePath), expiresAt.toISOString()],
  );
  return { token, expiresAt };
}

export function isPathInsideDir(targetPath: string, baseDir: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  return (
    resolvedTarget === resolvedBase || resolvedTarget.startsWith(`${resolvedBase}${path.sep}`)
  );
}

export function registerMediaRoute(
  app: FastifyInstance,
  pool: pg.Pool,
  mediaTempDir: string,
): void {
  const resolvedRoot = path.resolve(mediaTempDir);

  app.get<{ Params: { token: string } }>('/media/:token', async (request, reply) => {
    const token = (request.params.token ?? '').trim();
    if (!MEDIA_TOKEN_REGEX.test(token)) {
      return reply.code(404).send({ error: 'Not Found' });
    }

    const result = await pool.query<{ file_path: string }>(
      `SELECT file_path
       FROM media
       WHERE token = $1 AND expires_at > NOW()`,
      [token],
    );

    const row = result.rows[0];
    if (!row) {
      return reply.code(404).send({ error: 'Not Found' });
    }

    const resolvedFile = path.resolve(row.file_path);
    if (!isPathInsideDir(resolvedFile, resolvedRoot)) {
      return reply.code(404).send({ error: 'Not Found' });
    }

    try {
      const fileStat = await stat(resolvedFile);
      if (!fileStat.isFile()) {
        return reply.code(404).send({ error: 'Not Found' });
      }
    } catch {
      return reply.code(404).send({ error: 'Not Found' });
    }

    return reply
      .code(200)
      .header('Content-Type', 'image/jpeg')
      .header('Cache-Control', 'private, max-age=300')
      .send(createReadStream(resolvedFile));
  });
}
