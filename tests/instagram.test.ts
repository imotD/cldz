import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkPublishingLimit,
  pollContainerStatus,
  prepareAndWaitContainer,
} from '../src/instagram/container.js';
import { publishContainer, UncertainPublishError } from '../src/instagram/publish.js';
import { decryptToken, encryptToken } from '../src/instagram/token.js';
import { verifyUncertainPublication } from '../src/instagram/verify.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('enkripsi token AES-256-GCM', () => {
  const keyHex = 'a'.repeat(64);

  it('mengenkripsi dan mendekripsi token dengan IV acak', () => {
    const first = encryptToken('EAAa_secret_token', keyHex);
    const second = encryptToken('EAAa_secret_token', keyHex);

    assert.notEqual(first, second);
    assert.equal(first.split(':').length, 3);
    assert.equal(decryptToken(first, keyHex), 'EAAa_secret_token');
    assert.equal(decryptToken(second, keyHex), 'EAAa_secret_token');
  });

  it('menolak payload rusak atau kunci salah', () => {
    const encrypted = encryptToken('EAAa_secret_token', keyHex);
    assert.throws(() => decryptToken(encrypted, 'b'.repeat(64)));
    assert.throws(() => decryptToken('invalid-format', keyHex), /tidak valid/);
  });
});

