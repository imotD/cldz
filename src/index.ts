import { registerBotHandlers } from './bot/handlers.js';
import { createBot, startBot, stopBot } from './bot/index.js';
import { createOperationalNotifier, escapeHtml, notifyAdmins } from './bot/notifications.js';
import { loadConfig } from './config.js';
import { createDbPool, runMigrations } from './db/client.js';
import { createGoogleAuth } from './google/auth.js';
import { DriveClient } from './google/drive.js';
import { SheetsClient } from './google/sheets.js';
import { createInstagramPublisher, verifyJobPublication } from './instagram/index.js';
import { createTokenManager } from './instagram/token.js';
import { logger } from './logger.js';
import { runStartupRecovery } from './queue/recovery.js';
import { createScheduler } from './queue/scheduler.js';
import { createWorker } from './queue/worker.js';
import { createServer } from './server.js';

async function main(): Promise<void> {
  const config = loadConfig();
  logger.info('Memulai aplikasi CLDZ Instagram Automation', {
    dryRun: config.dryRun,
    telegramMode: config.telegramMode,
    port: config.port,
    tz: config.tz,
  });

  const pool = createDbPool(config.databaseUrl);
  await runMigrations(pool);

  const googleAuth = createGoogleAuth(config.googleServiceAccountJsonBase64);
  const sheets = new SheetsClient({
    spreadsheetId: config.sheetId,
    auth: googleAuth,
  });
  const drive = new DriveClient({ auth: googleAuth });

  const server = createServer({ config, pool });
  const bot = createBot(config);
  const notifier = createOperationalNotifier(bot, config.allowedTelegramIds);

  const tokenManager = createTokenManager({
    pool,
    config,
    onTokenInvalid: async (reason) => {
      await notifyAdmins(
        bot,
        config.allowedTelegramIds,
        `🚨 <b>Token Instagram Bermasalah</b>\nAlasan: ${escapeHtml(reason)}\nMohon segera lakukan rotasi token SUAT.`,
      );
    },
  });
  await tokenManager.initialize();

  const publisher = createInstagramPublisher({
    pool,
    sheets,
    tokenManager,
    config,
  });

  const worker = createWorker({
    pool,
    sheets,
    drive,
    config,
    notifier,
    publisher,
    onUncertain: async ({ job, content, containerId }) => {
      const result = await verifyJobPublication({
        tokenManager,
        config,
        containerId,
        expectedCaption: content.CAPTION,
        publishAttemptedAt: job.publish_attempted_at ? new Date(job.publish_attempted_at) : null,
      });
      return result.status === 'PUBLISHED' ? { postId: result.postId } : null;
    },
  });

  const scheduler = createScheduler({
    pool,
    intervalSeconds: config.schedulerIntervalSeconds,
    lateToleranceMinutes: config.lateToleranceMinutes,
    mediaTempDir: config.mediaTempDir,
    worker,
    onMissedJob: (job) => notifier.onMissedJob(job),
  });

  registerBotHandlers(bot, {
    pool,
    sheets,
    drive,
    config,
    triggerWorkerDrain: () => worker.drain(),
  });

  let isShuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;
    logger.info('Memulai graceful shutdown', { signal });
    scheduler.stop();
    tokenManager.stopDailyCheck();

    const results = await Promise.allSettled([
      stopBot(bot, config.telegramMode),
      server.close(),
      pool.end(),
    ]);

    for (const result of results) {
      if (result.status === 'rejected') {
        logger.error('Kesalahan saat graceful shutdown', { err: result.reason });
      }
    }

    process.exit(0);
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  if (config.telegramMode === 'webhook') {
    await startBot(bot, server, config);
  }

  await server.listen({ host: '0.0.0.0', port: config.port });
  logger.info('Server HTTP Fastify aktif', { port: config.port });

  if (config.telegramMode === 'polling') {
    await startBot(bot, server, config);
  }

  await runStartupRecovery({
    pool,
    sheets,
    drive,
    mediaTempDir: config.mediaTempDir,
    driveFailedFolderId: config.driveFailedFolderId,
    lateToleranceMinutes: config.lateToleranceMinutes,
    notifier,
    onVerifyUncertain: async (job) => {
      const content = await sheets.getContentById(job.content_id);
      const result = await verifyJobPublication({
        tokenManager,
        config,
        containerId: job.container_id,
        expectedCaption: content?.CAPTION,
        publishAttemptedAt: job.publish_attempted_at ? new Date(job.publish_attempted_at) : null,
      });
      return result.status === 'PUBLISHED' ? { postId: result.postId } : null;
    },
  });

  tokenManager.startDailyCheck();
  scheduler.start();
}

main().catch((err: unknown) => {
  logger.error('Aplikasi gagal dimulai', { err });
  process.exit(1);
});
