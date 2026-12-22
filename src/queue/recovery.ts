import type pg from 'pg';
import type { DriveClient } from '../google/drive.js';
import { formatSheetWib, generateScheduleId } from '../google/format.js';
import type { PublishingLogRow, SheetsClient } from '../google/sheets.js';
import { logger } from '../logger.js';
import { cleanupOrphanMedia, removeJobMedia } from '../media/cleanup.js';
import {
  createPendingJob,
  findActiveSchedulesForContent,
  updateJobState,
  type JobRow,
} from './jobs.js';
import { isJobMissed, isSameScheduleTime } from './schedule.js';

export interface RecoveryNotifier {
  onMissedJob(job: JobRow): Promise<void>;
  onRecoveryFailed(params: { contentId: string; reason: string }): Promise<void>;
  onUncertainJob(params: { job: JobRow; containerId: string | null }): Promise<void>;
  onPublishingNeedsCheck(params: { contentId: string; containerId: string }): Promise<void>;
}

export interface RecoveryDeps {
  pool: pg.Pool;
  sheets: Pick<
    SheetsClient,
    | 'listContents'
    | 'getContentById'
    | 'updateContent'
    | 'listScheduleHistory'
    | 'appendScheduleHistory'
    | 'updateScheduleStatus'
    | 'listPublishingLogs'
    | 'updatePublishingLogResult'
  >;
  drive: Pick<DriveClient, 'moveFolder'>;
  mediaTempDir: string;
  driveFailedFolderId: string;
  lateToleranceMinutes: number;
  notifier: RecoveryNotifier;
  onVerifyUncertain?: (job: JobRow) => Promise<{ postId: string } | null>;
  now?: () => Date;
}

export interface RecoveryReport {
  orphanFilesRemoved: number;
  runningFailed: number;
  runningUncertain: number;
  pendingCancelled: number;
  pendingMissed: number;
  rebuiltPending: number;
  rebuiltMissed: number;
  publishingChecked: number;
}

function findLatestPublishingLog(
  logs: readonly PublishingLogRow[],
  contentId: string,
): PublishingLogRow | null {
  let latest: PublishingLogRow | null = null;
  let latestAttempt = -1;

  for (const log of logs) {
    if (log.CONTENT_ID.trim() !== contentId.trim()) {
      continue;
    }
    const attempt = Number.parseInt(log.ATTEMPT_NUMBER.trim() || '0', 10);
    if (attempt >= latestAttempt) {
      latestAttempt = attempt;
      latest = log;
    }
  }
  return latest;
}

