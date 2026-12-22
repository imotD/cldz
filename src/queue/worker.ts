import type pg from 'pg';
import type { AppConfig } from '../config.js';
import { ADVISORY_LOCK_ID } from '../db/client.js';
import type { DriveClient } from '../google/drive.js';
import { formatSheetWib, generateLogId } from '../google/format.js';
import type { ContentRow, SheetsClient } from '../google/sheets.js';
import { logger } from '../logger.js';
import { UncertainPublishError } from '../instagram/publish.js';
import { removeJobMedia } from '../media/cleanup.js';
import { downloadContentSlides } from '../media/downloader.js';
import { createMediaToken } from '../media/server.js';
import { validateDownloadedAssets, type DownloadedSlide } from '../media/validator.js';
import { computeNextAttemptNumber, updateJobState, type JobRow } from './jobs.js';
import { isSameScheduleTime } from './schedule.js';

export interface PublishOutcome {
  postId: string;
  containerId?: string;
}

export interface ContentPublisher {
  publish(params: {
    job: JobRow;
    content: ContentRow;
    slides: DownloadedSlide[];
    mediaUrls: string[];
  }): Promise<PublishOutcome>;
}

export interface WorkerNotifier {
  onPublished(params: {
    content: ContentRow;
    postId: string;
    publishedAtIso: string;
    dryRun: boolean;
  }): Promise<void>;
  onFailed(params: {
    content: ContentRow;
    errorMessage: string;
    isValidationFailure: boolean;
  }): Promise<void>;
  onCancelled(params: {
    contentId: string;
    reason: string;
  }): Promise<void>;
  onUncertainJob?(params: { job: JobRow; containerId: string | null }): Promise<void>;
}

export interface UncertainVerifyHookParams {
  job: JobRow;
  content: ContentRow;
  logId: string;
  containerId: string | null;
}

export interface WorkerDeps {
  pool: pg.Pool;
  sheets: Pick<
    SheetsClient,
    | 'getContentById'
    | 'updateContent'
    | 'listPublishingLogs'
    | 'appendPublishingLog'
    | 'updatePublishingLogResult'
    | 'updateScheduleStatus'
  >;
  drive: Pick<DriveClient, 'listFilesInFolder' | 'downloadFile' | 'moveFolder'>;
  config: Pick<
    AppConfig,
    | 'dryRun'
    | 'mediaTempDir'
    | 'mediaMaxBytes'
    | 'publicBaseUrl'
    | 'drivePublishedFolderId'
    | 'driveFailedFolderId'
  >;
  notifier: WorkerNotifier;
  publisher?: ContentPublisher;
  onUncertain?: (params: UncertainVerifyHookParams) => Promise<{ postId: string } | null>;
  now?: () => Date;
}

async function claimNextDueJob(pool: pg.Pool): Promise<JobRow | null> {
  const result = await pool.query<JobRow>(
    `WITH next_job AS (
       SELECT id
       FROM jobs
       WHERE state = 'PENDING'
         AND run_at <= NOW()
       ORDER BY run_at ASC, id ASC
       LIMIT 1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE jobs
     SET state = 'RUNNING', updated_at = NOW()
     WHERE id IN (SELECT id FROM next_job)
     RETURNING *`,
  );
  return result.rows[0] ?? null;
}

