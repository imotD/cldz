export type TelegramMode = 'polling' | 'webhook';

export interface AppConfig {
  telegramBotToken: string;
  telegramMode: TelegramMode;
  allowedTelegramIds: ReadonlySet<number>;
  databaseUrl: string;
  googleServiceAccountJsonBase64: string;
  sheetId: string;
  driveApprovedFolderId: string;
  drivePublishedFolderId: string;
  driveFailedFolderId: string;
  igApiVersion: string;
  igUserId: string;
  igAccessToken: string;
  igAppSecret: string;
  tokenEncryptionKey: string;
  port: number;
  publicBaseUrl: string;
  mediaTempDir: string;
  mediaMaxBytes: number;
  tz: string;
  dryRun: boolean;
  schedulerIntervalSeconds: number;
  lateToleranceMinutes: number;
  igContainerPollSeconds: number;
  igContainerTimeoutSeconds: number;
}

export class ConfigValidationError extends Error {
  public readonly issues: string[];

  constructor(issues: string[]) {
    super(`Konfigurasi environment tidak valid:\n- ${issues.join('\n- ')}`);
    this.name = 'ConfigValidationError';
    this.issues = issues;
  }
}

const HEX_64_REGEX = /^[0-9a-fA-F]{64}$/;
const POSITIVE_INT_REGEX = /^\d+$/;

function readTrimmed(env: NodeJS.ProcessEnv, key: string): string {
  return (env[key] ?? '').trim();
}

function requireString(env: NodeJS.ProcessEnv, key: string, issues: string[]): string {
  const value = readTrimmed(env, key);
  if (!value) {
    issues.push(`${key} wajib diisi`);
  }
  return value;
}

function parsePositiveInt(
  env: NodeJS.ProcessEnv,
  key: string,
  defaultValue: number,
  issues: string[],
  max?: number,
): number {
  const raw = readTrimmed(env, key);
  if (!raw) {
    return defaultValue;
  }
  if (!POSITIVE_INT_REGEX.test(raw)) {
    issues.push(`${key} harus berupa bilangan bulat positif`);
    return defaultValue;
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0 || (max !== undefined && parsed > max)) {
    const range = max !== undefined ? ` antara 1 dan ${max}` : ' > 0';
    issues.push(`${key} harus berupa bilangan bulat${range}`);
    return defaultValue;
  }
  return parsed;
}

function parseAllowedTelegramIds(env: NodeJS.ProcessEnv, issues: string[]): ReadonlySet<number> {
  const raw = readTrimmed(env, 'ALLOWED_TELEGRAM_IDS');
  if (!raw) {
    issues.push('ALLOWED_TELEGRAM_IDS wajib diisi');
    return new Set<number>();
  }

  const ids = new Set<number>();
  const parts = raw.split(',').map((item) => item.trim()).filter(Boolean);
  if (parts.length === 0) {
    issues.push('ALLOWED_TELEGRAM_IDS harus berisi minimal satu ID numerik');
    return ids;
  }

  for (const part of parts) {
    if (!POSITIVE_INT_REGEX.test(part)) {
      issues.push(`ALLOWED_TELEGRAM_IDS mengandung ID tidak valid: "${part}"`);
      continue;
    }
    const id = Number(part);
    if (!Number.isSafeInteger(id) || id <= 0) {
      issues.push(`ALLOWED_TELEGRAM_IDS mengandung ID di luar rentang aman: "${part}"`);
      continue;
    }
    ids.add(id);
  }

  return ids;
}

function parseTelegramMode(env: NodeJS.ProcessEnv, issues: string[]): TelegramMode {
  const raw = readTrimmed(env, 'TELEGRAM_MODE');
  if (!raw) {
    return 'polling';
  }
  if (raw === 'polling' || raw === 'webhook') {
    return raw;
  }
  issues.push('TELEGRAM_MODE harus bernilai "polling" atau "webhook"');
  return 'polling';
}

function parsePublicBaseUrl(env: NodeJS.ProcessEnv, issues: string[]): string {
  const raw = requireString(env, 'PUBLIC_BASE_URL', issues);
  if (!raw) {
    return '';
  }
  if (raw.endsWith('/')) {
    issues.push('PUBLIC_BASE_URL tidak boleh diakhiri trailing slash (/)');
    return raw;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') {
      issues.push('PUBLIC_BASE_URL wajib menggunakan protokol https://');
    }
  } catch {
    issues.push('PUBLIC_BASE_URL bukan URL yang valid');
  }
  return raw;
}

function parseTokenEncryptionKey(env: NodeJS.ProcessEnv, issues: string[]): string {
  const raw = requireString(env, 'TOKEN_ENCRYPTION_KEY', issues);
  if (raw && !HEX_64_REGEX.test(raw)) {
    issues.push('TOKEN_ENCRYPTION_KEY harus berupa 64 karakter hex (32 byte)');
  }
  return raw;
}

function parseDryRun(env: NodeJS.ProcessEnv): boolean {
  const raw = readTrimmed(env, 'DRY_RUN').toLowerCase();
  if (!raw) {
    return true;
  }
  return raw !== 'false';
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const issues: string[] = [];

  const config: AppConfig = {
    telegramBotToken: requireString(env, 'TELEGRAM_BOT_TOKEN', issues),
    telegramMode: parseTelegramMode(env, issues),
    allowedTelegramIds: parseAllowedTelegramIds(env, issues),
    databaseUrl: requireString(env, 'DATABASE_URL', issues),
    googleServiceAccountJsonBase64: requireString(env, 'GOOGLE_SERVICE_ACCOUNT_JSON_BASE64', issues),
    sheetId: requireString(env, 'SHEET_ID', issues),
    driveApprovedFolderId: requireString(env, 'DRIVE_APPROVED_FOLDER_ID', issues),
    drivePublishedFolderId: requireString(env, 'DRIVE_PUBLISHED_FOLDER_ID', issues),
    driveFailedFolderId: requireString(env, 'DRIVE_FAILED_FOLDER_ID', issues),
    igApiVersion: readTrimmed(env, 'IG_API_VERSION') || 'v22.0',
    igUserId: requireString(env, 'IG_USER_ID', issues),
    igAccessToken: requireString(env, 'IG_ACCESS_TOKEN', issues),
    igAppSecret: requireString(env, 'IG_APP_SECRET', issues),
    tokenEncryptionKey: parseTokenEncryptionKey(env, issues),
    port: parsePositiveInt(env, 'PORT', 3000, issues, 65535),
    publicBaseUrl: parsePublicBaseUrl(env, issues),
    mediaTempDir: readTrimmed(env, 'MEDIA_TEMP_DIR') || './tmp/media',
    mediaMaxBytes: parsePositiveInt(env, 'MEDIA_MAX_BYTES', 1073741824, issues),
    tz: readTrimmed(env, 'TZ') || 'Asia/Jakarta',
    dryRun: parseDryRun(env),
    schedulerIntervalSeconds: parsePositiveInt(env, 'SCHEDULER_INTERVAL_SECONDS', 60, issues),
    lateToleranceMinutes: parsePositiveInt(env, 'LATE_TOLERANCE_MINUTES', 10, issues),
    igContainerPollSeconds: parsePositiveInt(env, 'IG_CONTAINER_POLL_SECONDS', 10, issues),
    igContainerTimeoutSeconds: parsePositiveInt(env, 'IG_CONTAINER_TIMEOUT_SECONDS', 300, issues),
  };

  if (issues.length > 0) {
    throw new ConfigValidationError(issues);
  }

  return config;
}