export async function runStartupRecovery(deps: RecoveryDeps): Promise<RecoveryReport> {
  const now = (deps.now ?? (() => new Date()))();
  const report: RecoveryReport = {
    orphanFilesRemoved: 0,
    runningFailed: 0,
    runningUncertain: 0,
    pendingCancelled: 0,
    pendingMissed: 0,
    rebuiltPending: 0,
    rebuiltMissed: 0,
    publishingChecked: 0,
  };

  // 1. Bersihkan file media orphan kecuali milik job UNCERTAIN
  const cleanupResult = await cleanupOrphanMedia(deps.pool, deps.mediaTempDir);
  report.orphanFilesRemoved = cleanupResult.removedFiles;

  // 2. Evaluasi job RUNNING yang tertinggal
  const runningResult = await deps.pool.query<JobRow>(
    `SELECT * FROM jobs WHERE state = 'RUNNING' ORDER BY id ASC`,
  );

  for (const job of runningResult.rows) {
    if (job.publish_attempted_at === null) {
      const reason = 'Aplikasi restart saat job RUNNING sebelum media_publish dipanggil.';
      await updateJobState(deps.pool, job.id, 'FAILED', { error: reason });

      try {
        const content = await deps.sheets.getContentById(job.content_id);
        await deps.sheets.updateContent(job.content_id, {
          STATUS: 'FAILED',
          LAST_ERROR: reason,
        });
        if (job.log_id) {
          await deps.sheets.updatePublishingLogResult(job.log_id, {
            FINISHED_AT: formatSheetWib(now),
            RESULT: 'FAILED',
            ERROR_MESSAGE: reason,
          });
        }
        await deps.sheets.updateScheduleStatus(job.schedule_id, 'FAILED');
        if (content?.DRIVE_FOLDER_ID.trim()) {
          await deps.drive.moveFolder(content.DRIVE_FOLDER_ID, deps.driveFailedFolderId);
        }
      } catch (err) {
        logger.error('Gagal memperbarui Sheets/Drive saat recovery job RUNNING→FAILED', {
          jobId: job.id,
          contentId: job.content_id,
          err,
        });
      }

      await removeJobMedia(deps.pool, job.id, deps.mediaTempDir);
      await deps.notifier.onRecoveryFailed({ contentId: job.content_id, reason });
      report.runningFailed += 1;
    } else {
      // publish_attempted_at terisi -> wajib UNCERTAIN (tidak pernah auto-retry media_publish)
      await updateJobState(deps.pool, job.id, 'UNCERTAIN', {
        error: 'Aplikasi restart setelah percobaan media_publish; perlu verifikasi.',
      });

      if (job.log_id) {
        try {
          await deps.sheets.updatePublishingLogResult(job.log_id, {
            RESULT: 'UNCERTAIN',
            ERROR_MESSAGE: 'Restart setelah publish_attempted_at tercatat.',
          });
        } catch (err) {
          logger.error('Gagal memperbarui PUBLISHING_LOG menjadi UNCERTAIN', {
            logId: job.log_id,
            err,
          });
        }
      }

      if (deps.onVerifyUncertain) {
        const verified = await deps.onVerifyUncertain(job);
        if (verified) {
          const publishedAtIso = formatSheetWib(now);
          await updateJobState(deps.pool, job.id, 'DONE', {
            postId: verified.postId,
            containerId: job.container_id,
            error: null,
          });
          try {
            await deps.sheets.updateContent(job.content_id, {
              STATUS: 'PUBLISHED',
              PUBLISHED_AT: publishedAtIso,
              INSTAGRAM_POST_ID: verified.postId,
              LAST_ERROR: '',
            });
            if (job.log_id) {
              await deps.sheets.updatePublishingLogResult(job.log_id, {
                FINISHED_AT: publishedAtIso,
                RESULT: 'SUCCESS',
                INSTAGRAM_POST_ID: verified.postId,
              });
            }
            await deps.sheets.updateScheduleStatus(job.schedule_id, 'COMPLETED');
          } catch (err) {
            logger.error('Gagal memperbarui Sheets setelah verifikasi UNCERTAIN berhasil', {
              jobId: job.id,
              err,
            });
          }
          await removeJobMedia(deps.pool, job.id, deps.mediaTempDir);
          continue;
        }
      }

      await deps.notifier.onUncertainJob({
        job,
        containerId: job.container_id,
      });
      report.runningUncertain += 1;
    }
  }

  // 3. Cocokkan ulang semua job PENDING dengan Google Sheets
  const pendingResult = await deps.pool.query<JobRow>(
    `SELECT * FROM jobs WHERE state = 'PENDING' ORDER BY run_at ASC, id ASC`,
  );

  for (const job of pendingResult.rows) {
    const content = await deps.sheets.getContentById(job.content_id);
    const runAt = new Date(job.run_at);

    if (
      !content ||
      content.STATUS.trim().toUpperCase() !== 'APPROVED' ||
      !isSameScheduleTime(content.SCHEDULED_AT, runAt)
    ) {
      const reason = !content
        ? 'Baris konten dihapus dari Sheets.'
        : content.STATUS.trim().toUpperCase() !== 'APPROVED'
          ? `Status konten di Sheets bukan APPROVED (${content.STATUS}).`
          : `SCHEDULED_AT di Sheets (${content.SCHEDULED_AT}) berubah.`;
      await updateJobState(deps.pool, job.id, 'CANCELLED', { error: reason });
      report.pendingCancelled += 1;
      continue;
    }

    if (isJobMissed(runAt, now, deps.lateToleranceMinutes)) {
      await updateJobState(deps.pool, job.id, 'WAITING_USER', {
        error: `Jadwal terlewat saat aplikasi mati (> ${deps.lateToleranceMinutes} menit).`,
      });
      await deps.notifier.onMissedJob(job);
      report.pendingMissed += 1;
    }
  }

  // 4. Jika tabel jobs kosong, bangun ulang antrean dari Google Sheets
  const countRes = await deps.pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM jobs');
  const totalJobs = Number.parseInt(countRes.rows[0]?.count ?? '0', 10);

  if (totalJobs === 0) {
    const [contents, history, logs] = await Promise.all([
      deps.sheets.listContents(),
      deps.sheets.listScheduleHistory(),
      deps.sheets.listPublishingLogs(),
    ]);

    for (const content of contents) {
      const status = content.STATUS.trim().toUpperCase();

      if (status === 'APPROVED' && content.SCHEDULED_AT.trim()) {
        const parsedRunAt = new Date(content.SCHEDULED_AT.trim());
        if (Number.isNaN(parsedRunAt.getTime())) {
          logger.warn('Melewati rebuild job karena SCHEDULED_AT tidak valid', {
            contentId: content.CONTENT_ID,
            scheduledAt: content.SCHEDULED_AT,
          });
          continue;
        }

        const activeSchedules = findActiveSchedulesForContent(history, content.CONTENT_ID);
        let scheduleId = activeSchedules[activeSchedules.length - 1]?.SCHEDULE_ID;
        if (!scheduleId) {
          scheduleId = generateScheduleId(now.getTime());
          await deps.sheets.appendScheduleHistory({
            SCHEDULE_ID: scheduleId,
            CONTENT_ID: content.CONTENT_ID,
            SCHEDULED_AT: formatSheetWib(parsedRunAt),
            SCHEDULE_TYPE: 'ORIGINAL',
            CREATED_AT: formatSheetWib(now),
            SCHEDULE_STATUS: 'PENDING',
          });
        }

        const rebuiltJob = await createPendingJob(deps.pool, {
          contentId: content.CONTENT_ID,
          scheduleId,
          runAt: parsedRunAt,
        });

        if (isJobMissed(parsedRunAt, now, deps.lateToleranceMinutes)) {
          await updateJobState(deps.pool, rebuiltJob.id, 'WAITING_USER', {
            error: `Jadwal terlewat saat rebuild antrean (> ${deps.lateToleranceMinutes} menit).`,
          });
          await deps.notifier.onMissedJob(rebuiltJob);
          report.rebuiltMissed += 1;
        } else {
          report.rebuiltPending += 1;
        }
      } else if (status === 'PUBLISHING') {
        const latestLog = findLatestPublishingLog(logs, content.CONTENT_ID);
        const containerId = latestLog?.CONTAINER_ID.trim() ?? '';
        report.publishingChecked += 1;

        if (containerId) {
          await deps.notifier.onPublishingNeedsCheck({
            contentId: content.CONTENT_ID,
            containerId,
          });
        } else {
          const reason = 'Status PUBLISHING ditemukan tanpa CONTAINER_ID saat rebuild database kosong.';
          await deps.sheets.updateContent(content.CONTENT_ID, {
            STATUS: 'FAILED',
            LAST_ERROR: reason,
          });
          if (latestLog) {
            await deps.sheets.updatePublishingLogResult(latestLog.LOG_ID, {
              FINISHED_AT: formatSheetWib(now),
              RESULT: 'FAILED',
              ERROR_MESSAGE: reason,
            });
          }
          await deps.notifier.onRecoveryFailed({ contentId: content.CONTENT_ID, reason });
        }
      }
    }
  }

  logger.info('Pemulihan startup selesai', { ...report });
  return report;
}
