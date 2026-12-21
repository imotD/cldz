import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Context } from 'grammy';
import { createAllowedUsersMiddleware } from '../src/bot/middleware.js';

function createMockContext(userId?: number): Context {
  return {
    from: userId === undefined ? undefined : { id: userId, is_bot: false, first_name: 'Test' },
    update: { update_id: 1, message: {} },
  } as unknown as Context;
}

describe('createAllowedUsersMiddleware', () => {
  const allowedIds = new Set([111111, 222222]);

  it('mengizinkan update dari user yang terdaftar di ALLOWED_TELEGRAM_IDS', async () => {
    const middleware = createAllowedUsersMiddleware(allowedIds);
    let called = false;

    await middleware(createMockContext(111111), async () => {
      called = true;
    });

    assert.equal(called, true);
  });

  it('menolak update dari user yang tidak terdaftar', async () => {
    const middleware = createAllowedUsersMiddleware(allowedIds);
    let called = false;

    await middleware(createMockContext(999999), async () => {
      called = true;
    });

    assert.equal(called, false);
  });

  it('menolak update tanpa ctx.from', async () => {
    const middleware = createAllowedUsersMiddleware(allowedIds);
    let called = false;

    await middleware(createMockContext(undefined), async () => {
      called = true;
    });

    assert.equal(called, false);
  });
});
