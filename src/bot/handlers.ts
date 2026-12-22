import { rm } from 'node:fs/promises';
import { InlineKeyboard, InputFile, type Bot, type Context } from 'grammy';
import type pg from 'pg';
import type { AppConfig } from '../config.js';
import type { DriveClient } from '../google/drive.js';
import { formatSheetWib, formatTelegramWib } from '../google/format.js';
import type { ContentRow, SheetsClient } from '../google/sheets.js';
import { logger } from '../logger.js';
import { downloadContentSlides } from '../media/downloader.js';
import { validateCaption } from '../media/validator.js';
import {
  rescheduleMissedContent,
  scheduleOriginalContent,
  scheduleRetryContent,
  type WorkflowDeps,
} from '../queue/jobs.js';
import {
  getWibDateString,
  parseDateOnlyInput,
  parseScheduleInputWib,
} from '../queue/schedule.js';
import { clearChatState, getChatState, setChatState } from './chat-state.js';
import {
  buildCallbackData,
  buildScheduleExampleWib,
  escapeHtml,
  formatContentSummaryLine,
} from './notifications.js';

export interface BotHandlerDeps {
  pool: pg.Pool;
  sheets: Pick<
    SheetsClient,
    | 'listContents'
    | 'getContentById'
    | 'updateContent'
    | 'listScheduleHistory'
    | 'appendScheduleHistory'
    | 'updateScheduleStatus'
  >;
  drive: Pick<DriveClient, 'listFilesInFolder' | 'downloadFile' | 'moveFolder'>;
  config: Pick<
    AppConfig,
    'driveApprovedFolderId' | 'mediaTempDir' | 'mediaMaxBytes' | 'dryRun'
  >;
  triggerWorkerDrain?: () => Promise<void>;
  now?: () => Date;
}

export interface ParsedCallback {
  action:
    | 'pv'
    | 'ed'
    | 'ap'
    | 'sc'
    | 'rt_ask'
    | 'rt_ok'
    | 'rt_now'
    | 'rt_new'
    | 'ms_now'
    | 'ms_new';
  contentId: string;
}

const VALID_ACTIONS = new Set<ParsedCallback['action']>([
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
]);

export function parseCallbackData(raw: string): ParsedCallback | null {
  const sepIndex = raw.indexOf(':');
  if (sepIndex <= 0 || sepIndex === raw.length - 1) {
    return null;
  }
  const action = raw.slice(0, sepIndex) as ParsedCallback['action'];
  const contentId = raw.slice(sepIndex + 1).trim();
  if (!VALID_ACTIONS.has(action) || !contentId) {
    return null;
  }
  return { action, contentId };
}

function buildActionKeyboardForContent(content: ContentRow): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  const status = content.STATUS.trim().toUpperCase();
  const id = content.CONTENT_ID;

  if (status === 'DRAFT') {
    keyboard
      .text('✏️ Edit Caption', buildCallbackData('ed', id))
      .text('✅ Setujui', buildCallbackData('ap', id));
  } else if (status === 'APPROVED' && !content.SCHEDULED_AT.trim()) {
    keyboard.text('🗓 Jadwalkan', buildCallbackData('sc', id));
  } else if (status === 'FAILED') {
    keyboard.text('🔁 Retry', buildCallbackData('rt_ask', id));
  }
  return keyboard;
}

function buildSchedulePrompt(
  label: string,
  contentId: string,
  now: Date,
): string {
  const example = buildScheduleExampleWib(now);
  return [
    `🗓 <b>${escapeHtml(label)}</b>`,
    `ID: <code>${escapeHtml(contentId)}</code>`,
    'Kirim waktu jadwal dalam format <code>YYYY-MM-DD HH:mm</code> WIB.',
    `Contoh (ketuk untuk salin): <code>${escapeHtml(example)}</code>`,
  ].join('\n');
}

