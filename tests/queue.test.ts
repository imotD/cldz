import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import type pg from 'pg';
import type { ContentRow, PublishingLogRow, ScheduleHistoryRow } from '../src/google/sheets.js';
import {
  rescheduleMissedContent,
  scheduleRetryContent,
  type JobRow,
} from '../src/queue/jobs.js';
import { runStartupRecovery } from '../src/queue/recovery.js';
import { createScheduler } from '../src/queue/scheduler.js';
import { createWorker } from '../src/queue/worker.js';

function makeContent(overrides: Partial<ContentRow> = {}): ContentRow {
  return {
    CONTENT_ID: 'CLDZ-001',
    TITLE: 'Promo Akhir Tahun',
    CONTENT_TYPE: 'PROMO',
    FORMAT: 'SINGLE_POST',
    CREATED_AT: '2026-12-22T09:00:00+07:00',
    DRIVE_FOLDER_ID: 'drv-folder-1',
    CAPTION: 'Caption siap tayang',
    STATUS: 'APPROVED',
    SCHEDULED_AT: '2026-12-22T19:00:00+07:00',
    APPROVED_AT: '2026-12-22T10:00:00+07:00',
    PUBLISHED_AT: '',
    INSTAGRAM_POST_ID: '',
    RETRY_COUNT: '0',
    LAST_ERROR: '',
    ...overrides,
  };
}

function makeJob(overrides: Partial<JobRow> = {}): JobRow {
  return {
    id: '1',
    content_id: 'CLDZ-001',
    schedule_id: 'SCH-001',
    run_at: new Date('2026-12-22T12:00:00.000Z'),
    state: 'PENDING',
    container_id: null,
    post_id: null,
    log_id: null,
    publish_attempted_at: null,
    error: null,
    created_at: new Date('2026-12-22T10:00:00.000Z'),
    updated_at: new Date('2026-12-22T10:00:00.000Z'),
    ...overrides,
  };
}

function createFakePool(initialJobs: JobRow[] = []) {
  const jobs: JobRow[] = initialJobs.map((j) => ({ ...j }));
  let nextId = jobs.length + 1;

  const query = async (sql: string, params: unknown[] = []) => {
    const normalized = sql.replace(/\s+/g, ' ').trim();

    if (normalized.startsWith('SELECT pg_try_advisory_lock')) {
      return { rows: [{ locked: true }], rowCount: 1 };
    }
    if (normalized.startsWith('SELECT pg_advisory_unlock')) {
      return { rows: [{ pg_advisory_unlock: true }], rowCount: 1 };
    }
    if (normalized.startsWith('SELECT COUNT(*)::text AS count FROM jobs')) {
      return { rows: [{ count: String(jobs.length) }], rowCount: 1 };
    }
    if (normalized.includes("WHERE state = 'RUNNING'")) {
      const rows = jobs.filter((j) => j.state === 'RUNNING');
      return { rows, rowCount: rows.length };
    }
    if (normalized.includes("WHERE state = 'PENDING' AND run_at <= NOW()")) {
      const rows = jobs
        .filter((j) => j.state === 'PENDING')
        .sort((a, b) => a.run_at.getTime() - b.run_at.getTime());
      return { rows, rowCount: rows.length };
    }
    if (normalized.includes("WHERE state = 'PENDING'")) {
      const rows = jobs.filter((j) => j.state === 'PENDING');
      return { rows, rowCount: rows.length };
    }
    if (normalized.startsWith('WITH next_job AS')) {
      const next = jobs.find((j) => j.state === 'PENDING');
      if (!next) {
        return { rows: [], rowCount: 0 };
      }
      next.state = 'RUNNING';
      return { rows: [{ ...next }], rowCount: 1 };
    }
    if (normalized.startsWith('SELECT * FROM jobs WHERE content_id = $1')) {
      const contentId = params[0] as string;
      const active = jobs.find(
        (j) =>
          j.content_id === contentId &&
          ['PENDING', 'RUNNING', 'WAITING_USER', 'UNCERTAIN'].includes(j.state),
      );
      return { rows: active ? [{ ...active }] : [], rowCount: active ? 1 : 0 };
    }
    if (normalized.startsWith('INSERT INTO jobs')) {
      const row = makeJob({
        id: String(nextId++),
        content_id: params[0] as string,
        schedule_id: params[1] as string,
        run_at: new Date(params[2] as string),
        state: 'PENDING',
      });
      jobs.push(row);
      return { rows: [{ ...row }], rowCount: 1 };
    }
    if (normalized.startsWith("UPDATE jobs SET state = 'CANCELLED'")) {
      const contentId = params[0] as string;
      const allowed = params[1] as string[];
      const reason = params[2] as string;
      let count = 0;
      for (const j of jobs) {
        if (j.content_id === contentId && allowed.includes(j.state)) {
          j.state = 'CANCELLED';
          j.error = reason;
          count += 1;
        }
      }
      return { rows: [], rowCount: count };
    }
    if (normalized.startsWith('UPDATE jobs SET')) {
      const id = params[0] as string;
      const state = params[1] as JobRow['state'];
      const target = jobs.find((j) => j.id === id);
      if (target) {
        target.state = state;
        const setParts = normalized
          .replace(/^UPDATE jobs SET /, '')
          .replace(/ WHERE id = \$1$/, '')
          .split(',')
          .map((s) => s.trim());
        for (const part of setParts) {
          const m = /^(\w+) = \$(\d+)$/.exec(part);
          if (!m) continue;
          const col = m[1]!;
          const pIdx = Number(m[2]) - 1;
          if (col === 'error') target.error = params[pIdx] as string | null;
          if (col === 'log_id') target.log_id = params[pIdx] as string | null;
          if (col === 'container_id') target.container_id = params[pIdx] as string | null;
          if (col === 'post_id') target.post_id = params[pIdx] as string | null;
        }
      }
      return { rows: [], rowCount: target ? 1 : 0 };
    }
    if (normalized.startsWith('INSERT INTO media') || normalized.startsWith('DELETE FROM media')) {
      return { rows: [], rowCount: 0 };
    }
    if (normalized.includes('SELECT m.file_path')) {
      return { rows: [], rowCount: 0 };
    }
    throw new Error(`Unexpected SQL in fake pool: ${normalized}`);
  };

  const pool = {
    jobs,
    query,
    async connect() {
      return { query, release() {} };
    },
  } as unknown as pg.Pool & { jobs: JobRow[] };

  return pool;
}

