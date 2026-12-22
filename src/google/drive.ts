import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { google, type Auth, type drive_v3 } from 'googleapis';

export interface DriveFileEntry {
  id: string;
  name: string;
  mimeType: string;
  size: number | null;
}

const SLIDE_NAME_REGEX = /^slide-(\d+)\.jpg$/i;

export function sortDriveImageFiles(files: readonly DriveFileEntry[]): DriveFileEntry[] {
  return [...files].sort((a, b) => {
    const matchA = SLIDE_NAME_REGEX.exec(a.name.trim());
    const matchB = SLIDE_NAME_REGEX.exec(b.name.trim());

    if (matchA && matchB) {
      const numA = Number(matchA[1]);
      const numB = Number(matchB[1]);
      if (numA !== numB) {
        return numA - numB;
      }
    } else if (matchA) {
      return -1;
    } else if (matchB) {
      return 1;
    }

    return a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' });
  });
}

export class DriveClient {
  private readonly drive: drive_v3.Drive;

  constructor(options: { auth?: Auth.GoogleAuth; drive?: drive_v3.Drive }) {
    if (options.drive) {
      this.drive = options.drive;
    } else if (options.auth) {
      this.drive = google.drive({ version: 'v3', auth: options.auth });
    } else {
      throw new Error('DriveClient membutuhkan auth atau instance drive');
    }
  }

  async listFilesInFolder(folderId: string): Promise<DriveFileEntry[]> {
    const trimmedFolderId = folderId.trim();
    if (!trimmedFolderId) {
      throw new Error('DRIVE_FOLDER_ID tidak boleh kosong');
    }

    const escapedId = trimmedFolderId.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const files: DriveFileEntry[] = [];
    let pageToken: string | undefined;

    do {
      const response = await this.drive.files.list({
        q: `'${escapedId}' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'`,
        fields: 'nextPageToken, files(id, name, mimeType, size)',
        pageSize: 100,
        pageToken,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      });

      for (const file of response.data.files ?? []) {
        if (!file.id || !file.name) {
          continue;
        }
        const parsedSize = file.size ? Number(file.size) : NaN;
        files.push({
          id: file.id,
          name: file.name,
          mimeType: file.mimeType ?? 'application/octet-stream',
          size: Number.isFinite(parsedSize) ? parsedSize : null,
        });
      }

      pageToken = response.data.nextPageToken ?? undefined;
    } while (pageToken);

    return sortDriveImageFiles(files);
  }

  async downloadFile(
    fileId: string,
    destPath: string,
    options?: { maxBytes?: number },
  ): Promise<number> {
    await mkdir(path.dirname(destPath), { recursive: true });

    const response = await this.drive.files.get(
      { fileId, alt: 'media', supportsAllDrives: true },
      { responseType: 'stream' },
    );

    let bytesWritten = 0;
    const maxBytes = options?.maxBytes;

    const limiter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytesWritten += chunk.length;
        if (maxBytes !== undefined && bytesWritten > maxBytes) {
          callback(new Error(`Ukuran unduhan melebihi batas ${maxBytes} byte`));
          return;
        }
        callback(null, chunk);
      },
    });

    try {
      await pipeline(response.data, limiter, createWriteStream(destPath));
      return bytesWritten;
    } catch (err) {
      await rm(destPath, { force: true });
      throw err;
    }
  }

  async moveFolder(folderId: string, targetParentFolderId: string): Promise<void> {
    const trimmedFolderId = folderId.trim();
    const trimmedTargetId = targetParentFolderId.trim();

    if (!trimmedFolderId || !trimmedTargetId) {
      throw new Error('folderId dan targetParentFolderId wajib diisi');
    }

    const metadata = await this.drive.files.get({
      fileId: trimmedFolderId,
      fields: 'id, parents',
      supportsAllDrives: true,
    });

    const currentParents = metadata.data.parents ?? [];
    if (currentParents.length === 1 && currentParents[0] === trimmedTargetId) {
      return;
    }

    const removeParents = currentParents
      .filter((parentId) => parentId !== trimmedTargetId)
      .join(',');

    await this.drive.files.update({
      fileId: trimmedFolderId,
      addParents: trimmedTargetId,
      removeParents: removeParents || undefined,
      fields: 'id, parents',
      supportsAllDrives: true,
    });
  }
}
