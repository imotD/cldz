import type pg from 'pg';
import { logger } from '../logger.js';
import { cleanupExpiredMedia } from '../media/cleanup.js';
import { findDuePendingJobs, updateJobState, type JobRow } from './jobs.js';
import { isJobMissed } from './schedule.js';

export interface SchedulerDeps {
  pool: pg.Pool;
  intervalSeconds: number;
  lateToleranceMinutes: number;
  mediaTempDir: string;
  worker: {
    drain(): Promise<void>;
    isBusy(): boolean;
  };
  onMissedJob(job: JobRow): Promise<void>;
  now?: () => Date;
}

export function createScheduler(deps: SchedulerDeps) {
  const getNow = deps.now ?? (() => new Date());
  let timer: NodeJS.Timeout | null = null;
  let ticking = false;

  async function tick(): Promise<void> {
    if (ticking) {
      return;
    }
    ticking = true;

    try {
      await cleanupExpiredMedia(deps.pool, deps.mediaTempDir);

      const dueJobs = await findDuePendingJobs(deps.pool);
      if (dueJobs.length === 0) {
        return;
      }

      const now = getNow();
      let hasRunnableJob = false;

      for (const job of dueJobs) {
        const runAt = new Date(job.run_at);
        // Hanya tandai terlewat jika bukan karena menunggu antrean worker yang sedang sibuk
        if (!deps.worker.isBusy() && isJobMissed(runAt, now, deps.lateToleranceMinutes)) {
          await updateJobState(deps.pool, job.id, 'WAITING_USER', {
            error: `Jadwal terlewat lebih dari ${deps.lateToleranceMinutes} menit`,
          });
          logger.warn('Job melewati toleransi keterlambatan, menunggu keputusan pengguna', {
            jobId: job.id,
            contentId: job.content_id,
            runAt: runAt.toISOString(),
          });
          try {
            await deps.onMissedJob(job);
          } catch (err) {
            logger.error('Gagal mengirim notifikasi jadwal terlewat', {
              jobId: job.id,
              err,
            });
          }
          continue;
        }

        hasRunnableJob = true;
      }

      if (hasRunnableJob) {
        await deps.worker.drain();
      }
    } catch (err) {
      logger.error('Kesalahan pada tick scheduler', { err });
    } finally {
      ticking = false;
    }
  }

  function start(): void {
    if (timer) {
      return;
    }
    logger.info('Scheduler diaktifkan', {
      intervalSeconds: deps.intervalSeconds,
      lateToleranceMinutes: deps.lateToleranceMinutes,
    });
    void tick();
    timer = setInterval(() => {
      void tick();
    }, deps.intervalSeconds * 1000);
  }

  function stop(): void {
    if (timer) {
      clearInterval(timer);
      timer = null;
      logger.info('Scheduler dihentikan');
    }
  }

  return {
    tick,
    start,
    stop,
  };
}
