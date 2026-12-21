import { createBot, startBot, stopBot } from './bot/index.js';
import { loadConfig } from './config.js';
import { createDbPool, runMigrations } from './db/client.js';
import { logger } from './logger.js';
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

  const server = createServer({ config, pool });
  const bot = createBot(config);

  let isShuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;
    logger.info('Memulai graceful shutdown', { signal });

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
}

main().catch((err: unknown) => {
  logger.error('Aplikasi gagal dimulai', { err });
  process.exit(1);
});
