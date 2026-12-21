import type { Context, MiddlewareFn } from 'grammy';
import { logger } from '../logger.js';

export function createAllowedUsersMiddleware<C extends Context>(
  allowedTelegramIds: ReadonlySet<number>,
): MiddlewareFn<C> {
  return async (ctx, next) => {
    const userId = ctx.from?.id;
    if (userId === undefined || !allowedTelegramIds.has(userId)) {
      logger.warn('Update Telegram ditolak oleh ALLOWED_TELEGRAM_IDS', {
        userId: userId ?? null,
        updateType: Object.keys(ctx.update).find((key) => key !== 'update_id') ?? 'unknown',
      });
      return;
    }
    await next();
  };
}
