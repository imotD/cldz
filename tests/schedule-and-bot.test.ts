import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseCallbackData } from '../src/bot/handlers.js';
import { buildCallbackData, escapeHtml } from '../src/bot/notifications.js';
import {
  getWibDateString,
  isJobMissed,
  isSameScheduleTime,
  parseDateOnlyInput,
  parseScheduleInputWib,
} from '../src/queue/schedule.js';

describe('parser jadwal & tanggal WIB', () => {
  const now = new Date('2026-12-22T10:00:00+07:00');

  it('memparse format YYYY-MM-DD HH:mm sebagai WIB (+07:00) jika di masa depan', () => {
    const res = parseScheduleInputWib('2026-12-22 19:00', now);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.sheetIso, '2026-12-22T19:00:00+07:00');
      assert.equal(res.telegramLabel, '2026-12-22 19:00 WIB');
      assert.equal(res.date.toISOString(), '2026-12-22T12:00:00.000Z');
    }
  });

  it('menolak jadwal yang sudah lewat, format salah, atau tanggal kalender tidak valid', () => {
    assert.equal(parseScheduleInputWib('2026-12-22 09:59', now).ok, false);
    assert.equal(parseScheduleInputWib('2026-12-22 10:00', now).ok, false);
    assert.equal(parseScheduleInputWib('22-12-2026 19:00', now).ok, false);
    assert.equal(parseScheduleInputWib('2026-02-30 19:00', now).ok, false);
    assert.equal(parseScheduleInputWib('2026-12-22 25:00', now).ok, false);
  });

  it('memvalidasi /tanggal dan konversi CREATED_AT ke tanggal WIB', () => {
    assert.equal(parseDateOnlyInput('2026-12-22').ok, true);
    assert.equal(parseDateOnlyInput('2026-02-29').ok, false);
    assert.equal(parseDateOnlyInput('2026/12/22').ok, false);

    // 2026-12-21T18:30:00Z = 2026-12-22 01:30 WIB
    assert.equal(getWibDateString('2026-12-21T18:30:00Z'), '2026-12-22');
    assert.equal(getWibDateString('invalid'), null);
  });

  it('membandingkan SCHEDULED_AT dan mendeteksi keterlambatan > toleransi', () => {
    const runAt = new Date('2026-12-22T12:00:00.000Z');
    assert.equal(isSameScheduleTime('2026-12-22T19:00:00+07:00', runAt), true);
    assert.equal(isSameScheduleTime('2026-12-22T19:01:00+07:00', runAt), false);

    assert.equal(isJobMissed(runAt, new Date('2026-12-22T12:10:00.000Z'), 10), false);
    assert.equal(isJobMissed(runAt, new Date('2026-12-22T12:10:01.000Z'), 10), true);
  });
});

describe('callback_data & escapeHtml', () => {
  it('membangun dan memparse seluruh aksi callback dengan aman (<= 64 byte)', () => {
    const actions = [
      'pv',
      'ed',
      'ap',
      'sc',
      'rt_ask',
      'rt_ok',
      'rt_now',
      'rt_new',
      'ms_now',
      'ms_new',
    ];
    for (const action of actions) {
      const data = buildCallbackData(action, 'CLDZ-001');
      const parsed = parseCallbackData(data);
      assert.deepEqual(parsed, { action, contentId: 'CLDZ-001' });
    }

    assert.throws(() => buildCallbackData('rt_ask', 'A'.repeat(60)));
    assert.equal(parseCallbackData('unknown:CLDZ-001'), null);
    assert.equal(escapeHtml('<b>a & b</b>'), '&lt;b&gt;a &amp; b&lt;/b&gt;');
  });
});
