import type pg from 'pg';
import type { DriveClient } from '../google/drive.js';
import { formatSheetWib, generateScheduleId } from '../google/format.js';
import type { PublishingLogRow, ScheduleHistoryRow, SheetsClient } from '../google/sheets.js';
import { logger } from '../logger.js';

export type JobState =
  | 'PENDING'
  | 'RUNNING'
  | 'WAITING_USER'
  | 'UNCERTAIN'
  | 'DONE'
  | 'FAILED'
  | 'CANCELLED';

export interface JobRow {
  id: string;
  content_id: string;
  schedule_id: string;
  run_at: Date;
  state: JobState;
  container_id: string | null;
  post_id: string | null;
  log_id: string | null;
  publish_attempted_at: Date | null;
  error: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface WorkflowDeps {
  pool: pg.Pool;
  sheets: Pick<
    SheetsClient,
    | 'getContentById'
    | 'updateContent'
    | 'listScheduleHistory'
    | 'appendScheduleHistory'
    | 'updateScheduleStatus'
  >;
  drive: Pick<DriveClient, 'moveFolder'>;
  driveApprovedFolderId: string;
}

export function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === '23505'
  );
}

export async function createPendingJob(
  pool: pg.Pool,
  params: { contentId: string; scheduleId: string; runAt: Date },
): Promise<JobRow> {
  const result = await pool.query<JobRow>(
    `INSERT INTO jobs (content_id, schedule_id, run_at, state)
     VALUES ($1, $2, $3, 'PENDING')
     RETURNING *`,
    [params.contentId, params.scheduleId, params.runAt.toISOString()],
  );
  return result.rows[0]!;
}

export async function getActiveJobByContentId(
  pool: pg.Pool,
  contentId: string,
): Promise<JobRow | null> {
  const result = await pool.query<JobRow>(
    `SELECT *
     FROM jobs
     WHERE content_id = $1
       AND state IN ('PENDING', 'RUNNING', 'WAITING_USER', 'UNCERTAIN')
     ORDER BY id DESC
     LIMIT 1`,
    [contentId],
  );
  return result.rows[0] ?? null;
}

export async function updateJobState(
  pool: pg.Pool,
  jobId: string,
  state: JobState,
  extra?: {
    error?: string | null;
    logId?: string | null;
    containerId?: string | null;
    postId?: string | null;
  },
): Promise<void> {
  const sets: string[] = ['state = $2', 'updated_at = NOW()'];
  const values: unknown[] = [jobId, state];
  let idx = 3;

  if (extra?.error !== undefined) {
    sets.push(`error = $${idx++}`);
    values.push(extra.error);
  }
  if (extra?.logId !== undefined) {
    sets.push(`log_id = $${idx++}`);
    values.push(extra.logId);
  }
  if (extra?.containerId !== undefined) {
    sets.push(`container_id = $${idx++}`);
    values.push(extra.containerId);
  }
  if (extra?.postId !== undefined) {
    sets.push(`post_id = $${idx++}`);
    values.push(extra.postId);
  }

  await pool.query(`UPDATE jobs SET ${sets.join(', ')} WHERE id = $1`, values);
}

export async function cancelActiveJobsForContent(
  pool: pg.Pool,
  contentId: string,
  allowedStates: readonly JobState[],
  reason: string,
): Promise<number> {
  const result = await pool.query(
    `UPDATE jobs
     SET state = 'CANCELLED', error = $3, updated_at = NOW()
     WHERE content_id = $1
       AND state = ANY($2::text[])`,
    [contentId, allowedStates, reason],
  );
  return result.rowCount ?? 0;
}

export async function findDuePendingJobs(pool: pg.Pool): Promise<JobRow[]> {
  const result = await pool.query<JobRow>(
    `SELECT *
     FROM jobs
     WHERE state = 'PENDING'
       AND run_at <= NOW()
     ORDER BY run_at ASC, id ASC`,
  );
  return result.rows;
}

export function findActiveSchedulesForContent(
  history: readonly ScheduleHistoryRow[],
  contentId: string,
): ScheduleHistoryRow[] {
  return history.filter(
    (row) =>
      row.CONTENT_ID.trim() === contentId.trim() &&
      row.SCHEDULE_STATUS.trim().toUpperCase() === 'PENDING',
  );
}

export function computeNextAttemptNumber(
  logs: readonly PublishingLogRow[],
  contentId: string,
): number {
  let maxAttempt = 0;
  for (const log of logs) {
    if (log.CONTENT_ID.trim() !== contentId.trim()) {
      continue;
    }
    const parsed = Number.parseInt(log.ATTEMPT_NUMBER.trim(), 10);
    if (Number.isFinite(parsed) && parsed > maxAttempt) {
      maxAttempt = parsed;
    }
  }
  return maxAttempt + 1;
}

export async function supersedePendingSchedules(
  sheets: Pick<SheetsClient, 'listScheduleHistory' | 'updateScheduleStatus'>,
  contentId: string,
): Promise<void> {
  const history = await sheets.listScheduleHistory();
  const active = findActiveSchedulesForContent(history, contentId);
  for (const row of active) {
    await sheets.updateScheduleStatus(row.SCHEDULE_ID, 'SUPERSEDED');
  }
}

