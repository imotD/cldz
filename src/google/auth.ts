import { google, type Auth } from 'googleapis';

export const DEFAULT_GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive',
] as const;

export interface ServiceAccountCredentials {
  client_email: string;
  private_key: string;
  project_id?: string;
}

export function parseServiceAccountKey(base64Json: string): ServiceAccountCredentials {
  const trimmed = base64Json.trim();
  if (!trimmed) {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON_BASE64 kosong');
  }

  let parsed: unknown;
  try {
    const decoded = Buffer.from(trimmed, 'base64').toString('utf8');
    parsed = JSON.parse(decoded);
  } catch {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON_BASE64 bukan base64 JSON yang valid');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Kredensial Service Account harus berupa objek JSON');
  }

  const record = parsed as Record<string, unknown>;
  const clientEmail = typeof record.client_email === 'string' ? record.client_email.trim() : '';
  const privateKey = typeof record.private_key === 'string' ? record.private_key : '';

  if (!clientEmail || !privateKey) {
    throw new Error('Kredensial Service Account wajib memiliki client_email dan private_key');
  }

  return {
    client_email: clientEmail,
    private_key: privateKey,
    project_id: typeof record.project_id === 'string' ? record.project_id : undefined,
  };
}

export function createGoogleAuth(
  base64Json: string,
  scopes: readonly string[] = DEFAULT_GOOGLE_SCOPES,
): Auth.GoogleAuth {
  const credentials = parseServiceAccountKey(base64Json);
  return new google.auth.GoogleAuth({
    credentials,
    scopes: [...scopes],
  });
}
