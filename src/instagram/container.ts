import { buildGraphBaseUrl, extractGraphError, safeParseJson, type FetchFn } from './client.js';

export type ContainerFormat = 'SINGLE_POST' | 'CAROUSEL';

export interface PublishingLimitResult {
  quotaUsage: number;
  quotaTotal: number;
}

export interface InstagramApiContext {
  apiVersion: string;
  igUserId: string;
  accessToken: string;
  fetchFn?: FetchFn;
}

export interface PollContainerParams extends InstagramApiContext {
  containerId: string;
  pollSeconds: number;
  timeoutSeconds: number;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
}

export interface PrepareContainerParams extends InstagramApiContext {
  format: string;
  caption: string;
  mediaUrls: readonly string[];
  pollSeconds: number;
  timeoutSeconds: number;
  onContainerCreated?: (containerId: string) => Promise<void>;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export async function checkPublishingLimit(
  ctx: InstagramApiContext,
): Promise<PublishingLimitResult> {
  const fetchFn = ctx.fetchFn ?? fetch;
  const baseUrl = buildGraphBaseUrl(ctx.apiVersion);
  const response = await fetchFn(
    `${baseUrl}/${encodeURIComponent(ctx.igUserId)}/content_publishing_limit?fields=config,quota_usage`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${ctx.accessToken}` },
    },
  );
  const body = await safeParseJson(response);

  if (!response.ok) {
    throw extractGraphError(response.status, body, 'Gagal memeriksa kuota publikasi Instagram');
  }

  const row =
    body && typeof body === 'object' && Array.isArray((body as { data?: unknown }).data)
      ? (body as { data: Array<{ quota_usage?: unknown; config?: { quota_total?: unknown } }> })
          .data[0]
      : undefined;

  const quotaUsage = Number(row?.quota_usage ?? 0);
  const quotaTotal = Number(row?.config?.quota_total ?? 0);

  if (Number.isFinite(quotaTotal) && quotaTotal > 0 && quotaUsage >= quotaTotal) {
    throw new Error(`Kuota publikasi harian Instagram penuh (${quotaUsage}/${quotaTotal}).`);
  }

  return { quotaUsage, quotaTotal };
}

async function createMediaContainer(
  ctx: InstagramApiContext,
  payload: Record<string, string>,
): Promise<string> {
  const fetchFn = ctx.fetchFn ?? fetch;
  const baseUrl = buildGraphBaseUrl(ctx.apiVersion);
  const params = new URLSearchParams(payload);

  const response = await fetchFn(`${baseUrl}/${encodeURIComponent(ctx.igUserId)}/media`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ctx.accessToken}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params.toString(),
  });
  const body = await safeParseJson(response);

  if (!response.ok) {
    throw extractGraphError(response.status, body, 'Gagal membuat media container Instagram');
  }

  const id =
    body && typeof body === 'object' ? String((body as { id?: unknown }).id ?? '').trim() : '';
  if (!id) {
    throw new Error('Respons pembuatan media container tidak menyertakan id');
  }
  return id;
}

export async function pollContainerStatus(params: PollContainerParams): Promise<string> {
  const fetchFn = params.fetchFn ?? fetch;
  const sleep = params.sleepFn ?? defaultSleep;
  const now = params.nowFn ?? Date.now;
  const baseUrl = buildGraphBaseUrl(params.apiVersion);
  const deadline = now() + params.timeoutSeconds * 1000;

  while (true) {
    const response = await fetchFn(
      `${baseUrl}/${encodeURIComponent(params.containerId)}?fields=status_code,status`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${params.accessToken}` },
      },
    );
    const body = await safeParseJson(response);

    if (!response.ok) {
      throw extractGraphError(response.status, body, 'Gagal memeriksa status container Instagram');
    }

    const statusCode =
      body && typeof body === 'object'
        ? String((body as { status_code?: unknown }).status_code ?? '').trim().toUpperCase()
        : '';
    const detail =
      body && typeof body === 'object'
        ? String((body as { status?: unknown }).status ?? '').trim()
        : '';

    if (statusCode === 'FINISHED') {
      return statusCode;
    }

    if (statusCode === 'ERROR' || statusCode === 'EXPIRED') {
      throw new Error(
        `Container Instagram ${params.containerId} gagal (${statusCode})${detail ? `: ${detail}` : ''}`,
      );
    }

    if (now() >= deadline) {
      throw new Error(
        `Timeout menunggu container Instagram ${params.containerId} setelah ${params.timeoutSeconds} detik (status terakhir: ${statusCode || 'UNKNOWN'}).`,
      );
    }

    await sleep(params.pollSeconds * 1000);
  }
}

export async function prepareAndWaitContainer(
  params: PrepareContainerParams,
): Promise<{ containerId: string; childContainerIds: string[] }> {
  await checkPublishingLimit(params);

  const normalizedFormat = params.format.trim().toUpperCase();
  let containerId: string;
  const childContainerIds: string[] = [];

  if (normalizedFormat === 'CAROUSEL') {
    if (params.mediaUrls.length < 2) {
      throw new Error('CAROUSEL membutuhkan minimal 2 mediaUrl.');
    }

    for (const url of params.mediaUrls) {
      const childId = await createMediaContainer(params, {
        image_url: url,
        is_carousel_item: 'true',
      });
      childContainerIds.push(childId);
    }

    containerId = await createMediaContainer(params, {
      media_type: 'CAROUSEL',
      children: childContainerIds.join(','),
      caption: params.caption,
    });
  } else {
    const firstUrl = params.mediaUrls[0];
    if (!firstUrl) {
      throw new Error('SINGLE_POST membutuhkan 1 mediaUrl.');
    }
    containerId = await createMediaContainer(params, {
      image_url: firstUrl,
      caption: params.caption,
    });
  }

  await params.onContainerCreated?.(containerId);

  await pollContainerStatus({
    apiVersion: params.apiVersion,
    igUserId: params.igUserId,
    accessToken: params.accessToken,
    containerId,
    pollSeconds: params.pollSeconds,
    timeoutSeconds: params.timeoutSeconds,
    fetchFn: params.fetchFn,
    sleepFn: params.sleepFn,
    nowFn: params.nowFn,
  });

  return { containerId, childContainerIds };
}