export function createWorker(deps: WorkerDeps) {
  const getNow = deps.now ?? (() => new Date());
  let busy = false;

  async function failJob(params: {
    job: JobRow;
    content: ContentRow;
    logId: string | null;
    errorMessage: string;
    isValidationFailure: boolean;
  }): Promise<void> {
    const finishedAtIso = formatSheetWib(getNow());

    await updateJobState(deps.pool, params.job.id, 'FAILED', {
      error: params.errorMessage,
    });

    try {
      await deps.sheets.updateContent(params.job.content_id, {
        STATUS: 'FAILED',
        LAST_ERROR: params.errorMessage,
      });
    } catch (err) {
      logger.error('Gagal memperbarui status FAILED di CONTENTS', {
        contentId: params.job.content_id,
        err,
      });
    }

    if (params.logId) {
      try {
        await deps.sheets.updatePublishingLogResult(params.logId, {
          FINISHED_AT: finishedAtIso,
          RESULT: 'FAILED',
          ERROR_MESSAGE: params.errorMessage,
        });
      } catch (err) {
        logger.error('Gagal memperbarui PUBLISHING_LOG menjadi FAILED', {
          logId: params.logId,
          err,
        });
      }
    }

    try {
      await deps.sheets.updateScheduleStatus(params.job.schedule_id, 'FAILED');
    } catch (err) {
      logger.error('Gagal memperbarui SCHEDULE_HISTORY menjadi FAILED', {
        scheduleId: params.job.schedule_id,
        err,
      });
    }

    if (params.content.DRIVE_FOLDER_ID.trim()) {
      try {
        await deps.drive.moveFolder(
          params.content.DRIVE_FOLDER_ID,
          deps.config.driveFailedFolderId,
        );
      } catch (err) {
        logger.error('Gagal memindahkan folder Drive ke FAILED', {
          contentId: params.job.content_id,
          err,
        });
      }
    }

    await removeJobMedia(deps.pool, params.job.id, deps.config.mediaTempDir);

    await deps.notifier.onFailed({
      content: params.content,
      errorMessage: params.errorMessage,
      isValidationFailure: params.isValidationFailure,
    });
  }

  async function processSingleJob(job: JobRow): Promise<void> {
    logger.info('Worker memulai eksekusi job', {
      jobId: job.id,
      contentId: job.content_id,
      scheduleId: job.schedule_id,
      dryRun: deps.config.dryRun,
    });

    // Pemeriksaan awal Sheets (wajib)
    const initialContent = await deps.sheets.getContentById(job.content_id);
    if (!initialContent) {
      const reason = 'Baris konten tidak ditemukan di Google Sheets.';
      await updateJobState(deps.pool, job.id, 'CANCELLED', { error: reason });
      await deps.notifier.onCancelled({ contentId: job.content_id, reason });
      return;
    }

    if (initialContent.STATUS.trim().toUpperCase() !== 'APPROVED') {
      const reason = `Status di Sheets bukan APPROVED (ditemukan: ${initialContent.STATUS}).`;
      await updateJobState(deps.pool, job.id, 'CANCELLED', { error: reason });
      await deps.notifier.onCancelled({ contentId: job.content_id, reason });
      return;
    }

    if (!isSameScheduleTime(initialContent.SCHEDULED_AT, new Date(job.run_at))) {
      const reason = `SCHEDULED_AT di Sheets (${initialContent.SCHEDULED_AT}) tidak cocok dengan jadwal job.`;
      await updateJobState(deps.pool, job.id, 'CANCELLED', { error: reason });
      await deps.notifier.onCancelled({ contentId: job.content_id, reason });
      return;
    }

    // Kunci status PUBLISHING dan buat baris PUBLISHING_LOG
    const existingLogs = await deps.sheets.listPublishingLogs();
    const attemptNumber = computeNextAttemptNumber(existingLogs, job.content_id);
    const logId = generateLogId(getNow().getTime());
    const startedAtIso = formatSheetWib(getNow());

    await deps.sheets.updateContent(job.content_id, {
      STATUS: 'PUBLISHING',
      LAST_ERROR: '',
    });
    await deps.sheets.appendPublishingLog({
      LOG_ID: logId,
      CONTENT_ID: job.content_id,
      SCHEDULE_ID: job.schedule_id,
      ATTEMPT_NUMBER: String(attemptNumber),
      STARTED_AT: startedAtIso,
      FINISHED_AT: '',
      RESULT: '',
      ERROR_MESSAGE: '',
      CONTAINER_ID: '',
      INSTAGRAM_POST_ID: '',
    });
    await updateJobState(deps.pool, job.id, 'RUNNING', { logId });

    // Unduh & validasi aset
    const downloadResult = await downloadContentSlides({
      driveClient: deps.drive,
      driveFolderId: initialContent.DRIVE_FOLDER_ID,
      format: initialContent.FORMAT,
      mediaTempDir: deps.config.mediaTempDir,
      subdir: `job-${job.id}`,
      maxBytes: deps.config.mediaMaxBytes,
    });

    if (!downloadResult.ok) {
      await failJob({
        job,
        content: initialContent,
        logId,
        errorMessage: downloadResult.errors.join(' '),
        isValidationFailure: true,
      });
      return;
    }

    const validation = await validateDownloadedAssets(
      downloadResult.slides,
      initialContent.FORMAT,
      initialContent.CAPTION,
    );
    if (!validation.ok) {
      await failJob({
        job,
        content: initialContent,
        logId,
        errorMessage: validation.errors.join(' '),
        isValidationFailure: true,
      });
      return;
    }

    // Buat token media sementara (24 jam) untuk akses HTTPS /media/:token
    const mediaUrls: string[] = [];
    for (const slide of downloadResult.slides) {
      const { token } = await createMediaToken(deps.pool, job.id, slide.filePath, 24);
      mediaUrls.push(`${deps.config.publicBaseUrl}/media/${token}`);
    }

    // Pemeriksaan akhir Sheets (wajib tepat sebelum publikasi)
    const finalContent = await deps.sheets.getContentById(job.content_id);
    if (!finalContent || finalContent.STATUS.trim().toUpperCase() !== 'PUBLISHING') {
      const reason = finalContent
        ? `Status di Sheets berubah menjadi ${finalContent.STATUS} sebelum publikasi.`
        : 'Baris konten dihapus dari Sheets sebelum publikasi.';
      await updateJobState(deps.pool, job.id, 'CANCELLED', { error: reason });
      try {
        await deps.sheets.updatePublishingLogResult(logId, {
          FINISHED_AT: formatSheetWib(getNow()),
          RESULT: 'CANCELLED',
          ERROR_MESSAGE: reason,
        });
      } catch (err) {
        logger.error('Gagal memperbarui PUBLISHING_LOG menjadi CANCELLED', { logId, err });
      }
      await removeJobMedia(deps.pool, job.id, deps.config.mediaTempDir);
      await deps.notifier.onCancelled({ contentId: job.content_id, reason });
      return;
    }

    // Eksekusi publikasi (DRY_RUN tidak pernah memanggil media_publish sungguhan)
    let outcome: PublishOutcome;
    if (deps.config.dryRun) {
      outcome = {
        postId: `DRY_RUN-${job.content_id}-${getNow().getTime()}`,
        containerId: `DRY_RUN_CONTAINER-${job.id}`,
      };
      logger.info('Simulasi DRY_RUN publikasi selesai (tanpa memanggil media_publish)', {
        jobId: job.id,
        contentId: job.content_id,
        mediaCount: mediaUrls.length,
        simulatedPostId: outcome.postId,
      });
    } else if (deps.publisher) {
      try {
        outcome = await deps.publisher.publish({
          job: { ...job, log_id: logId },
          content: finalContent,
          slides: downloadResult.slides,
          mediaUrls,
        });
      } catch (err) {
        if (err instanceof UncertainPublishError) {
          await updateJobState(deps.pool, job.id, 'UNCERTAIN', {
            containerId: err.containerId,
            error: err.message,
          });
          try {
            await deps.sheets.updatePublishingLogResult(logId, {
              RESULT: 'UNCERTAIN',
              CONTAINER_ID: err.containerId,
              ERROR_MESSAGE: err.message,
            });
          } catch (logErr) {
            logger.error('Gagal memperbarui PUBLISHING_LOG menjadi UNCERTAIN', {
              logId,
              err: logErr,
            });
          }

          if (deps.onUncertain) {
            const verified = await deps.onUncertain({
              job: { ...job, log_id: logId, container_id: err.containerId },
              content: finalContent,
              logId,
              containerId: err.containerId,
            });
            if (verified) {
              outcome = { postId: verified.postId, containerId: err.containerId };
            } else {
              await deps.notifier.onUncertainJob?.({
                job: { ...job, log_id: logId, container_id: err.containerId },
                containerId: err.containerId,
              });
              return;
            }
          } else {
            await deps.notifier.onUncertainJob?.({
              job: { ...job, log_id: logId, container_id: err.containerId },
              containerId: err.containerId,
            });
            return;
          }
        } else {
          await failJob({
            job,
            content: finalContent,
            logId,
            errorMessage: err instanceof Error ? err.message : String(err),
            isValidationFailure: false,
          });
          return;
        }
      }
    } else {
      await failJob({
        job,
        content: finalContent,
        logId,
        errorMessage: 'Publisher Instagram belum dikonfigurasi (DRY_RUN=false).',
        isValidationFailure: false,
      });
      return;
    }

    // Penyelesaian: catat post_id di Postgres terlebih dahulu
    const publishedAtIso = formatSheetWib(getNow());
    await updateJobState(deps.pool, job.id, 'DONE', {
      postId: outcome.postId,
      containerId: outcome.containerId ?? null,
      error: null,
    });

    // Pencatatan Sheets/Drive dilakukan terpisah agar tidak pernah mengulang publikasi
    try {
      await deps.sheets.updateContent(job.content_id, {
        STATUS: 'PUBLISHED',
        PUBLISHED_AT: publishedAtIso,
        INSTAGRAM_POST_ID: outcome.postId,
        LAST_ERROR: '',
      });
      await deps.sheets.updatePublishingLogResult(logId, {
        FINISHED_AT: publishedAtIso,
        RESULT: 'SUCCESS',
        CONTAINER_ID: outcome.containerId,
        INSTAGRAM_POST_ID: outcome.postId,
      });
      await deps.sheets.updateScheduleStatus(job.schedule_id, 'COMPLETED');
      if (finalContent.DRIVE_FOLDER_ID.trim()) {
        await deps.drive.moveFolder(
          finalContent.DRIVE_FOLDER_ID,
          deps.config.drivePublishedFolderId,
        );
      }
    } catch (err) {
      logger.error('Gagal menyelesaikan pencatatan pasca-publikasi (publikasi TIDAK diulang)', {
        jobId: job.id,
        contentId: job.content_id,
        postId: outcome.postId,
        err,
      });
    }

    await removeJobMedia(deps.pool, job.id, deps.config.mediaTempDir);

    await deps.notifier.onPublished({
      content: finalContent,
      postId: outcome.postId,
      publishedAtIso,
      dryRun: deps.config.dryRun,
    });
  }

  async function drain(): Promise<void> {
    if (busy) {
      return;
    }

    const client = await deps.pool.connect();
    let lockAcquired = false;

    try {
      const lockRes = await client.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_lock($1) AS locked',
        [ADVISORY_LOCK_ID],
      );
      lockAcquired = lockRes.rows[0]?.locked === true;
      if (!lockAcquired) {
        logger.debug('Worker melewati drain karena advisory lock sedang dipegang proses lain');
        return;
      }

      busy = true;
      while (true) {
        const job = await claimNextDueJob(deps.pool);
        if (!job) {
          break;
        }

        try {
          await processSingleJob(job);
        } catch (err) {
          logger.error('Kesalahan tak terduga saat memproses job', {
            jobId: job.id,
            contentId: job.content_id,
            err,
          });
          await updateJobState(deps.pool, job.id, 'FAILED', {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } finally {
      busy = false;
      if (lockAcquired) {
        try {
          await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_ID]);
        } catch (err) {
          logger.error('Gagal melepas Postgres advisory lock', { err });
        }
      }
      client.release();
    }
  }

  return {
    drain,
    isBusy: () => busy,
  };
}
