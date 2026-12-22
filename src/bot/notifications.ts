import { InlineKeyboard, type Bot } from 'grammy';
import { formatTelegramWib } from '../google/format.js';
import type { ContentRow } from '../google/sheets.js';
import { logger } from '../logger.js';
import type { JobRow } from '../queue/jobs.js';
import type { RecoveryNotifier } from '../queue/recovery.js';
import type { WorkerNotifier } from '../queue/worker.js';

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function buildCallbackData(action: string, contentId: string): string {
  const data = `${action}:${contentId}`;
  if (Buffer.byteLength(data, 'utf8') > 64) {
    throw new Error(`callback_data melebihi batas 64 byte Telegram: "${data}"`);
  }
  return data;
}

export function buildScheduleExampleWib(baseDate: Date = new Date()): string {
  const next = new Date(baseDate.getTime() + 60 * 60 * 1000);
  // YYYY-MM-DD HH:mm WIB -> YYYY-MM-DD HH:mm
  return formatTelegramWib(next).replace(' WIB', '');
}

export async function notifyAdmins(
  bot: Pick<Bot, 'api'>,
  allowedTelegramIds: ReadonlySet<number>,
  text: string,
  extra?: Parameters<Bot['api']['sendMessage']>[2],
): Promise<void> {
  for (const userId of allowedTelegramIds) {
    try {
      await bot.api.sendMessage(userId, text, {
        parse_mode: 'HTML',
        ...extra,
      });
    } catch (err) {
      logger.error('Gagal mengirim notifikasi Telegram ke admin', {
        userId,
        err,
      });
    }
  }
}

export function createOperationalNotifier(
  bot: Pick<Bot, 'api'>,
  allowedTelegramIds: ReadonlySet<number>,
): WorkerNotifier & RecoveryNotifier {
  return {
    async onPublished({ content, postId, publishedAtIso, dryRun }) {
      const badge = dryRun ? '<b>[DRY RUN]</b> ' : '';
      const labelTime = formatTelegramWib(publishedAtIso);
      const text = [
        `${badge}✅ <b>Publikasi Berhasil</b>`,
        `ID: <code>${escapeHtml(content.CONTENT_ID)}</code>`,
        `Judul: ${escapeHtml(content.TITLE || '-')}`,
        `Post ID: <code>${escapeHtml(postId)}</code>`,
        `Waktu: ${escapeHtml(labelTime)}`,
      ].join('\n');
      await notifyAdmins(bot, allowedTelegramIds, text);
    },

    async onFailed({ content, errorMessage, isValidationFailure }) {
      const heading = isValidationFailure
        ? '⚠️ <b>Validasi Aset Gagal</b>'
        : '❌ <b>Publikasi Gagal</b>';
      const text = [
        heading,
        `ID: <code>${escapeHtml(content.CONTENT_ID)}</code>`,
        `Judul: ${escapeHtml(content.TITLE || '-')}`,
        `Alasan: ${escapeHtml(errorMessage)}`,
      ].join('\n');
      const keyboard = new InlineKeyboard().text(
        '🔁 Retry',
        buildCallbackData('rt_ask', content.CONTENT_ID),
      );
      await notifyAdmins(bot, allowedTelegramIds, text, { reply_markup: keyboard });
    },

    async onCancelled({ contentId, reason }) {
      const text = [
        'ℹ️ <b>Job Dibatalkan</b>',
        `ID: <code>${escapeHtml(contentId)}</code>`,
        `Alasan: ${escapeHtml(reason)}`,
      ].join('\n');
      await notifyAdmins(bot, allowedTelegramIds, text);
    },

    async onMissedJob(job: JobRow) {
      const text = [
        '⏰ <b>Jadwal Publikasi Terlewat</b>',
        `ID: <code>${escapeHtml(job.content_id)}</code>`,
        `Jadwal semula: ${escapeHtml(formatTelegramWib(new Date(job.run_at)))}`,
        'Pilih tindakan:',
      ].join('\n');
      const keyboard = new InlineKeyboard()
        .text('▶️ Sekarang', buildCallbackData('ms_now', job.content_id))
        .text('🗓 Jadwal Baru', buildCallbackData('ms_new', job.content_id));
      await notifyAdmins(bot, allowedTelegramIds, text, { reply_markup: keyboard });
    },

    async onRecoveryFailed({ contentId, reason }) {
      const text = [
        '⚠️ <b>Pemulihan Startup: Konten FAILED</b>',
        `ID: <code>${escapeHtml(contentId)}</code>`,
        `Alasan: ${escapeHtml(reason)}`,
      ].join('\n');
      const keyboard = new InlineKeyboard().text(
        '🔁 Retry',
        buildCallbackData('rt_ask', contentId),
      );
      await notifyAdmins(bot, allowedTelegramIds, text, { reply_markup: keyboard });
    },

    async onUncertainJob({ job, containerId }) {
      const text = [
        '🚨 <b>Status Publikasi UNCERTAIN (Perlu Verifikasi)</b>',
        `ID: <code>${escapeHtml(job.content_id)}</code>`,
        `Container ID: <code>${escapeHtml(containerId ?? '-')}</code>`,
        'Bot TIDAK akan mengulang media_publish secara otomatis. Mohon cek akun Instagram.',
      ].join('\n');
      await notifyAdmins(bot, allowedTelegramIds, text);
    },

    async onPublishingNeedsCheck({ contentId, containerId }) {
      const text = [
        '🚨 <b>Ditemukan Konten PUBLISHING Saat Rebuild</b>',
        `ID: <code>${escapeHtml(contentId)}</code>`,
        `Container ID: <code>${escapeHtml(containerId)}</code>`,
        'Mohon verifikasi status publikasi di Instagram sebelum melakukan tindakan.',
      ].join('\n');
      await notifyAdmins(bot, allowedTelegramIds, text);
    },
  };
}

export function formatContentSummaryLine(content: ContentRow): string {
  const status = content.STATUS.trim() || '-';
  const title = content.TITLE.trim() || '(Tanpa judul)';
  const scheduled = content.SCHEDULED_AT.trim()
    ? ` • ${formatTelegramWib(content.SCHEDULED_AT)}`
    : '';
  return `• <code>${escapeHtml(content.CONTENT_ID)}</code> — ${escapeHtml(title)} [${escapeHtml(status)}]${escapeHtml(scheduled)}`;
}
