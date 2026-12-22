import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type pg from 'pg';
import type { AppConfig } from '../config.js';
import { logger } from '../logger.js';
import { buildGraphBaseUrl, extractGraphError, safeParseJson, type FetchFn } from './client.js';

export const INSTAGRAM_TOKEN_ID = 'instagram_primary';

const IV_BYTES = 12;
const DAY_MS = 24 * 60 * 60 * 1000;
// SUAT tidak memiliki kedaluwarsa 60 hari seperti token IG lama.
const SUAT_FAR_FUTURE_EXPIRES_AT = new Date('2099-12-31T23:59:59.000Z');

function parseKey(keyHex: string): Buffer {
  const key = Buffer.from(keyHex, 'hex');
  if (key.length !== 32) {
    throw new Error('TOKEN_ENCRYPTION_KEY harus 32 byte (64 karakter hex)');
  }
  return key;
}

export function encryptToken(plaintext: string, keyHex: string): string {
  const key = parseKey(keyHex);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptToken(payload: string, keyHex: string): string {
  const key = parseKey(keyHex);
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Format token terenkripsi tidak valid');
  }
  const [ivHex, authTagHex, ciphertextHex] = parts as [string, string, string];
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const ciphertext = Buffer.from(ciphertextHex, 'hex');

  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

export interface TokenManagerDeps {
  pool: pg.Pool;
  config: Pick<AppConfig, 'igApiVersion' | 'igUserId' | 'igAccessToken' | 'tokenEncryptionKey'>;
  onTokenInvalid?: (reason: string) => Promise<void>;
  fetchFn?: FetchFn;
}

export interface TokenValidityResult {
  valid: boolean;
  reason?: string;
}

export interface TokenManager {
  initialize(): Promise<string>;
  getAccessToken(): Promise<string>;
  checkTokenValidity(): Promise<TokenValidityResult>;
  startDailyCheck(): void;
  stopDailyCheck(): void;
}

export function createTokenManager(deps: TokenManagerDeps): TokenManager {
  const fetchFn = deps.fetchFn ?? fetch;
  const baseUrl = buildGraphBaseUrl(deps.config.igApiVersion);
  let intervalHandle: NodeJS.Timeout | null = null;

  async function readTokenRow(): Promise<{ encrypted_token: string } | null> {
    const result = await deps.pool.query<{ encrypted_token: string }>(
      'SELECT encrypted_token FROM tokens WHERE id = $1',
      [INSTAGRAM_TOKEN_ID],
    );
    return result.rows[0] ?? null;
  }

  async function saveToken(plaintext: string): Promise<void> {
    const encrypted = encryptToken(plaintext, deps.config.tokenEncryptionKey);
    await deps.pool.query(
      `INSERT INTO tokens (id, encrypted_token, expires_at, updated_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (id)
       DO UPDATE SET encrypted_token = EXCLUDED.encrypted_token,
                     expires_at = EXCLUDED.expires_at,
                     updated_at = NOW()`,
      [INSTAGRAM_TOKEN_ID, encrypted, SUAT_FAR_FUTURE_EXPIRES_AT.toISOString()],
    );
  }

  async function initialize(): Promise<string> {
    const existing = await readTokenRow();
    if (existing) {
      logger.info('Token Instagram dimuat dari PostgreSQL');
      return decryptToken(existing.encrypted_token, deps.config.tokenEncryptionKey);
    }

    await saveToken(deps.config.igAccessToken);
    logger.info('Token Instagram di-seed dari env IG_ACCESS_TOKEN ke PostgreSQL');
    return deps.config.igAccessToken;
  }

  async function getAccessToken(): Promise<string> {
    const existing = await readTokenRow();
    if (!existing) {
      throw new Error('Token Instagram belum tersedia di tabel tokens');
    }
    return decryptToken(existing.encrypted_token, deps.config.tokenEncryptionKey);
  }

  async function checkTokenValidity(): Promise<TokenValidityResult> {
    let token: string;
    try {
      token = await getAccessToken();
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      await deps.onTokenInvalid?.(reason);
      return { valid: false, reason };
    }

    try {
      const response = await fetchFn(
        `${baseUrl}/me/assigned_instagram_accounts?fields=id,username,name`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      const body = await safeParseJson(response);

      if (!response.ok) {
        const apiError = extractGraphError(
          response.status,
          body,
          'Token SUAT tidak valid atau dicabut',
        );
        logger.error('Validasi harian token Instagram gagal', { err: apiError });
        await deps.onTokenInvalid?.(apiError.message);
        return { valid: false, reason: apiError.message };
      }

      const accounts =
        body && typeof body === 'object' && Array.isArray((body as { data?: unknown }).data)
          ? ((body as { data: Array<{ id?: unknown }> }).data ?? [])
          : [];

      if (
        deps.config.igUserId.trim() &&
        !accounts.some((acc) => String(acc.id ?? '') === deps.config.igUserId.trim())
      ) {
        const reason = `IG_USER_ID (${deps.config.igUserId}) tidak ditemukan di assigned_instagram_accounts.`;
        logger.warn(reason);
        await deps.onTokenInvalid?.(reason);
        return { valid: false, reason };
      }

      logger.info('Validasi harian token Instagram berhasil');
      return { valid: true };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      logger.error('Gagal menghubungi endpoint validasi token Instagram', { err });
      await deps.onTokenInvalid?.(`Gagal validasi token Instagram: ${reason}`);
      return { valid: false, reason };
    }
  }

  function startDailyCheck(): void {
    if (intervalHandle) {
      return;
    }
    intervalHandle = setInterval(() => {
      void checkTokenValidity();
    }, DAY_MS);
    intervalHandle.unref();
  }

  function stopDailyCheck(): void {
    if (intervalHandle) {
      clearInterval(intervalHandle);
      intervalHandle = null;
    }
  }

  return {
    initialize,
    getAccessToken,
    checkTokenValidity,
    startDailyCheck,
    stopDailyCheck,
  };
}
