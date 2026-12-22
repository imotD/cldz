export type FetchFn = typeof fetch;

export function buildGraphBaseUrl(apiVersion: string): string {
  return `https://graph.facebook.com/${apiVersion}`;
}

export class GraphApiError extends Error {
  public readonly status: number;
  public readonly code?: number;
  public readonly subcode?: number;

  constructor(message: string, options: { status: number; code?: number; subcode?: number }) {
    super(message);
    this.name = 'GraphApiError';
    this.status = options.status;
    this.code = options.code;
    this.subcode = options.subcode;
  }
}

export function extractGraphError(status: number, body: unknown, fallback: string): GraphApiError {
  if (body && typeof body === 'object' && 'error' in body) {
    const errorObj = (body as { error?: unknown }).error;
    if (errorObj && typeof errorObj === 'object') {
      const rec = errorObj as { message?: unknown; code?: unknown; error_subcode?: unknown };
      const message =
        typeof rec.message === 'string' && rec.message.trim() ? rec.message.trim() : fallback;
      const code = typeof rec.code === 'number' ? rec.code : undefined;
      const subcode = typeof rec.error_subcode === 'number' ? rec.error_subcode : undefined;
      return new GraphApiError(`Meta Graph API (${status}): ${message}`, {
        status,
        code,
        subcode,
      });
    }
  }
  return new GraphApiError(`Meta Graph API (${status}): ${fallback}`, { status });
}

export async function safeParseJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}
