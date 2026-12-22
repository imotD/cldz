import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import type { DriveClient } from '../google/drive.js';
import {
  filterAndValidateDriveFiles,
  type DownloadedSlide,
} from './validator.js';

export interface DownloadResult {
  ok: true;
  targetDir: string;
  slides: DownloadedSlide[];
  totalBytes: number;
}

export interface DownloadFailure {
  ok: false;
  errors: string[];
}

export async function downloadContentSlides(options: {
  driveClient: Pick<DriveClient, 'listFilesInFolder' | 'downloadFile'>;
  driveFolderId: string;
  format: string;
  mediaTempDir: string;
  subdir: string;
  maxBytes: number;
}): Promise<DownloadResult | DownloadFailure> {
  const listed = await options.driveClient.listFilesInFolder(options.driveFolderId);
  const validated = filterAndValidateDriveFiles(listed, options.format);
  if (!validated.ok) {
    return { ok: false, errors: validated.errors };
  }

  const totalDeclared = validated.files.reduce(
    (acc, item) => acc + (item.entry.size ?? 0),
    0,
  );
  if (totalDeclared > options.maxBytes) {
    return {
      ok: false,
      errors: [
        `Total ukuran file (${totalDeclared} byte) melebihi batas MEDIA_MAX_BYTES (${options.maxBytes} byte).`,
      ],
    };
  }

  const targetDir = path.resolve(options.mediaTempDir, options.subdir);
  await rm(targetDir, { recursive: true, force: true });
  await mkdir(targetDir, { recursive: true });

  const slides: DownloadedSlide[] = [];
  let totalBytes = 0;

  try {
    for (const item of validated.files) {
      const remainingBytes = options.maxBytes - totalBytes;
      if (remainingBytes <= 0) {
        throw new Error(`Total unduhan melebihi batas MEDIA_MAX_BYTES (${options.maxBytes} byte).`);
      }

      const safeFileName = `slide-${item.index}.jpg`;
      const destPath = path.join(targetDir, safeFileName);
      const bytesWritten = await options.driveClient.downloadFile(item.entry.id, destPath, {
        maxBytes: remainingBytes,
      });

      totalBytes += bytesWritten;
      slides.push({
        index: item.index,
        name: safeFileName,
        filePath: destPath,
        sizeBytes: bytesWritten,
      });
    }

    return {
      ok: true,
      targetDir,
      slides,
      totalBytes,
    };
  } catch (err) {
    await rm(targetDir, { recursive: true, force: true });
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      errors: [`Gagal mengunduh aset dari Google Drive: ${message}`],
    };
  }
}
