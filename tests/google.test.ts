import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseServiceAccountKey } from '../src/google/auth.js';
import { sortDriveImageFiles, type DriveFileEntry } from '../src/google/drive.js';
import {
  formatSheetWib,
  formatTelegramWib,
  generateLogId,
  generateScheduleId,
  generateUlid,
} from '../src/google/format.js';
import {
  assertRequiredHeaders,
  buildHeaderIndexMap,
  columnIndexToA1,
  findRowIndexById,
  mapRowToObject,
  objectToRowValues,
} from '../src/google/sheets.js';

describe('format WIB & generator ID', () => {
  it('memformat tanggal ke ISO 8601 WIB (+07:00) dan format Telegram', () => {
    const date = new Date('2026-12-22T12:00:00Z'); // 19:00 WIB
    assert.equal(formatSheetWib(date), '2026-12-22T19:00:00+07:00');
    assert.equal(formatTelegramWib(date), '2026-12-22 19:00 WIB');
    assert.equal(formatTelegramWib('2026-12-22T19:00:00+07:00'), '2026-12-22 19:00 WIB');
  });

  it('menghasilkan ULID 26 karakter, SCH-<ULID>, dan LOG-<ULID>', () => {
    const ulid = generateUlid(1766404800000);
    assert.equal(ulid.length, 26);
    assert.match(ulid, /^[0-9A-HJKMNP-TV-Z]{26}$/);
    assert.match(generateScheduleId(), /^SCH-[0-9A-HJKMNP-TV-Z]{26}$/);
    assert.match(generateLogId(), /^LOG-[0-9A-HJKMNP-TV-Z]{26}$/);
  });
});

describe('pemetaan header Google Sheets', () => {
  it('memetakan kolom secara dinamis meski urutan kolom berubah', () => {
    const headers = ['STATUS', ' CONTENT_ID ', 'TITLE', 'CAPTION'];
    const headerMap = buildHeaderIndexMap(headers);

    assert.equal(headerMap.get('STATUS'), 0);
    assert.equal(headerMap.get('CONTENT_ID'), 1);
    assert.equal(headerMap.get('TITLE'), 2);
    assert.equal(headerMap.get('CAPTION'), 3);

    assertRequiredHeaders(headerMap, ['CONTENT_ID', 'STATUS'], 'CONTENTS');

    const row = ['DRAFT', 'CLDZ-001', 'Promo', 'Isi caption'];
    const mapped = mapRowToObject(row, headerMap, ['CONTENT_ID', 'STATUS', 'TITLE', 'CAPTION']);
    assert.deepEqual(mapped, {
      CONTENT_ID: 'CLDZ-001',
      STATUS: 'DRAFT',
      TITLE: 'Promo',
      CAPTION: 'Isi caption',
    });

    const values = objectToRowValues(headers, {
      CONTENT_ID: 'CLDZ-002',
      STATUS: 'APPROVED',
      TITLE: 'Baru',
      CAPTION: 'Halo',
    });
    assert.deepEqual(values, ['APPROVED', 'CLDZ-002', 'Baru', 'Halo']);
  });

  it('menolak header duplikat dan header wajib yang hilang', () => {
    assert.throws(
      () => buildHeaderIndexMap(['CONTENT_ID', 'TITLE', 'CONTENT_ID']),
      /Header duplikat/,
    );
    const headerMap = buildHeaderIndexMap(['CONTENT_ID', 'TITLE']);
    assert.throws(
      () => assertRequiredHeaders(headerMap, ['CONTENT_ID', 'STATUS'], 'CONTENTS'),
      /STATUS/,
    );
  });

  it('mencari indeks baris berdasarkan ID dan mengonversi indeks kolom ke A1', () => {
    const headerMap = buildHeaderIndexMap(['TITLE', 'CONTENT_ID']);
    const dataRows = [
      ['Satu', 'CLDZ-001'],
      ['Dua', 'CLDZ-002'],
    ];

    assert.equal(findRowIndexById(dataRows, headerMap, 'CONTENT_ID', 'CLDZ-002'), 1);
    assert.equal(findRowIndexById(dataRows, headerMap, 'CONTENT_ID', 'TIDAK-ADA'), -1);

    assert.equal(columnIndexToA1(0), 'A');
    assert.equal(columnIndexToA1(25), 'Z');
    assert.equal(columnIndexToA1(26), 'AA');
  });
});

describe('urutan file Google Drive', () => {
  it('mengurutkan slide-N.jpg secara numerik (slide-2 sebelum slide-10)', () => {
    const files: DriveFileEntry[] = [
      { id: '1', name: 'slide-10.jpg', mimeType: 'image/jpeg', size: 100 },
      { id: '2', name: 'extra.png', mimeType: 'image/png', size: 50 },
      { id: '3', name: 'slide-2.jpg', mimeType: 'image/jpeg', size: 100 },
      { id: '4', name: 'slide-1.jpg', mimeType: 'image/jpeg', size: 100 },
    ];

    const sorted = sortDriveImageFiles(files);
    assert.deepEqual(
      sorted.map((f) => f.name),
      ['slide-1.jpg', 'slide-2.jpg', 'slide-10.jpg', 'extra.png'],
    );
  });
});

describe('parseServiceAccountKey', () => {
  it('membaca base64 JSON service account yang valid', () => {
    const encoded = Buffer.from(
      JSON.stringify({
        client_email: 'bot@project.iam.gserviceaccount.com',
        private_key: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n',
        project_id: 'test-project',
      }),
      'utf8',
    ).toString('base64');

    const creds = parseServiceAccountKey(encoded);
    assert.equal(creds.client_email, 'bot@project.iam.gserviceaccount.com');
    assert.equal(creds.project_id, 'test-project');
  });

  it('menolak base64 JSON tidak valid atau tanpa field wajib', () => {
    assert.throws(() => parseServiceAccountKey(''), /kosong/);
    assert.throws(() => parseServiceAccountKey('bukan-json'), /valid/);
    const missing = Buffer.from(JSON.stringify({ client_email: 'only@email' }), 'utf8').toString(
      'base64',
    );
    assert.throws(() => parseServiceAccountKey(missing), /client_email dan private_key/);
  });
});
