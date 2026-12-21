import { Bot, webhookCallback } from 'grammy';
import type { FastifyInstance } from 'fastify';
import type { AppConfig } from '../config.js';
import { logger } from '../logger.js';
import { createAllowedUsersMiddleware } from './middleware.js';

export function createBot(config: Pick<AppConfig, 'telegramBotToken' | 'allowedTelegramIds'>): Bot {
  const bot = new Bot(config.telegramBotToken);

  bot.use(createAllowedUsersMiddleware(config.allowedTelegramIds));

  bot.catch((err) => {
    logger.error('Kesalahan pada handler bot Telegram', { err: err.error });
  });

  return bot;
}

export async function startBot(
  bot: Bot,
  server: FastifyInstance,
  config: Pick<AppConfig, 'telegramMode' | 'publicBaseUrl' | 'telegramBotToken'>,
): Promise<void> {
  if (config.telegramMode === 'webhook') {
    const webhookPath = '/telegram/webhook';
    server.post(webhookPath, webhookCallback(bot, 'fastify'));
    const webhookUrl = `${config.publicBaseUrl}${webhookPath}`;
    await bot.api.setWebhook(webhookUrl);
    logger.info('Bot Telegram berjalan dalam mode webhook', { webhookPath });
    return;
  }

  bot.start({
    onStart: () => {
      logger.info('Bot Telegram berjalan dalam mode polling');
    },
  });
}

export async function stopBot(bot: Bot, mode: AppConfig['telegramMode']): Promise<void> {
  if (mode === 'polling') {
    await bot.stop();
  }
}