describe('checkPublishingLimit & container polling', () => {
  it('lolos jika kuota masih tersedia dan gagal jika kuota penuh', async () => {
    const ok = await checkPublishingLimit({
      apiVersion: 'v22.0',
      igUserId: '17841402208810247',
      accessToken: 'tok',
      fetchFn: async (url) => {
        assert.match(String(url), /^https:\/\/graph\.facebook\.com\/v22\.0\/17841402208810247\/content_publishing_limit/);
        return jsonResponse(200, {
          data: [{ quota_usage: 5, config: { quota_total: 100 } }],
        });
      },
    });
    assert.deepEqual(ok, { quotaUsage: 5, quotaTotal: 100 });

    await assert.rejects(
      () =>
        checkPublishingLimit({
          apiVersion: 'v22.0',
          igUserId: '17841402208810247',
          accessToken: 'tok',
          fetchFn: async () =>
            jsonResponse(200, {
              data: [{ quota_usage: 100, config: { quota_total: 100 } }],
            }),
        }),
      /penuh/,
    );
  });

  it('membuat CAROUSEL container, menyimpan CONTAINER_ID sebelum polling, dan menunggu FINISHED', async () => {
    const events: string[] = [];
    let pollCount = 0;

    const mockFetch: typeof fetch = async (url, init) => {
      const urlStr = String(url);
      if (urlStr.includes('/content_publishing_limit')) {
        events.push('limit');
        return jsonResponse(200, { data: [{ quota_usage: 0, config: { quota_total: 100 } }] });
      }
      if (urlStr.endsWith('/media') && init?.method === 'POST') {
        const body = String(init.body ?? '');
        if (body.includes('is_carousel_item=true')) {
          const idx = events.filter((e) => e.startsWith('child')).length + 1;
          events.push(`child-${idx}`);
          return jsonResponse(200, { id: `child_${idx}` });
        }
        events.push('parent');
        assert.match(body, /media_type=CAROUSEL/);
        assert.match(body, /children=child_1%2Cchild_2/);
        return jsonResponse(200, { id: 'parent_1' });
      }
      if (urlStr.includes('/parent_1?fields=status_code,status')) {
        pollCount += 1;
        events.push(`poll-${pollCount}`);
        return jsonResponse(200, {
          status_code: pollCount === 1 ? 'IN_PROGRESS' : 'FINISHED',
        });
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const result = await prepareAndWaitContainer({
      apiVersion: 'v22.0',
      igUserId: '17841402208810247',
      accessToken: 'tok',
      format: 'CAROUSEL',
      caption: 'Caption test',
      mediaUrls: ['https://example.com/media/1', 'https://example.com/media/2'],
      pollSeconds: 10,
      timeoutSeconds: 300,
      fetchFn: mockFetch,
      sleepFn: async () => {},
      onContainerCreated: async (containerId) => {
        events.push(`saved-${containerId}`);
      },
    });

    assert.equal(result.containerId, 'parent_1');
    assert.deepEqual(result.childContainerIds, ['child_1', 'child_2']);
    assert.deepEqual(events, [
      'limit',
      'child-1',
      'child-2',
      'parent',
      'saved-parent_1',
      'poll-1',
      'poll-2',
    ]);
  });

  it('fail-fast saat status container ERROR atau EXPIRED', async () => {
    await assert.rejects(
      () =>
        pollContainerStatus({
          apiVersion: 'v22.0',
          igUserId: '17841402208810247',
          accessToken: 'tok',
          containerId: 'c_err',
          pollSeconds: 10,
          timeoutSeconds: 300,
          sleepFn: async () => {},
          fetchFn: async () => jsonResponse(200, { status_code: 'ERROR', status: 'Bad image' }),
        }),
      /ERROR/,
    );

    await assert.rejects(
      () =>
        pollContainerStatus({
          apiVersion: 'v22.0',
          igUserId: '17841402208810247',
          accessToken: 'tok',
          containerId: 'c_exp',
          pollSeconds: 10,
          timeoutSeconds: 300,
          sleepFn: async () => {},
          fetchFn: async () => jsonResponse(200, { status_code: 'EXPIRED' }),
        }),
      /EXPIRED/,
    );
  });
});

describe('publishContainer', () => {
  it('tidak memanggil media_publish saat DRY_RUN=true', async () => {
    let fetchCalled = false;
    let attemptRecorded = false;

    const result = await publishContainer({
      apiVersion: 'v22.0',
      igUserId: '17841402208810247',
      accessToken: 'tok',
      containerId: 'c_1',
      contentId: 'CLDZ-001',
      dryRun: true,
      nowFn: () => 1700000000000,
      onBeforePublishAttempt: async () => {
        attemptRecorded = true;
      },
      fetchFn: async () => {
        fetchCalled = true;
        return jsonResponse(200, { id: 'real_id' });
      },
    });

    assert.equal(fetchCalled, false);
    assert.equal(attemptRecorded, false);
    assert.equal(result.postId, 'DRY_RUN_1700000000000');
  });

  it('mencatat publish_attempted_at sebelum memanggil media_publish dan melempar UncertainPublishError saat timeout', async () => {
    const order: string[] = [];

    await assert.rejects(
      () =>
        publishContainer({
          apiVersion: 'v22.0',
          igUserId: '17841402208810247',
          accessToken: 'tok',
          containerId: 'c_timeout',
          contentId: 'CLDZ-002',
          dryRun: false,
          onBeforePublishAttempt: async () => {
            order.push('recorded');
          },
          fetchFn: async () => {
            order.push('http');
            throw new Error('socket hang up');
          },
        }),
      (err: unknown) => {
        assert.ok(err instanceof UncertainPublishError);
        assert.equal(err.containerId, 'c_timeout');
        return true;
      },
    );

    assert.deepEqual(order, ['recorded', 'http']);
  });
});

describe('verifyUncertainPublication', () => {
  it('mengonfirmasi PUBLISHED di percobaan kedua tanpa pernah memanggil media_publish', async () => {
    let mediaChecks = 0;

    const result = await verifyUncertainPublication({
      apiVersion: 'v22.0',
      igUserId: '17841402208810247',
      accessToken: 'tok',
      containerId: 'c_123',
      expectedCaption: 'Halo CLDZ',
      publishAttemptedAt: new Date('2026-12-22T12:00:00Z'),
      delaysMs: [0, 0, 0],
      sleepFn: async () => {},
      fetchFn: async (url) => {
        const urlStr = String(url);
        assert.equal(urlStr.includes('media_publish'), false);
        if (urlStr.includes('/c_123?fields=status_code')) {
          return jsonResponse(200, { status_code: mediaChecks >= 1 ? 'PUBLISHED' : 'FINISHED' });
        }
        mediaChecks += 1;
        if (mediaChecks === 1) {
          return jsonResponse(200, { data: [] });
        }
        return jsonResponse(200, {
          data: [
            {
              id: 'ig_post_999',
              caption: 'Halo CLDZ',
              timestamp: '2026-12-22T12:00:15Z',
            },
          ],
        });
      },
    });

    assert.deepEqual(result, {
      status: 'PUBLISHED',
      postId: 'ig_post_999',
      attempts: 2,
    });
  });

  it('mengembalikan UNCERTAIN setelah 3 percobaan tanpa kecocokan', async () => {
    const result = await verifyUncertainPublication({
      apiVersion: 'v22.0',
      igUserId: '17841402208810247',
      accessToken: 'tok',
      containerId: 'c_456',
      expectedCaption: 'Belum terbit',
      delaysMs: [0, 0, 0],
      sleepFn: async () => {},
      fetchFn: async (url) => {
        if (String(url).includes('/c_456')) {
          return jsonResponse(200, { status_code: 'FINISHED' });
        }
        return jsonResponse(200, { data: [] });
      },
    });

    assert.equal(result.status, 'UNCERTAIN');
    assert.equal(result.attempts, 3);
  });
});