describe('transisi jadwal ulang & retry', () => {
  it('RESCHEDULE menandai jadwal lama SUPERSEDED dan tidak menambah RETRY_COUNT', async () => {
    const pool = createFakePool([makeJob({ state: 'WAITING_USER' })]);
    let content = makeContent({ RETRY_COUNT: '2' });
    const history: ScheduleHistoryRow[] = [
      {
        SCHEDULE_ID: 'SCH-OLD',
        CONTENT_ID: 'CLDZ-001',
        SCHEDULED_AT: '2026-12-22T19:00:00+07:00',
        SCHEDULE_TYPE: 'ORIGINAL',
        CREATED_AT: '2026-12-22T10:00:00+07:00',
        SCHEDULE_STATUS: 'PENDING',
      },
    ];

    const res = await rescheduleMissedContent(
      {
        pool,
        driveApprovedFolderId: 'drv-approved',
        drive: { async moveFolder() {} },
        sheets: {
          async getContentById() {
            return content;
          },
          async updateContent(_id, patch) {
            content = { ...content, ...patch };
          },
          async listScheduleHistory() {
            return history;
          },
          async appendScheduleHistory(entry) {
            history.push(entry);
          },
          async updateScheduleStatus(id, status) {
            const target = history.find((h) => h.SCHEDULE_ID === id);
            if (target) target.SCHEDULE_STATUS = status;
          },
        },
      },
      'CLDZ-001',
      new Date('2026-12-23T12:00:00.000Z'),
    );

    assert.equal(history[0]?.SCHEDULE_STATUS, 'SUPERSEDED');
    assert.equal(history[1]?.SCHEDULE_TYPE, 'RESCHEDULE');
    assert.equal(history[1]?.SCHEDULE_STATUS, 'PENDING');
    assert.equal(pool.jobs[0]?.state, 'CANCELLED');
    assert.equal(pool.jobs[1]?.state, 'PENDING');
    assert.equal(content.RETRY_COUNT, '2');
    assert.equal(res.job.state, 'PENDING');
  });

  it('RETRY menaikkan RETRY_COUNT, memindahkan folder ke APPROVED, dan membuat job PENDING baru', async () => {
    const pool = createFakePool([]);
    let content = makeContent({ STATUS: 'FAILED', RETRY_COUNT: '1', LAST_ERROR: 'Network timeout' });
    const history: ScheduleHistoryRow[] = [];
    const moved: Array<{ from: string; to: string }> = [];

    const res = await scheduleRetryContent(
      {
        pool,
        driveApprovedFolderId: 'drv-approved',
        drive: {
          async moveFolder(from, to) {
            moved.push({ from, to });
          },
        },
        sheets: {
          async getContentById() {
            return content;
          },
          async updateContent(_id, patch) {
            content = { ...content, ...patch };
          },
          async listScheduleHistory() {
            return history;
          },
          async appendScheduleHistory(entry) {
            history.push(entry);
          },
          async updateScheduleStatus() {},
        },
      },
      'CLDZ-001',
      new Date('2026-12-23T12:00:00.000Z'),
    );

    assert.equal(res.retryCount, 2);
    assert.equal(content.STATUS, 'APPROVED');
    assert.equal(content.RETRY_COUNT, '2');
    assert.equal(content.LAST_ERROR, '');
    assert.deepEqual(moved, [{ from: 'drv-folder-1', to: 'drv-approved' }]);
    assert.equal(history[0]?.SCHEDULE_TYPE, 'RETRY');
    assert.equal(pool.jobs[0]?.state, 'PENDING');
  });
});

