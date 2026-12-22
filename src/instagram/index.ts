import type pg from 'pg';
import type { AppConfig } from '../config.js';
import type { SheetsClient } from '../google/sheets.js';
import { logger } from '../logger.js';
import type { ContentPublisher } from '../queue/worker.js';
import type { FetchFn } from './client.js';
import { prepareAndWaitContainer } from './container.js';
import { publishContainer } from './publish.js';
import type { TokenManager } from './token.js';
import { verifyUncertainPublication, type VerifyPublicationResult } from './verify.js';

export interface InstagramPublisherDeps {
  pool: pg.Pool;
  sheets: Pick<SheetsClient, 'updatePublishingLogResult'>;
  tokenManager: Pick<TokenManager, 'getAccessToken'>;
  config: Pick<
    AppConfig,
    | 'igApiVersion'
    | 'igUserId'
    | 'dryRun'
    | 'igContainerPollSeconds'
    | 'igContainerTimeoutSeconds'
  >;
  fetchFn?: FetchFn;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
}

export function createInstagramPublisher(deps: InstagramPublisherDeps): ContentPublisher {
  return {
    async publish({ job, content, mediaUrls }) {
      const accessToken = await deps.tokenManager.getAccessToken();

      const { containerId } = await prepareAndWaitContainer({
        apiVersion: deps.config.igApiVersion,
        igUserId: deps.config.igUserId,
        accessToken,
        format: content.FORMAT,
        caption: content.CAPTION,
        mediaUrls,
        pollSeconds: deps.config.igContainerPollSeconds,
        timeoutSeconds: deps.config.igContainerTimeoutSeconds,
        fetchFn: deps.fetchFn,
        sleepFn: deps.sleepFn,
        nowFn: deps.nowFn,
        onContainerCreated: async (createdContainerId) => {
          await deps.pool.query(
            'UPDATE jobs SET container_id = $1, updated_at = NOW() WHERE id = $2',
            [createdContainerId, job.id],
          );
          if (job.log_id) {
            try {
              await deps.sheets.updatePublishingLogResult(job.log_id, {
                CONTAINER_ID: createdContainerId,
              });
            } catch (err) {
              logger.error('Gagal menyimpan CONTAINER_ID ke PUBLISHING_LOG', {
                jobId: job.id,
                logId: job.log_id,
                err,
              });
            }
          }
        },
      });

      return publishContainer({
        apiVersion: deps.config.igApiVersion,
        igUserId: deps.config.igUserId,
        accessToken,
        containerId,
        contentId: job.content_id,
        dryRun: deps.config.dryRun,
        fetchFn: deps.fetchFn,
        nowFn: deps.nowFn,
        onBeforePublishAttempt: async () => {
          await deps.pool.query(
            'UPDATE jobs SET publish_attempted_at = NOW(), updated_at = NOW() WHERE id = $1',
            [job.id],
          );
        },
      });
    },
  };
}

export async function verifyJobPublication(params: {
  tokenManager: Pick<TokenManager, 'getAccessToken'>;
  config: Pick<AppConfig, 'igApiVersion' | 'igUserId'>;
  containerId: string | null;
  expectedCaption?: string;
  publishAttemptedAt?: Date | null;
  delaysMs?: readonly number[];
  fetchFn?: FetchFn;
  sleepFn?: (ms: number) => Promise<void>;
}): Promise<VerifyPublicationResult> {
  const accessToken = await params.tokenManager.getAccessToken();
  return verifyUncertainPublication({
    apiVersion: params.config.igApiVersion,
    igUserId: params.config.igUserId,
    accessToken,
    containerId: params.containerId,
    expectedCaption: params.expectedCaption,
    publishAttemptedAt: params.publishAttemptedAt,
    delaysMs: params.delaysMs,
    fetchFn: params.fetchFn,
    sleepFn: params.sleepFn,
  });
}