export function registerBotHandlers(bot: Bot, deps: BotHandlerDeps): void {
  const getNow = deps.now ?? (() => new Date());
  const workflowDeps: WorkflowDeps = {
    pool: deps.pool,
    sheets: deps.sheets,
    drive: deps.drive,
    driveApprovedFolderId: deps.config.driveApprovedFolderId,
  };

  async function safeAnswer(ctx: Context, text?: string): Promise<void> {
    try {
      await ctx.answerCallbackQuery(text ? { text } : undefined);
    } catch {
      // Abaikan jika callback query sudah kedaluwarsa
    }
  }

  // /draft — daftar seluruh konten DRAFT
  bot.command('draft', async (ctx) => {
    const contents = await deps.sheets.listContents();
    const drafts = contents.filter((row) => row.STATUS.trim().toUpperCase() === 'DRAFT');

    if (drafts.length === 0) {
      await ctx.reply('Tidak ada konten berstatus DRAFT saat ini.');
      return;
    }

    const keyboard = new InlineKeyboard();
    const lines: string[] = [`📋 <b>Daftar DRAFT (${drafts.length})</b>`];
    for (const draft of drafts) {
      lines.push(formatContentSummaryLine(draft));
      keyboard
        .text(
          `👁 ${draft.CONTENT_ID} — ${(draft.TITLE || 'Preview').slice(0, 24)}`,
          buildCallbackData('pv', draft.CONTENT_ID),
        )
        .row();
    }

    await ctx.reply(lines.join('\n'), {
      parse_mode: 'HTML',
      reply_markup: keyboard,
    });
  });

  // /tanggal <YYYY-MM-DD> — cari berdasarkan CREATED_AT tanggal WIB
  bot.command('tanggal', async (ctx) => {
    const rawArg = (ctx.match ?? '').toString().trim();
    const parsedDate = parseDateOnlyInput(rawArg);
    if (!parsedDate.ok) {
      await ctx.reply(
        `❌ ${parsedDate.error}\nGunakan: <code>/tanggal 2026-12-22</code>`,
        { parse_mode: 'HTML' },
      );
      return;
    }

    const contents = await deps.sheets.listContents();
    const matched = contents.filter(
      (row) => getWibDateString(row.CREATED_AT) === parsedDate.value,
    );

    if (matched.length === 0) {
      await ctx.reply(
        `Tidak ada konten dengan tanggal pembuatan WIB <code>${escapeHtml(parsedDate.value)}</code>.`,
        { parse_mode: 'HTML' },
      );
      return;
    }

    const keyboard = new InlineKeyboard();
    const lines: string[] = [
      `📅 <b>Konten Tanggal ${escapeHtml(parsedDate.value)} WIB (${matched.length})</b>`,
    ];

    for (const item of matched) {
      lines.push(formatContentSummaryLine(item));
      const status = item.STATUS.trim().toUpperCase();
      if (status === 'DRAFT') {
        keyboard
          .text(`👁 Preview ${item.CONTENT_ID}`, buildCallbackData('pv', item.CONTENT_ID))
          .row();
      } else if (status === 'APPROVED' && !item.SCHEDULED_AT.trim()) {
        keyboard
          .text(`🗓 Jadwalkan ${item.CONTENT_ID}`, buildCallbackData('sc', item.CONTENT_ID))
          .row();
      } else if (status === 'FAILED') {
        keyboard
          .text(`🔁 Retry ${item.CONTENT_ID}`, buildCallbackData('rt_ask', item.CONTENT_ID))
          .row();
      }
    }

    await ctx.reply(lines.join('\n'), {
      parse_mode: 'HTML',
      reply_markup: keyboard.inline_keyboard.length > 0 ? keyboard : undefined,
    });
  });

  // Callback query handler
  bot.on('callback_query:data', async (ctx) => {
    const userId = ctx.from.id;
    const parsed = parseCallbackData(ctx.callbackQuery.data);
    if (!parsed) {
      await safeAnswer(ctx, 'Aksi tidak dikenali.');
      return;
    }

    const { action, contentId } = parsed;

    try {
      if (action === 'pv') {
        await safeAnswer(ctx, 'Memuat pratinjau...');
        const content = await deps.sheets.getContentById(contentId);
        if (!content) {
          await ctx.reply(`❌ Konten <code>${escapeHtml(contentId)}</code> tidak ditemukan.`, {
            parse_mode: 'HTML',
          });
          return;
        }

        const previewSubdir = `preview-${contentId}-${Date.now()}`;
        const downloadResult = await downloadContentSlides({
          driveClient: deps.drive,
          driveFolderId: content.DRIVE_FOLDER_ID,
          format: content.FORMAT,
          mediaTempDir: deps.config.mediaTempDir,
          subdir: previewSubdir,
          maxBytes: deps.config.mediaMaxBytes,
        });

        try {
          if (!downloadResult.ok) {
            await ctx.reply(
              `⚠️ Gagal memuat gambar pratinjau <code>${escapeHtml(contentId)}</code>:\n${escapeHtml(downloadResult.errors.join('\n'))}`,
              { parse_mode: 'HTML' },
            );
            return;
          }

          if (downloadResult.slides.length === 1) {
            await ctx.replyWithPhoto(new InputFile(downloadResult.slides[0]!.filePath));
          } else {
            await ctx.replyWithMediaGroup(
              downloadResult.slides.map((slide) => ({
                type: 'photo' as const,
                media: new InputFile(slide.filePath),
              })),
            );
          }

          const detailLines = [
            `👁 <b>Pratinjau ${escapeHtml(content.CONTENT_ID)}</b>`,
            `Judul: ${escapeHtml(content.TITLE || '-')}`,
            `Format: ${escapeHtml(content.FORMAT)} (${downloadResult.slides.length} slide)`,
            `Status: ${escapeHtml(content.STATUS)}`,
            '',
            '<b>Caption:</b>',
            escapeHtml(content.CAPTION || '(kosong)'),
          ];
          const keyboard = buildActionKeyboardForContent(content);
          await ctx.reply(detailLines.join('\n'), {
            parse_mode: 'HTML',
            reply_markup: keyboard.inline_keyboard.length > 0 ? keyboard : undefined,
          });
        } finally {
          if (downloadResult.ok) {
            await rm(downloadResult.targetDir, { recursive: true, force: true });
          }
        }
        return;
      }

      if (action === 'ed') {
        const content = await deps.sheets.getContentById(contentId);
        if (!content || content.STATUS.trim().toUpperCase() !== 'DRAFT') {
          await safeAnswer(ctx, 'Edit caption hanya untuk status DRAFT.');
          return;
        }
        await setChatState(deps.pool, {
          userId,
          action: 'AWAITING_CAPTION',
          contentId,
        });
        await safeAnswer(ctx);
        await ctx.reply(
          [
            `✏️ <b>Ubah Caption</b> — <code>${escapeHtml(contentId)}</code>`,
            'Kirim teks caption baru (1–2200 karakter).',
          ].join('\n'),
          { parse_mode: 'HTML' },
        );
        return;
      }

      if (action === 'ap') {
        const content = await deps.sheets.getContentById(contentId);
        if (!content) {
          await safeAnswer(ctx, 'Konten tidak ditemukan.');
          return;
        }
        if (content.STATUS.trim().toUpperCase() !== 'DRAFT') {
          await safeAnswer(ctx, `Status saat ini bukan DRAFT (${content.STATUS}).`);
          return;
        }

        const approvedAtIso = formatSheetWib(getNow());
        if (content.DRIVE_FOLDER_ID.trim()) {
          await deps.drive.moveFolder(content.DRIVE_FOLDER_ID, deps.config.driveApprovedFolderId);
        }
        await deps.sheets.updateContent(contentId, {
          STATUS: 'APPROVED',
          APPROVED_AT: approvedAtIso,
        });

        await safeAnswer(ctx, 'Konten disetujui!');
        const keyboard = new InlineKeyboard().text(
          '🗓 Jadwalkan',
          buildCallbackData('sc', contentId),
        );
        await ctx.reply(
          [
            `✅ <b>Konten Disetujui</b>`,
            `ID: <code>${escapeHtml(contentId)}</code>`,
            `Judul: ${escapeHtml(content.TITLE || '-')}`,
            `Disetujui pada: ${escapeHtml(formatTelegramWib(approvedAtIso))}`,
            'Klik tombol di bawah untuk menjadwalkan publikasi:',
          ].join('\n'),
          { parse_mode: 'HTML', reply_markup: keyboard },
        );
        return;
      }

      if (action === 'sc') {
        const content = await deps.sheets.getContentById(contentId);
        if (!content || content.STATUS.trim().toUpperCase() !== 'APPROVED') {
          await safeAnswer(ctx, 'Konten harus berstatus APPROVED.');
          return;
        }
        await setChatState(deps.pool, {
          userId,
          action: 'AWAITING_SCHEDULE_ORIGINAL',
          contentId,
        });
        await safeAnswer(ctx);
        await ctx.reply(buildSchedulePrompt('Jadwalkan Konten', contentId, getNow()), {
          parse_mode: 'HTML',
        });
        return;
      }

      if (action === 'rt_ask') {
        const content = await deps.sheets.getContentById(contentId);
        if (!content) {
          await safeAnswer(ctx, 'Konten tidak ditemukan.');
          return;
        }
        if (content.STATUS.trim().toUpperCase() !== 'FAILED') {
          await safeAnswer(ctx, `Status bukan FAILED (${content.STATUS}).`);
          return;
        }
        await safeAnswer(ctx);
        const keyboard = new InlineKeyboard().text(
          '✅ Penyebab Sudah Ditangani',
          buildCallbackData('rt_ok', contentId),
        );
        await ctx.reply(
          [
            `🔁 <b>Konfirmasi Retry</b> — <code>${escapeHtml(contentId)}</code>`,
            `Error terakhir:\n<code>${escapeHtml(content.LAST_ERROR || '-')}</code>`,
            'Pastikan penyebab kegagalan sudah diperbaiki sebelum melanjutkan.',
          ].join('\n'),
          { parse_mode: 'HTML', reply_markup: keyboard },
        );
        return;
      }

      if (action === 'rt_ok') {
        const content = await deps.sheets.getContentById(contentId);
        if (!content || content.STATUS.trim().toUpperCase() !== 'FAILED') {
          await safeAnswer(ctx, 'Status bukan FAILED.');
          return;
        }
        await safeAnswer(ctx);
        const keyboard = new InlineKeyboard()
          .text('▶️ Sekarang', buildCallbackData('rt_now', contentId))
          .text('🗓 Jadwal Baru', buildCallbackData('rt_new', contentId));
        await ctx.reply(
          `Pilih waktu eksekusi Retry untuk <code>${escapeHtml(contentId)}</code>:`,
          { parse_mode: 'HTML', reply_markup: keyboard },
        );
        return;
      }

      if (action === 'rt_now') {
        const now = getNow();
        const result = await scheduleRetryContent(workflowDeps, contentId, now, now);
        await safeAnswer(ctx, 'Retry dimasukkan ke antrean!');
        await ctx.reply(
          [
            `🔁 <b>Retry Dijadwalkan (Sekarang)</b>`,
            `ID: <code>${escapeHtml(contentId)}</code>`,
            `Retry ke-${result.retryCount}`,
            `Jadwal: ${escapeHtml(formatTelegramWib(result.scheduledAtIso))}`,
            'Job dimasukkan ke ujung antrean dan diproses serial.',
          ].join('\n'),
          { parse_mode: 'HTML' },
        );
        if (deps.triggerWorkerDrain) {
          void deps.triggerWorkerDrain();
        }
        return;
      }

      if (action === 'rt_new') {
        const content = await deps.sheets.getContentById(contentId);
        if (!content || content.STATUS.trim().toUpperCase() !== 'FAILED') {
          await safeAnswer(ctx, 'Status bukan FAILED.');
          return;
        }
        await setChatState(deps.pool, {
          userId,
          action: 'AWAITING_SCHEDULE_RETRY',
          contentId,
        });
        await safeAnswer(ctx);
        await ctx.reply(buildSchedulePrompt('Jadwal Baru (Retry)', contentId, getNow()), {
          parse_mode: 'HTML',
        });
        return;
      }

      if (action === 'ms_now') {
        const now = getNow();
        const result = await rescheduleMissedContent(workflowDeps, contentId, now, now);
        await safeAnswer(ctx, 'Jadwal ulang dimasukkan ke antrean!');
        await ctx.reply(
          [
            `▶️ <b>Jadwal Terlewat Diproses Sekarang</b>`,
            `ID: <code>${escapeHtml(contentId)}</code>`,
            `Jadwal baru: ${escapeHtml(formatTelegramWib(result.scheduledAtIso))}`,
            'RETRY_COUNT tidak bertambah.',
          ].join('\n'),
          { parse_mode: 'HTML' },
        );
        if (deps.triggerWorkerDrain) {
          void deps.triggerWorkerDrain();
        }
        return;
      }

      if (action === 'ms_new') {
        const content = await deps.sheets.getContentById(contentId);
        if (!content || content.STATUS.trim().toUpperCase() !== 'APPROVED') {
          await safeAnswer(ctx, 'Konten harus berstatus APPROVED.');
          return;
        }
        await setChatState(deps.pool, {
          userId,
          action: 'AWAITING_SCHEDULE_RESCHEDULE',
          contentId,
        });
        await safeAnswer(ctx);
        await ctx.reply(buildSchedulePrompt('Jadwal Baru (Terlewat)', contentId, getNow()), {
          parse_mode: 'HTML',
        });
      }
    } catch (err) {
      logger.error('Kesalahan saat memproses callback Telegram', {
        action,
        contentId,
        err,
      });
      await safeAnswer(ctx, 'Terjadi kesalahan operasional.');
      await ctx.reply(
        `❌ Gagal memproses aksi <code>${escapeHtml(action)}</code> untuk <code>${escapeHtml(contentId)}</code>:\n${escapeHtml(err instanceof Error ? err.message : String(err))}`,
        { parse_mode: 'HTML' },
      );
    }
  });

  // Handler chat_state untuk input teks pengguna
  bot.on('message:text', async (ctx) => {
    const userId = ctx.from.id;
    const text = ctx.message.text;
    const state = await getChatState(deps.pool, userId);
    if (!state) {
      return;
    }

    try {
      if (state.action === 'AWAITING_CAPTION') {
        const check = validateCaption(text);
        if (!check.ok) {
          await ctx.reply(
            `⚠️ ${escapeHtml(check.errors.join(' '))}\nKirim ulang teks caption baru:`,
            { parse_mode: 'HTML' },
          );
          return;
        }

        const content = await deps.sheets.getContentById(state.content_id);
        if (!content || content.STATUS.trim().toUpperCase() !== 'DRAFT') {
          await clearChatState(deps.pool, userId);
          await ctx.reply(
            `❌ Konten <code>${escapeHtml(state.content_id)}</code> tidak lagi berstatus DRAFT. Perubahan caption dibatalkan.`,
            { parse_mode: 'HTML' },
          );
          return;
        }

        await deps.sheets.updateContent(state.content_id, { CAPTION: text });
        await clearChatState(deps.pool, userId);

        const keyboard = new InlineKeyboard()
          .text('👁 Preview', buildCallbackData('pv', state.content_id))
          .text('✅ Setujui', buildCallbackData('ap', state.content_id));
        await ctx.reply(
          `✅ Caption untuk <code>${escapeHtml(state.content_id)}</code> berhasil diperbarui (${text.length} karakter).`,
          { parse_mode: 'HTML', reply_markup: keyboard },
        );
        return;
      }

      // Validasi input jadwal WIB (jika tidak valid, chat_state dipertahankan)
      const now = getNow();
      const parsed = parseScheduleInputWib(text, now);
      if (!parsed.ok) {
        const example = buildScheduleExampleWib(now);
        await ctx.reply(
          [
            `⚠️ ${escapeHtml(parsed.error)}`,
            `Kirim ulang dalam format <code>YYYY-MM-DD HH:mm</code> WIB.`,
            `Contoh: <code>${escapeHtml(example)}</code>`,
          ].join('\n'),
          { parse_mode: 'HTML' },
        );
        return;
      }

      if (state.action === 'AWAITING_SCHEDULE_ORIGINAL') {
        const result = await scheduleOriginalContent(
          workflowDeps,
          state.content_id,
          parsed.date,
          now,
        );
        await clearChatState(deps.pool, userId);
        await ctx.reply(
          [
            `🗓 <b>Jadwal Disimpan</b>`,
            `ID: <code>${escapeHtml(state.content_id)}</code>`,
            `Waktu: ${escapeHtml(formatTelegramWib(result.scheduledAtIso))}`,
            `Schedule ID: <code>${escapeHtml(result.scheduleId)}</code>`,
          ].join('\n'),
          { parse_mode: 'HTML' },
        );
        return;
      }

      if (state.action === 'AWAITING_SCHEDULE_RETRY') {
        const result = await scheduleRetryContent(
          workflowDeps,
          state.content_id,
          parsed.date,
          now,
        );
        await clearChatState(deps.pool, userId);
        await ctx.reply(
          [
            `🔁 <b>Jadwal Retry Disimpan</b>`,
            `ID: <code>${escapeHtml(state.content_id)}</code>`,
            `Retry ke-${result.retryCount}`,
            `Waktu: ${escapeHtml(formatTelegramWib(result.scheduledAtIso))}`,
            `Schedule ID: <code>${escapeHtml(result.scheduleId)}</code>`,
          ].join('\n'),
          { parse_mode: 'HTML' },
        );
        return;
      }

      if (state.action === 'AWAITING_SCHEDULE_RESCHEDULE') {
        const result = await rescheduleMissedContent(
          workflowDeps,
          state.content_id,
          parsed.date,
          now,
        );
        await clearChatState(deps.pool, userId);
        await ctx.reply(
          [
            `🗓 <b>Jadwal Ulang Disimpan</b>`,
            `ID: <code>${escapeHtml(state.content_id)}</code>`,
            `Waktu: ${escapeHtml(formatTelegramWib(result.scheduledAtIso))}`,
            `Schedule ID: <code>${escapeHtml(result.scheduleId)}</code>`,
            'RETRY_COUNT tidak bertambah.',
          ].join('\n'),
          { parse_mode: 'HTML' },
        );
      }
    } catch (err) {
      logger.error('Kesalahan saat memproses chat_state Telegram', {
        userId,
        action: state.action,
        contentId: state.content_id,
        err,
      });
      await clearChatState(deps.pool, userId);
      await ctx.reply(
        `❌ Gagal memproses input: ${escapeHtml(err instanceof Error ? err.message : String(err))}`,
        { parse_mode: 'HTML' },
      );
    }
  });
}
