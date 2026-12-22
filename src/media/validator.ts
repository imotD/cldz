import { stat } from 'node:fs/promises';
import sharp from 'sharp';
import type { DriveFileEntry } from '../google/drive.js';

export const SLIDE_FILE_REGEX = /^slide-(\d+)\.jpg$/i;
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB
export const MIN_IMAGE_WIDTH = 320;
export const TARGET_ASPECT_RATIO = 4 / 5; // 0.8
export const MIN_ASPECT_RATIO = TARGET_ASPECT_RATIO * 0.99; // 0.792
export const MAX_ASPECT_RATIO = TARGET_ASPECT_RATIO * 1.01; // 0.808
export const MAX_CAPTION_LENGTH = 2200;

export type ContentFormat = 'SINGLE_POST' | 'CAROUSEL';

export interface DownloadedSlide {
  index: number;
  name: string;
  filePath: string;
  sizeBytes: number;
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

export interface ImageMetadataReader {
  read(filePath: string): Promise<{
    format?: string;
    width?: number;
    height?: number;
  }>;
}

const defaultMetadataReader: ImageMetadataReader = {
  async read(filePath: string) {
    const meta = await sharp(filePath).metadata();
    return {
      format: meta.format,
      width: meta.width,
      height: meta.height,
    };
  },
};

export function validateCaption(caption: string): ValidationResult {
  const errors: string[] = [];
  if (caption.trim().length === 0) {
    errors.push('Caption tidak boleh kosong.');
  } else if (caption.length > MAX_CAPTION_LENGTH) {
    errors.push(`Panjang caption (${caption.length} karakter) melebihi batas maksimal ${MAX_CAPTION_LENGTH} karakter.`);
  }
  return { ok: errors.length === 0, errors };
}

export function filterAndValidateDriveFiles(
  files: readonly DriveFileEntry[],
  formatRaw: string,
): { ok: true; files: Array<{ entry: DriveFileEntry; index: number }> } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const format = formatRaw.trim().toUpperCase();
  if (format !== 'SINGLE_POST' && format !== 'CAROUSEL') {
    errors.push(`FORMAT tidak dikenali: "${formatRaw}". Harus SINGLE_POST atau CAROUSEL.`);
  }

  // Abaikan subfolder & file tersembunyi (diawali titik)
  const visibleFiles = files.filter(
    (file) =>
      file.mimeType !== 'application/vnd.google-apps.folder' && !file.name.trim().startsWith('.'),
  );

  if (visibleFiles.length === 0) {
    errors.push('Tidak ada file gambar di folder Drive konten.');
    return { ok: false, errors };
  }

  const parsed: Array<{ entry: DriveFileEntry; index: number }> = [];
  const invalidNames: string[] = [];

  for (const entry of visibleFiles) {
    const match = SLIDE_FILE_REGEX.exec(entry.name.trim());
    if (!match) {
      invalidNames.push(entry.name);
      continue;
    }
    const index = Number.parseInt(match[1]!, 10);
    parsed.push({ entry, index });
  }

  if (invalidNames.length > 0) {
    errors.push(
      `Terdapat file dengan nama tidak sesuai pola slide-N.jpg: ${invalidNames.join(', ')}.`,
    );
  }

  parsed.sort((a, b) => a.index - b.index);

  if (parsed.length > 0 && invalidNames.length === 0) {
    const seen = new Set<number>();
    for (let i = 0; i < parsed.length; i++) {
      const item = parsed[i]!;
      const expected = i + 1;
      if (seen.has(item.index)) {
        errors.push(`Nomor urut file duplikat: slide-${item.index}.jpg.`);
        break;
      }
      seen.add(item.index);
      if (item.index !== expected) {
        errors.push(
          `Penomoran file harus berurutan mulai dari 1 tanpa lompat (diharapkan slide-${expected}.jpg, ditemukan ${item.entry.name}).`,
        );
        break;
      }
    }
  }

  if (format === 'SINGLE_POST' && parsed.length !== 1) {
    errors.push(`SINGLE_POST wajib memiliki tepat 1 file gambar (ditemukan ${parsed.length}).`);
  } else if (format === 'CAROUSEL' && (parsed.length < 2 || parsed.length > 10)) {
    errors.push(`CAROUSEL wajib memiliki 2 hingga 10 file gambar (ditemukan ${parsed.length}).`);
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, files: parsed };
}

export async function validateDownloadedAssets(
  slides: readonly DownloadedSlide[],
  formatRaw: string,
  caption: string,
  metadataReader: ImageMetadataReader = defaultMetadataReader,
): Promise<ValidationResult> {
  const errors: string[] = [];

  const captionCheck = validateCaption(caption);
  if (!captionCheck.ok) {
    errors.push(...captionCheck.errors);
  }

  const format = formatRaw.trim().toUpperCase();
  if (format === 'SINGLE_POST' && slides.length !== 1) {
    errors.push(`SINGLE_POST wajib memiliki tepat 1 gambar (ditemukan ${slides.length}).`);
  } else if (format === 'CAROUSEL' && (slides.length < 2 || slides.length > 10)) {
    errors.push(`CAROUSEL wajib memiliki 2 hingga 10 gambar (ditemukan ${slides.length}).`);
  } else if (format !== 'SINGLE_POST' && format !== 'CAROUSEL') {
    errors.push(`FORMAT tidak dikenali: "${formatRaw}".`);
  }

  for (const slide of slides) {
    let sizeBytes = slide.sizeBytes;
    try {
      const fileStat = await stat(slide.filePath);
      sizeBytes = fileStat.size;
    } catch {
      errors.push(`File ${slide.name} tidak dapat dibaca di disk.`);
      continue;
    }

    if (sizeBytes <= 0) {
      errors.push(`File ${slide.name} kosong (0 byte).`);
      continue;
    }
    if (sizeBytes > MAX_IMAGE_BYTES) {
      errors.push(
        `Ukuran ${slide.name} (${(sizeBytes / (1024 * 1024)).toFixed(2)} MB) melebihi batas maksimal 8 MB.`,
      );
    }

    let meta: { format?: string; width?: number; height?: number };
    try {
      meta = await metadataReader.read(slide.filePath);
    } catch {
      errors.push(`Metadata gambar ${slide.name} gagal dibaca (bukan JPEG valid).`);
      continue;
    }

    if (meta.format !== 'jpeg') {
      errors.push(`Format gambar ${slide.name} tidak valid ("${meta.format ?? 'unknown'}", wajib jpeg).`);
      continue;
    }

    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    if (width < MIN_IMAGE_WIDTH) {
      errors.push(`Lebar ${slide.name} (${width}px) kurang dari minimal ${MIN_IMAGE_WIDTH}px.`);
    }
    if (height <= 0) {
      errors.push(`Tinggi gambar ${slide.name} tidak valid (${height}px).`);
      continue;
    }

    const ratio = width / height;
    if (ratio < MIN_ASPECT_RATIO || ratio > MAX_ASPECT_RATIO) {
      errors.push(
        `Rasio ${slide.name} (${width}x${height} = ${ratio.toFixed(4)}) di luar batas 4:5 ±1% (${MIN_ASPECT_RATIO.toFixed(3)}–${MAX_ASPECT_RATIO.toFixed(3)}).`,
      );
    }
  }

  return { ok: errors.length === 0, errors };
}
