import { buildGraphBaseUrl, safeParseJson, type FetchFn } from './client.js';

export const DEFAULT_VERIFY_DELAYS_MS = [30_000, 60_000, 120_000] as const;

export interface VerifyPublicationParams {
  apiVersion: string;
  igUserId: string;
  accessToken: string;
  containerId: string | null;
  expectedCaption?: string;
  publishAttemptedAt?: Date | null;
  delaysMs?: readonly number[];
  fetchFn?: FetchFn;
  sleepFn?: (ms: number) => Promise<void>;
}

export type VerifyPublicationResult =
  | { status: 'PUBLISHED'; postId: string; attempts: number }
  | { status: 'UNCERTAIN'; reason: string; attempts: number };

interface RecentMediaItem {
  id?: unknown;
  caption?: unknown;
  timestamp?: unknown;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

function isMatchingMedia(
  item: RecentMediaItem,
  expectedCaption: string | undefined,
  publishAttemptedAt: Date | null | undefined,
): boolean {
  const id = String(item.id ?? '').trim();
  if (!id) {
    return false;
  }

  const captionMatches =
    expectedCaption === undefined ||
    String(item.caption ?? '').trim() === expectedCaption.trim();

  if (!captionMatches) {
    return false;
  }

  if (publishAttemptedAt) {
    const itemTime = new Date(String(item.timestamp ?? ''));
    if (Number.isNaN(itemTime.getTime())) {
      return false;
    }
    // Beri toleransi selisih jam kecil (60 detik)
    return itemTime.getTime() >= publishAttemptedAt.getTime() - 60_000;
  }

  return true;
}

export async function verifyUncertainPublication(
  params: VerifyPublicationParams,
): Promise<VerifyPublicationResult> {
  const fetchFn = params.fetchFn ?? fetch;
  const sleep = params.sleepFn ?? defaultSleep;
  const delays = params.delaysMs ?? DEFAULT_VERIFY_DELAYS_MS;
  const baseUrl = buildGraphBaseUrl(params.apiVersion);

  let lastReason = 'Status publikasi belum dapat dikonfirmasi.';

  for (let i = 0; i < delays.length; i++) {
    const delayMs = delays[i]!;
    if (delayMs > 0) {
      await sleep(delayMs);
    }

    const attempt = i + 1;
    let containerStatus = '';

    if (params.containerId) {
      try {
        const containerRes = await fetchFn(
          `${baseUrl}/${encodeURIComponent(params.containerId)}?fields=status_code`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${params.accessToken}` },
          },
        );
        const containerBody = await safeParseJson(containerRes);
        if (containerRes.ok && containerBody && typeof containerBody === 'object') {
          containerStatus = String(
            (containerBody as { status_code?: unknown }).status_code ?? '',
          )
            .trim()
            .toUpperCase();
        }
      } catch (err) {
        lastReason = `Gagal cek status container: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    try {
      const mediaRes = await fetchFn(
        `${baseUrl}/${encodeURIComponent(params.igUserId)}/media?fields=id,caption,timestamp&limit=5`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${params.accessToken}` },
        },
      );
      const mediaBody = await safeParseJson(mediaRes);

      if (mediaRes.ok && mediaBody && typeof mediaBody === 'object') {
        const items = Array.isArray((mediaBody as { data?: unknown }).data)
          ? ((mediaBody as { data: RecentMediaItem[] }).data ?? [])
          : [];

        const matched = items.find((item) =>
          isMatchingMedia(item, params.expectedCaption, params.publishAttemptedAt),
        );

        if (matched) {
          return {
            status: 'PUBLISHED',
            postId: String(matched.id).trim(),
            attempts: attempt,
          };
        }

        lastReason = containerStatus
          ? `Container status=${containerStatus}, tetapi media belum muncul di 5 post terbaru.`
          : 'Media belum ditemukan di 5 post terbaru.';
      } else {
        lastReason = `Cek media terbaru mengembalikan HTTP ${mediaRes.status}.`;
      }
    } catch (err) {
      lastReason = `Gagal cek media terbaru: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  return {
    status: 'UNCERTAIN',
    reason: lastReason,
    attempts: delays.length,
  };
}