export async function scheduleOriginalContent(
  deps: WorkflowDeps,
  contentId: string,
  runAt: Date,
  now: Date = new Date(),
): Promise<{ scheduleId: string; scheduledAtIso: string; job: JobRow }> {
  const content = await deps.sheets.getContentById(contentId);
  if (!content) {
    throw new Error(`Konten ${contentId} tidak ditemukan di Sheets.`);
  }
  if (content.STATUS.trim().toUpperCase() !== 'APPROVED') {
    throw new Error(`Konten ${contentId} harus berstatus APPROVED untuk dijadwalkan (saat ini: ${content.STATUS}).`);
  }

  const existingActive = await getActiveJobByContentId(deps.pool, contentId);
  if (existingActive) {
    throw new Error(`Konten ${contentId} sudah memiliki job aktif (${existingActive.state}).`);
  }

  const scheduleId = generateScheduleId(now.getTime());
  const scheduledAtIso = formatSheetWib(runAt);
  const createdAtIso = formatSheetWib(now);

  await deps.sheets.appendScheduleHistory({
    SCHEDULE_ID: scheduleId,
    CONTENT_ID: contentId,
    SCHEDULED_AT: scheduledAtIso,
    SCHEDULE_TYPE: 'ORIGINAL',
    CREATED_AT: createdAtIso,
    SCHEDULE_STATUS: 'PENDING',
  });
  await deps.sheets.updateContent(contentId, {
    SCHEDULED_AT: scheduledAtIso,
  });

  const job = await createPendingJob(deps.pool, {
    contentId,
    scheduleId,
    runAt,
  });

  return { scheduleId, scheduledAtIso, job };
}

export async function rescheduleMissedContent(
  deps: WorkflowDeps,
  contentId: string,
  runAt: Date,
  now: Date = new Date(),
): Promise<{ scheduleId: string; scheduledAtIso: string; job: JobRow }> {
  const content = await deps.sheets.getContentById(contentId);
  if (!content) {
    throw new Error(`Konten ${contentId} tidak ditemukan di Sheets.`);
  }
  if (content.STATUS.trim().toUpperCase() !== 'APPROVED') {
    throw new Error(`Konten ${contentId} harus berstatus APPROVED untuk dijadwalkan ulang (saat ini: ${content.STATUS}).`);
  }

  const activeJob = await getActiveJobByContentId(deps.pool, contentId);
  if (activeJob && activeJob.state !== 'WAITING_USER' && activeJob.state !== 'PENDING') {
    throw new Error(`Konten ${contentId} sedang dalam status job ${activeJob.state} dan tidak dapat dijadwalkan ulang.`);
  }

  await supersedePendingSchedules(deps.sheets, contentId);
  await cancelActiveJobsForContent(
    deps.pool,
    contentId,
    ['WAITING_USER', 'PENDING'],
    'Digantikan jadwal baru (RESCHEDULE)',
  );

  const scheduleId = generateScheduleId(now.getTime());
  const scheduledAtIso = formatSheetWib(runAt);
  const createdAtIso = formatSheetWib(now);

  // RETRY_COUNT tidak bertambah pada RESCHEDULE
  await deps.sheets.appendScheduleHistory({
    SCHEDULE_ID: scheduleId,
    CONTENT_ID: contentId,
    SCHEDULED_AT: scheduledAtIso,
    SCHEDULE_TYPE: 'RESCHEDULE',
    CREATED_AT: createdAtIso,
    SCHEDULE_STATUS: 'PENDING',
  });
  await deps.sheets.updateContent(contentId, {
    SCHEDULED_AT: scheduledAtIso,
  });

  const job = await createPendingJob(deps.pool, {
    contentId,
    scheduleId,
    runAt,
  });

  return { scheduleId, scheduledAtIso, job };
}

export async function scheduleRetryContent(
  deps: WorkflowDeps,
  contentId: string,
  runAt: Date,
  now: Date = new Date(),
): Promise<{ scheduleId: string; scheduledAtIso: string; retryCount: number; job: JobRow }> {
  const content = await deps.sheets.getContentById(contentId);
  if (!content) {
    throw new Error(`Konten ${contentId} tidak ditemukan di Sheets.`);
  }
  if (content.STATUS.trim().toUpperCase() !== 'FAILED') {
    throw new Error(`Retry hanya dapat dilakukan untuk konten berstatus FAILED (saat ini: ${content.STATUS}).`);
  }

  const activeJob = await getActiveJobByContentId(deps.pool, contentId);
  if (activeJob) {
    throw new Error(`Konten ${contentId} masih memiliki job aktif (${activeJob.state}).`);
  }

  await supersedePendingSchedules(deps.sheets, contentId);

  const currentRetry = Number.parseInt(content.RETRY_COUNT.trim() || '0', 10);
  const nextRetry = (Number.isFinite(currentRetry) ? currentRetry : 0) + 1;
  const scheduleId = generateScheduleId(now.getTime());
  const scheduledAtIso = formatSheetWib(runAt);
  const createdAtIso = formatSheetWib(now);

  if (content.DRIVE_FOLDER_ID.trim()) {
    try {
      await deps.drive.moveFolder(content.DRIVE_FOLDER_ID, deps.driveApprovedFolderId);
    } catch (err) {
      logger.error('Gagal memindahkan folder Drive saat Retry ke APPROVED', {
        contentId,
        err,
      });
      throw new Error('Gagal memindahkan folder Drive dari FAILED ke APPROVED.');
    }
  }

  await deps.sheets.updateContent(contentId, {
    STATUS: 'APPROVED',
    RETRY_COUNT: String(nextRetry),
    SCHEDULED_AT: scheduledAtIso,
    LAST_ERROR: '',
  });
  await deps.sheets.appendScheduleHistory({
    SCHEDULE_ID: scheduleId,
    CONTENT_ID: contentId,
    SCHEDULED_AT: scheduledAtIso,
    SCHEDULE_TYPE: 'RETRY',
    CREATED_AT: createdAtIso,
    SCHEDULE_STATUS: 'PENDING',
  });

  const job = await createPendingJob(deps.pool, {
    contentId,
    scheduleId,
    runAt,
  });

  return { scheduleId, scheduledAtIso, retryCount: nextRetry, job };
}
