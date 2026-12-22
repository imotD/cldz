import {
  buildGraphBaseUrl,
  extractGraphError,
  safeParseJson,
  type FetchFn,
} from './client.js';

export class UncertainPublishError extends Error {
  public readonly containerId: string;

  constructor(message: string, containerId: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'UncertainPublishError';
    this.containerId = containerId;
  }
}

export interface PublishContainerParams {
  apiVersion: string;
  igUserId: string;
  accessToken: string;
  containerId: string;
  contentId: string;
  dryRun: boolean;
  onBeforePublishAttempt: () => Promise<void>;
  fetchFn?: FetchFn;
  nowFn?: () => number;
}

export async function publishContainer(
  params: PublishContainerParams,
): Promise<{ postId: string; containerId: string }> {
  if (params.dryRun) {
    const timestamp = (params.nowFn ?? Date.now)();
    return {
      postId: `DRY_RUN_${timestamp}`,
      containerId: params.containerId,
    };
  }

  // Wajib dicatat ke Postgres SEBELUM HTTP request media_publish dikirim
  await params.onBeforePublishAttempt();

  const fetchFn = params.fetchFn ?? fetch;
  const baseUrl = buildGraphBaseUrl(params.apiVersion);
  const bodyParams = new URLSearchParams({ creation_id: params.containerId });

  let response: Response;
  try {
    response = await fetchFn(`${baseUrl}/${encodeURIComponent(params.igUserId)}/media_publish`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: bodyParams.toString(),
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new UncertainPublishError(
      `Koneksi terputus/timeout saat memanggil media_publish: ${detail}`,
      params.containerId,
      { cause: err },
    );
  }

  const body = await safeParseJson(response);

  if (!response.ok) {
    const graphErr = extractGraphError(response.status, body, 'Gagal memanggil media_publish');
    if (response.status >= 500 || response.status === 408) {
      throw new UncertainPublishError(graphErr.message, params.containerId, { cause: graphErr });
    }
    throw graphErr;
  }

  const postId =
    body && typeof body === 'object' ? String((body as { id?: unknown }).id ?? '').trim() : '';
  if (!postId) {
    throw new UncertainPublishError(
      'Respons media_publish 2xx tidak menyertakan id postingan.',
      params.containerId,
    );
  }

  return { postId, containerId: params.containerId };
}