describe('worker DRY_RUN, scheduler, & startup recovery', () => {
  it('worker memproses job DRY_RUN end-to-end dengan cek ulang Sheets awal dan akhir', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'cldz-worker-'));
    try {
      const pool = createFakePool([makeJob()]);
      let content = makeContent();
      const logs: PublishingLogRow[] = [];
      const history: ScheduleHistoryRow[] = [
        {
          SCHEDULE_ID: 'SCH-001',
          CONTENT_ID: 'CLDZ-001',
          SCHEDULED_AT: '2026-12-22T19:00:00+07:00',
          SCHEDULE_TYPE: 'ORIGINAL',
          CREATED_AT: '2026-12-22T10:00:00+07:00',
          SCHEDULE_STATUS: 'PENDING',
        },
      ];
      let movedTo = '';
      let publishedEvent: { dryRun: boolean; postId: string } | null = null;

      const worker = createWorker({
        pool,
        config: {
          dryRun: true,
          mediaTempDir: tmpDir,
          mediaMaxBytes: 10 * 1024 * 1024,
          publicBaseUrl: 'https://cldz.example.com',
          drivePublishedFolderId: 'drv-published',
          driveFailedFolderId: 'drv-failed',
        },
        sheets: {
          async getContentById() {
            return content;
          },
          async updateContent(_id, patch) {
            content = { ...content, ...patch };
          },
          async listPublishingLogs() {
            return logs;
          },
          async appendPublishingLog(entry) {
            logs.push(entry);
          },
          async updatePublishingLogResult(logId, patch) {
            const target = logs.find((l) => l.LOG_ID === logId);
            if (target) Object.assign(target, patch);
          },
          async updateScheduleStatus(id, status) {
            const target = history.find((h) => h.SCHEDULE_ID === id);
            if (target) target.SCHEDULE_STATUS = status;
          },
        },
        drive: {
          async listFilesInFolder() {
            return [{ id: 'file-1', name: 'slide-1.jpg', mimeType: 'image/jpeg', size: 1000 }];
          },
          async downloadFile(_fileId, destPath) {
            await sharp({
              create: { width: 400, height: 500, channels: 3, background: { r: 10, g: 20, b: 30 } },
            })
              .jpeg()
              .toFile(destPath);
            return 1000;
          },
          async moveFolder(_folderId, target) {
            movedTo = target;
          },
        },
        notifier: {
          async onPublished(params) {
            publishedEvent = { dryRun: params.dryRun, postId: params.postId };
          },
          async onFailed() {},
          async onCancelled() {},
        },
      });

      await worker.drain();

      assert.equal(pool.jobs[0]?.state, 'DONE');
      assert.equal(content.STATUS, 'PUBLISHED');
      assert.equal(movedTo, 'drv-published');
      assert.equal(history[0]?.SCHEDULE_STATUS, 'COMPLETED');
      assert.equal(logs[0]?.RESULT, 'SUCCESS');
      assert.ok(publishedEvent);
      assert.equal((publishedEvent as { dryRun: boolean }).dryRun, true);
      assert.ok((publishedEvent as { postId: string }).postId.startsWith('DRY_RUN-'));
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('scheduler menandai job terlewat WAITING_USER jika worker tidak sibuk', async () => {
    const pool = createFakePool([
      makeJob({ run_at: new Date('2026-12-22T12:00:00.000Z') }),
    ]);
    const missed: string[] = [];

    const scheduler = createScheduler({
      pool,
      intervalSeconds: 60,
      lateToleranceMinutes: 10,
      mediaTempDir: os.tmpdir(),
      worker: {
        async drain() {},
        isBusy: () => false,
      },
      onMissedJob: async (job) => {
        missed.push(job.content_id);
      },
      now: () => new Date('2026-12-22T12:15:00.000Z'),
    });

    await scheduler.tick();
    assert.equal(pool.jobs[0]?.state, 'WAITING_USER');
    assert.deepEqual(missed, ['CLDZ-001']);
  });

  it('recovery membedakan RUNNING sebelum publish (FAILED) vs sesudah publish (UNCERTAIN)', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'cldz-rec-'));
    try {
      const pool = createFakePool([
        makeJob({ id: '1', content_id: 'C-BEFORE', state: 'RUNNING', publish_attempted_at: null }),
        makeJob({
          id: '2',
          content_id: 'C-AFTER',
          state: 'RUNNING',
          publish_attempted_at: new Date('2026-12-22T12:01:00.000Z'),
          container_id: 'CONT-99',
        }),
      ]);
      const failedIds: string[] = [];
      const uncertainIds: string[] = [];

      const report = await runStartupRecovery({
        pool,
        mediaTempDir: tmpDir,
        driveFailedFolderId: 'drv-failed',
        lateToleranceMinutes: 10,
        drive: { async moveFolder() {} },
        sheets: {
          async listContents() {
            return [];
          },
          async getContentById(id) {
            return makeContent({ CONTENT_ID: id, STATUS: 'PUBLISHING' });
          },
          async updateContent() {},
          async listScheduleHistory() {
            return [];
          },
          async appendScheduleHistory() {},
          async updateScheduleStatus() {},
          async listPublishingLogs() {
            return [];
          },
          async updatePublishingLogResult() {},
        },
        notifier: {
          async onMissedJob() {},
          async onRecoveryFailed({ contentId }) {
            failedIds.push(contentId);
          },
          async onUncertainJob({ job }) {
            uncertainIds.push(job.content_id);
          },
          async onPublishingNeedsCheck() {},
        },
        now: () => new Date('2026-12-22T12:05:00.000Z'),
      });

      assert.equal(report.runningFailed, 1);
      assert.equal(report.runningUncertain, 1);
      assert.equal(pool.jobs[0]?.state, 'FAILED');
      assert.equal(pool.jobs[1]?.state, 'UNCERTAIN');
      assert.deepEqual(failedIds, ['C-BEFORE']);
      assert.deepEqual(uncertainIds, ['C-AFTER']);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('recovery membangun ulang antrean jika tabel jobs kosong', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'cldz-rebuild-'));
    try {
      const pool = createFakePool([]);
      const missedIds: string[] = [];
      const checkIds: string[] = [];

      const report = await runStartupRecovery({
        pool,
        mediaTempDir: tmpDir,
        driveFailedFolderId: 'drv-failed',
        lateToleranceMinutes: 10,
        drive: { async moveFolder() {} },
        sheets: {
          async listContents() {
            return [
              makeContent({
                CONTENT_ID: 'FUTURE-1',
                STATUS: 'APPROVED',
                SCHEDULED_AT: '2026-12-22T20:00:00+07:00',
              }),
              makeContent({
                CONTENT_ID: 'MISSED-1',
                STATUS: 'APPROVED',
                SCHEDULED_AT: '2026-12-22T18:00:00+07:00',
              }),
              makeContent({
                CONTENT_ID: 'PUB-1',
                STATUS: 'PUBLISHING',
              }),
            ];
          },
          async getContentById() {
            return null;
          },
          async updateContent() {},
          async listScheduleHistory() {
            return [];
          },
          async appendScheduleHistory() {},
          async updateScheduleStatus() {},
          async listPublishingLogs() {
            return [
              {
                LOG_ID: 'LOG-1',
                CONTENT_ID: 'PUB-1',
                SCHEDULE_ID: 'SCH-9',
                ATTEMPT_NUMBER: '1',
                STARTED_AT: '2026-12-22T18:55:00+07:00',
                FINISHED_AT: '',
                RESULT: '',
                ERROR_MESSAGE: '',
                CONTAINER_ID: 'CONT-XYZ',
                INSTAGRAM_POST_ID: '',
              },
            ];
          },
          async updatePublishingLogResult() {},
        },
        notifier: {
          async onMissedJob(job) {
            missedIds.push(job.content_id);
          },
          async onRecoveryFailed() {},
          async onUncertainJob() {},
          async onPublishingNeedsCheck({ contentId }) {
            checkIds.push(contentId);
          },
        },
        now: () => new Date('2026-12-22T19:00:00+07:00'),
      });

      assert.equal(report.rebuiltPending, 1);
      assert.equal(report.rebuiltMissed, 1);
      assert.equal(report.publishingChecked, 1);
      assert.deepEqual(missedIds, ['MISSED-1']);
      assert.deepEqual(checkIds, ['PUB-1']);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
