import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import type pg from 'pg';
import { cleanupOrphanMedia } from '../src/media/cleanup.js';
import { isPathInsideDir } from '../src/media/server.js';
import {
  filterAndValidateDriveFiles,
  validateCaption,
  validateDownloadedAssets,
} from '../src/media/validator.js';

describe('filterAndValidateDriveFiles', () => {
  it('menerima SINGLE_POST tepat 1 file slide-1.jpg dan mengabaikan file tersembunyi/folder', () => {
    const result = filterAndValidateDriveFiles(
      [
        { id: '1', name: 'slide-1.jpg', mimeType: 'image/jpeg', size: 1000 },
        { id: '2', name: '.DS_Store', mimeType: 'application/octet-stream', size: 100 },
        { id: '3', name: 'subfolder', mimeType: 'application/vnd.google-apps.folder', size: null },
      ],
      'SINGLE_POST',
    );
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.files.length, 1);
      assert.equal(result.files[0]?.index, 1);
    }
  });

  it('mengurutkan CAROUSEL secara numerik dan menolak nomor melompat atau file asing', () => {
    const ok = filterAndValidateDriveFiles(
      [
        { id: '2', name: 'slide-2.jpg', mimeType: 'image/jpeg', size: 1000 },
        { id: '1', name: 'slide-1.jpg', mimeType: 'image/jpeg', size: 1000 },
        { id: '3', name: 'slide-3.jpg', mimeType: 'image/jpeg', size: 1000 },
      ],
      'CAROUSEL',
    );
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.deepEqual(
        ok.files.map((f) => f.index),
        [1, 2, 3],
      );
    }

    const gap = filterAndValidateDriveFiles(
      [
        { id: '1', name: 'slide-1.jpg', mimeType: 'image/jpeg', size: 1000 },
        { id: '3', name: 'slide-3.jpg', mimeType: 'image/jpeg', size: 1000 },
      ],
      'CAROUSEL',
    );
    assert.equal(gap.ok, false);

    const badName = filterAndValidateDriveFiles(
      [
        { id: '1', name: 'slide-1.jpg', mimeType: 'image/jpeg', size: 1000 },
        { id: '2', name: 'cover.jpg', mimeType: 'image/jpeg', size: 1000 },
      ],
      'CAROUSEL',
    );
    assert.equal(badName.ok, false);
  });

  it('menolak jumlah slide tidak sesuai FORMAT', () => {
    const singleWithTwo = filterAndValidateDriveFiles(
      [
        { id: '1', name: 'slide-1.jpg', mimeType: 'image/jpeg', size: 1000 },
        { id: '2', name: 'slide-2.jpg', mimeType: 'image/jpeg', size: 1000 },
      ],
      'SINGLE_POST',
    );
    assert.equal(singleWithTwo.ok, false);

    const carouselWithOne = filterAndValidateDriveFiles(
      [{ id: '1', name: 'slide-1.jpg', mimeType: 'image/jpeg', size: 1000 }],
      'CAROUSEL',
    );
    assert.equal(carouselWithOne.ok, false);
  });
});

describe('validateCaption & validateDownloadedAssets', () => {
  it('memvalidasi panjang caption 1..2200 karakter', () => {
    assert.equal(validateCaption('').ok, false);
    assert.equal(validateCaption('   ').ok, false);
    assert.equal(validateCaption('Halo CLDZ!').ok, true);
    assert.equal(validateCaption('a'.repeat(2200)).ok, true);
    assert.equal(validateCaption('a'.repeat(2201)).ok, false);
  });

  it('menerima JPEG 4:5 valid dan menolak rasio salah / lebar < 320 / format PNG', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'cldz-validator-'));
    try {
      const validJpg = path.join(tmpDir, 'slide-1.jpg');
      await sharp({
        create: { width: 400, height: 500, channels: 3, background: { r: 20, g: 30, b: 40 } },
      })
        .jpeg()
        .toFile(validJpg);
      const validSize = (await stat(validJpg)).size;

      const okRes = await validateDownloadedAssets(
        [{ index: 1, name: 'slide-1.jpg', filePath: validJpg, sizeBytes: validSize }],
        'SINGLE_POST',
        'Caption valid',
      );
      assert.equal(okRes.ok, true);

      const wrongRatioJpg = path.join(tmpDir, 'wrong-ratio.jpg');
      await sharp({
        create: { width: 400, height: 400, channels: 3, background: { r: 20, g: 30, b: 40 } },
      })
        .jpeg()
        .toFile(wrongRatioJpg);

      const ratioFail = await validateDownloadedAssets(
        [{ index: 1, name: 'slide-1.jpg', filePath: wrongRatioJpg, sizeBytes: 1000 }],
        'SINGLE_POST',
        'Caption valid',
      );
      assert.equal(ratioFail.ok, false);

      const tooSmallJpg = path.join(tmpDir, 'small.jpg');
      await sharp({
        create: { width: 200, height: 250, channels: 3, background: { r: 20, g: 30, b: 40 } },
      })
        .jpeg()
        .toFile(tooSmallJpg);

      const smallFail = await validateDownloadedAssets(
        [{ index: 1, name: 'slide-1.jpg', filePath: tooSmallJpg, sizeBytes: 1000 }],
        'SINGLE_POST',
        'Caption valid',
      );
      assert.equal(smallFail.ok, false);

      const fakePng = path.join(tmpDir, 'fake.jpg');
      await sharp({
        create: { width: 400, height: 500, channels: 3, background: { r: 20, g: 30, b: 40 } },
      })
        .png()
        .toFile(fakePng);

      const pngFail = await validateDownloadedAssets(
        [{ index: 1, name: 'slide-1.jpg', filePath: fakePng, sizeBytes: 1000 }],
        'SINGLE_POST',
        'Caption valid',
      );
      assert.equal(pngFail.ok, false);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('isPathInsideDir & cleanupOrphanMedia', () => {
  it('mencegah path traversal keluar mediaTempDir', () => {
    assert.equal(isPathInsideDir('/tmp/media/job-1/slide-1.jpg', '/tmp/media'), true);
    assert.equal(isPathInsideDir('/tmp/media-other/file.jpg', '/tmp/media'), false);
    assert.equal(isPathInsideDir('/etc/passwd', '/tmp/media'), false);
  });

  it('menghapus file orphan tetapi mempertahankan file milik job UNCERTAIN', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'cldz-cleanup-'));
    try {
      const uncertainDir = path.join(tmpDir, 'job-1');
      const orphanDir = path.join(tmpDir, 'job-2');
      await mkdir(uncertainDir, { recursive: true });
      await mkdir(orphanDir, { recursive: true });

      const keepFile = path.join(uncertainDir, 'slide-1.jpg');
      const removeFile = path.join(orphanDir, 'slide-1.jpg');
      await writeFile(keepFile, 'keep');
      await writeFile(removeFile, 'remove');

      const mockPool = {
        async query(sql: string) {
          if (sql.includes('SELECT m.file_path')) {
            return { rows: [{ file_path: keepFile }] };
          }
          return { rows: [], rowCount: 1 };
        },
      } as unknown as pg.Pool;

      const res = await cleanupOrphanMedia(mockPool, tmpDir);
      assert.equal(res.protectedFiles, 1);
      assert.equal(res.removedFiles, 1);

      await stat(keepFile);
      await assert.rejects(() => stat(removeFile));
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
