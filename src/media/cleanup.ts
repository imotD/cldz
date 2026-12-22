import { mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import type pg from 'pg';
import { logger } from '../logger.js';
import { isPathInsideDir } from './server.js';

export async function removeJobMedia(
  pool: pg.Pool,
  jobId: number | string,
  mediaTempDir: string,
): Promise<void> {
  const result = await pool.query<{ file_path: string }>(
    `DELETE FROM media
     WHERE job_id = $1
     RETURNING file_path`,
    [jobId],
  );

  for (const row of result.rows) {
    const resolved = path.resolve(row.file_path);
    if (isPathInsideDir(resolved, mediaTempDir)) {
      await rm(resolved, { force: true });
    }
  }

  const jobDir = path.resolve(mediaTempDir, `job-${jobId}`);
  if (isPathInsideDir(jobDir, mediaTempDir)) {
    await rm(jobDir, { recursive: true, force: true });
  }
}

export async function cleanupExpiredMedia(
  pool: pg.Pool,
  mediaTempDir: string,
): Promise<number> {
  const result = await pool.query<{ file_path: string }>(
    `DELETE FROM media m
     USING jobs j
     WHERE m.job_id = j.id
       AND m.expires_at <= NOW()
       AND j.state <> 'UNCERTAIN'
     RETURNING m.file_path`,
  );

  for (const row of result.rows) {
    const resolved = path.resolve(row.file_path);
    if (isPathInsideDir(resolved, mediaTempDir)) {
      await rm(resolved, { force: true });
    }
  }

  return result.rows.length;
}

async function listFilesRecursive(dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFilesRecursive(fullPath)));
    } else {
      files.push(fullPath);
    }
  }
  return files;
}

async function removeEmptyDirsRecursive(dir: string, rootDir: string): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (entry.isDirectory()) {
      await removeEmptyDirsRecursive(path.join(dir, entry.name), rootDir);
    }
  }

  if (path.resolve(dir) !== path.resolve(rootDir)) {
    const remaining = await readdir(dir);
    if (remaining.length === 0) {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

export async function cleanupOrphanMedia(
  pool: pg.Pool,
  mediaTempDir: string,
): Promise<{ removedFiles: number; protectedFiles: number }> {
  const resolvedRoot = path.resolve(mediaTempDir);
  await mkdir(resolvedRoot, { recursive: true });

  // Lindungi seluruh file yang dimiliki job UNCERTAIN
  const protectedResult = await pool.query<{ file_path: string }>(
    `SELECT m.file_path
     FROM media m
     INNER JOIN jobs j ON j.id = m.job_id
     WHERE j.state = 'UNCERTAIN'`,
  );
  const protectedPaths = new Set(protectedResult.rows.map((row) => path.resolve(row.file_path)));

  // Hapus baris media non-UNCERTAIN (startup recovery menghapus file yatim di luar UNCERTAIN)
  await pool.query(
    `DELETE FROM media m
     USING jobs j
     WHERE m.job_id = j.id
       AND j.state <> 'UNCERTAIN'`,
  );

  const diskFiles = await listFilesRecursive(resolvedRoot);
  let removedFiles = 0;

  for (const filePath of diskFiles) {
    const resolvedFile = path.resolve(filePath);
    if (protectedPaths.has(resolvedFile)) {
      continue;
    }
    if (isPathInsideDir(resolvedFile, resolvedRoot)) {
      await rm(resolvedFile, { force: true });
      removedFiles += 1;
    }
  }

  await removeEmptyDirsRecursive(resolvedRoot, resolvedRoot);

  logger.info('Pembersihan media orphan saat startup selesai', {
    removedFiles,
    protectedFiles: protectedPaths.size,
  });

  return { removedFiles, protectedFiles: protectedPaths.size };
}
