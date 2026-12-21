import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ConfigValidationError, loadConfig } from '../src/config.js';

function createValidEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    TELEGRAM_BOT_TOKEN: '123456:ABCDEF_test_token',
    ALLOWED_TELEGRAM_IDS: '123456789, 987654321',
    DATABASE_URL: 'postgres://user:pass@localhost:5432/cldz',
    GOOGLE_SERVICE_ACCOUNT_JSON_BASE64: 'e30=',
    SHEET_ID: 'sheet-123',
    DRIVE_APPROVED_FOLDER_ID: 'folder-approved',
    DRIVE_PUBLISHED_FOLDER_ID: 'folder-published',
    DRIVE_FAILED_FOLDER_ID: 'folder-failed',
    IG_USER_ID: '17841400000000000',
    IG_ACCESS_TOKEN: 'ig-token-seed',
    IG_APP_SECRET: 'ig-app-secret',
    TOKEN_ENCRYPTION_KEY: 'a'.repeat(64),
    PUBLIC_BASE_URL: 'https://cldz.example.com',
    ...overrides,
  };
}

describe('loadConfig', () => {
  it('memuat konfigurasi valid dengan nilai default yang aman', () => {
    const config = loadConfig(createValidEnv());

    assert.equal(config.telegramMode, 'polling');
    assert.deepEqual([...config.allowedTelegramIds], [123456789, 987654321]);
    assert.equal(config.igApiVersion, 'v22.0');
    assert.equal(config.port, 3000);
    assert.equal(config.mediaTempDir, './tmp/media');
    assert.equal(config.mediaMaxBytes, 1073741824);
    assert.equal(config.tz, 'Asia/Jakarta');
    assert.equal(config.dryRun, true);
    assert.equal(config.schedulerIntervalSeconds, 60);
    assert.equal(config.lateToleranceMinutes, 10);
    assert.equal(config.igContainerPollSeconds, 10);
    assert.equal(config.igContainerTimeoutSeconds, 300);
  });

  it('hanya menonaktifkan DRY_RUN jika bernilai eksplisit "false"', () => {
    assert.equal(loadConfig(createValidEnv({ DRY_RUN: 'false' })).dryRun, false);
    assert.equal(loadConfig(createValidEnv({ DRY_RUN: 'FALSE' })).dryRun, false);
    assert.equal(loadConfig(createValidEnv({ DRY_RUN: 'true' })).dryRun, true);
    assert.equal(loadConfig(createValidEnv({ DRY_RUN: 'no' })).dryRun, true);
    assert.equal(loadConfig(createValidEnv({ DRY_RUN: '' })).dryRun, true);
  });

  it('gagal fail-fast jika variabel wajib kosong', () => {
    assert.throws(
      () => loadConfig({}),
      (err: unknown) => {
        assert.ok(err instanceof ConfigValidationError);
        assert.ok(err.issues.some((issue) => issue.includes('TELEGRAM_BOT_TOKEN')));
        assert.ok(err.issues.some((issue) => issue.includes('DATABASE_URL')));
        assert.ok(err.issues.some((issue) => issue.includes('PUBLIC_BASE_URL')));
        return true;
      },
    );
  });

  it('menolak TOKEN_ENCRYPTION_KEY yang bukan 64 karakter hex', () => {
    assert.throws(
      () => loadConfig(createValidEnv({ TOKEN_ENCRYPTION_KEY: 'not-valid-hex' })),
      /TOKEN_ENCRYPTION_KEY/,
    );
  });

  it('menolak PUBLIC_BASE_URL non-HTTPS atau dengan trailing slash', () => {
    assert.throws(
      () => loadConfig(createValidEnv({ PUBLIC_BASE_URL: 'http://cldz.example.com' })),
      /https:\/\//,
    );
    assert.throws(
      () => loadConfig(createValidEnv({ PUBLIC_BASE_URL: 'https://cldz.example.com/' })),
      /trailing slash/,
    );
  });

  it('menolak ALLOWED_TELEGRAM_IDS yang tidak numerik', () => {
    assert.throws(
      () => loadConfig(createValidEnv({ ALLOWED_TELEGRAM_IDS: '12345,abc' })),
      /ALLOWED_TELEGRAM_IDS/,
    );
  });
});
