import { google, type Auth, type sheets_v4 } from 'googleapis';

export const SHEET_TABS = {
  CONTENTS: 'CONTENTS',
  SCHEDULE_HISTORY: 'SCHEDULE_HISTORY',
  PUBLISHING_LOG: 'PUBLISHING_LOG',
} as const;

export const CONTENTS_HEADERS = [
  'CONTENT_ID',
  'TITLE',
  'CONTENT_TYPE',
  'FORMAT',
  'CREATED_AT',
  'DRIVE_FOLDER_ID',
  'CAPTION',
  'STATUS',
  'SCHEDULED_AT',
  'APPROVED_AT',
  'PUBLISHED_AT',
  'INSTAGRAM_POST_ID',
  'RETRY_COUNT',
  'LAST_ERROR',
] as const;

export const SCHEDULE_HISTORY_HEADERS = [
  'SCHEDULE_ID',
  'CONTENT_ID',
  'SCHEDULED_AT',
  'SCHEDULE_TYPE',
  'CREATED_AT',
  'SCHEDULE_STATUS',
] as const;

export const PUBLISHING_LOG_HEADERS = [
  'LOG_ID',
  'CONTENT_ID',
  'SCHEDULE_ID',
  'ATTEMPT_NUMBER',
  'STARTED_AT',
  'FINISHED_AT',
  'RESULT',
  'ERROR_MESSAGE',
  'CONTAINER_ID',
  'INSTAGRAM_POST_ID',
] as const;

export type ContentHeader = (typeof CONTENTS_HEADERS)[number];
export type ScheduleHistoryHeader = (typeof SCHEDULE_HISTORY_HEADERS)[number];
export type PublishingLogHeader = (typeof PUBLISHING_LOG_HEADERS)[number];

export type ContentRow = Record<ContentHeader, string>;
export type ScheduleHistoryRow = Record<ScheduleHistoryHeader, string>;
export type PublishingLogRow = Record<PublishingLogHeader, string>;

export type PublishingLogResultPatch = Partial<
  Pick<
    PublishingLogRow,
    'FINISHED_AT' | 'RESULT' | 'ERROR_MESSAGE' | 'CONTAINER_ID' | 'INSTAGRAM_POST_ID'
  >
>;

export function columnIndexToA1(index: number): string {
  if (!Number.isInteger(index) || index < 0) {
    throw new Error(`Indeks kolom tidak valid: ${index}`);
  }
  let n = index;
  let result = '';
  do {
    result = String.fromCharCode(65 + (n % 26)) + result;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return result;
}

export function buildHeaderIndexMap(headerRow: readonly string[]): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < headerRow.length; i++) {
    const name = (headerRow[i] ?? '').trim();
    if (!name) {
      continue;
    }
    if (map.has(name)) {
      throw new Error(`Header duplikat ditemukan di baris 1: "${name}"`);
    }
    map.set(name, i);
  }
  return map;
}

export function assertRequiredHeaders(
  headerMap: Map<string, number>,
  requiredHeaders: readonly string[],
  tabName: string,
): void {
  const missing = requiredHeaders.filter((header) => !headerMap.has(header));
  if (missing.length > 0) {
    throw new Error(`Header wajib tidak ditemukan di tab ${tabName}: ${missing.join(', ')}`);
  }
}

export function mapRowToObject<K extends string>(
  row: readonly string[],
  headerMap: Map<string, number>,
  headers: readonly K[],
): Record<K, string> {
  const result = {} as Record<K, string>;
  for (const header of headers) {
    const colIndex = headerMap.get(header);
    result[header] = colIndex === undefined ? '' : (row[colIndex] ?? '');
  }
  return result;
}

export function findRowIndexById(
  dataRows: readonly (readonly string[])[],
  headerMap: Map<string, number>,
  idHeader: string,
  targetId: string,
): number {
  const colIndex = headerMap.get(idHeader);
  if (colIndex === undefined) {
    throw new Error(`Header ID "${idHeader}" tidak ditemukan`);
  }
  const normalizedTarget = targetId.trim();
  for (let i = 0; i < dataRows.length; i++) {
    const value = (dataRows[i]?.[colIndex] ?? '').trim();
    if (value === normalizedTarget) {
      return i;
    }
  }
  return -1;
}

export function objectToRowValues<K extends string>(
  headerRow: readonly string[],
  record: Partial<Record<K, string>>,
): string[] {
  return headerRow.map((header) => {
    const name = header.trim() as K;
    return record[name] ?? '';
  });
}

export class SheetsClient {
  private readonly sheets: sheets_v4.Sheets;
  private readonly spreadsheetId: string;

  constructor(options: {
    spreadsheetId: string;
    auth?: Auth.GoogleAuth;
    sheets?: sheets_v4.Sheets;
  }) {
    this.spreadsheetId = options.spreadsheetId;
    if (options.sheets) {
      this.sheets = options.sheets;
    } else if (options.auth) {
      this.sheets = google.sheets({ version: 'v4', auth: options.auth });
    } else {
      throw new Error('SheetsClient membutuhkan auth atau instance sheets');
    }
  }

  private async readTab(tabName: string): Promise<{
    headerRow: string[];
    headerMap: Map<string, number>;
    dataRows: string[][];
  }> {
    const response = await this.sheets.spreadsheets.values.get({
      spreadsheetId: this.spreadsheetId,
      range: `${tabName}!A1:ZZ`,
      valueRenderOption: 'UNFORMATTED_VALUE',
    });

    const values = (response.data.values ?? []).map((row) =>
      row.map((cell) => (cell === null || cell === undefined ? '' : String(cell))),
    );
    const headerRow = values[0] ?? [];
    const headerMap = buildHeaderIndexMap(headerRow);
    const dataRows = values.slice(1);

    return { headerRow, headerMap, dataRows };
  }

  private async updateRowFields(
    tabName: string,
    idHeader: string,
    targetId: string,
    requiredHeaders: readonly string[],
    patch: Record<string, string | undefined>,
  ): Promise<void> {
    const { headerMap, dataRows } = await this.readTab(tabName);
    assertRequiredHeaders(headerMap, requiredHeaders, tabName);

    const rowIdx = findRowIndexById(dataRows, headerMap, idHeader, targetId);
    if (rowIdx === -1) {
      throw new Error(`Baris dengan ${idHeader}="${targetId}" tidak ditemukan di tab ${tabName}`);
    }

    const sheetRowNumber = rowIdx + 2;
    const data: sheets_v4.Schema$ValueRange[] = [];

    for (const [header, value] of Object.entries(patch)) {
      if (value === undefined) {
        continue;
      }
      const colIndex = headerMap.get(header);
      if (colIndex === undefined) {
        throw new Error(`Kolom "${header}" tidak ditemukan di tab ${tabName}`);
      }
      const cellRange = `${tabName}!${columnIndexToA1(colIndex)}${sheetRowNumber}`;
      data.push({
        range: cellRange,
        values: [[value]],
      });
    }

    if (data.length === 0) {
      return;
    }

    await this.sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: this.spreadsheetId,
      requestBody: {
        valueInputOption: 'RAW',
        data,
      },
    });
  }

  async listContents(): Promise<ContentRow[]> {
    const { headerMap, dataRows } = await this.readTab(SHEET_TABS.CONTENTS);
    assertRequiredHeaders(headerMap, CONTENTS_HEADERS, SHEET_TABS.CONTENTS);

    const idCol = headerMap.get('CONTENT_ID')!;
    return dataRows
      .filter((row) => (row[idCol] ?? '').trim().length > 0)
      .map((row) => mapRowToObject(row, headerMap, CONTENTS_HEADERS));
  }

  async getContentById(contentId: string): Promise<ContentRow | null> {
    const { headerMap, dataRows } = await this.readTab(SHEET_TABS.CONTENTS);
    assertRequiredHeaders(headerMap, CONTENTS_HEADERS, SHEET_TABS.CONTENTS);

    const rowIdx = findRowIndexById(dataRows, headerMap, 'CONTENT_ID', contentId);
    if (rowIdx === -1) {
      return null;
    }
    return mapRowToObject(dataRows[rowIdx]!, headerMap, CONTENTS_HEADERS);
  }

  async updateContent(
    contentId: string,
    patch: Partial<Omit<ContentRow, 'CONTENT_ID'>>,
  ): Promise<void> {
    await this.updateRowFields(
      SHEET_TABS.CONTENTS,
      'CONTENT_ID',
      contentId,
      CONTENTS_HEADERS,
      patch,
    );
  }

  async appendScheduleHistory(entry: ScheduleHistoryRow): Promise<void> {
    const { headerRow, headerMap } = await this.readTab(SHEET_TABS.SCHEDULE_HISTORY);
    assertRequiredHeaders(headerMap, SCHEDULE_HISTORY_HEADERS, SHEET_TABS.SCHEDULE_HISTORY);

    const rowValues = objectToRowValues(headerRow, entry);
    await this.sheets.spreadsheets.values.append({
      spreadsheetId: this.spreadsheetId,
      range: `${SHEET_TABS.SCHEDULE_HISTORY}!A1`,
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: {
        values: [rowValues],
      },
    });
  }

  async listScheduleHistory(): Promise<ScheduleHistoryRow[]> {
    const { headerMap, dataRows } = await this.readTab(SHEET_TABS.SCHEDULE_HISTORY);
    assertRequiredHeaders(headerMap, SCHEDULE_HISTORY_HEADERS, SHEET_TABS.SCHEDULE_HISTORY);

    const idCol = headerMap.get('SCHEDULE_ID')!;
    return dataRows
      .filter((row) => (row[idCol] ?? '').trim().length > 0)
      .map((row) => mapRowToObject(row, headerMap, SCHEDULE_HISTORY_HEADERS));
  }

  async updateScheduleStatus(scheduleId: string, scheduleStatus: string): Promise<void> {
    await this.updateRowFields(
      SHEET_TABS.SCHEDULE_HISTORY,
      'SCHEDULE_ID',
      scheduleId,
      SCHEDULE_HISTORY_HEADERS,
      { SCHEDULE_STATUS: scheduleStatus },
    );
  }

  async appendPublishingLog(entry: PublishingLogRow): Promise<void> {
    const { headerRow, headerMap } = await this.readTab(SHEET_TABS.PUBLISHING_LOG);
    assertRequiredHeaders(headerMap, PUBLISHING_LOG_HEADERS, SHEET_TABS.PUBLISHING_LOG);

    const rowValues = objectToRowValues(headerRow, entry);
    await this.sheets.spreadsheets.values.append({
      spreadsheetId: this.spreadsheetId,
      range: `${SHEET_TABS.PUBLISHING_LOG}!A1`,
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: {
        values: [rowValues],
      },
    });
  }

  async listPublishingLogs(): Promise<PublishingLogRow[]> {
    const { headerMap, dataRows } = await this.readTab(SHEET_TABS.PUBLISHING_LOG);
    assertRequiredHeaders(headerMap, PUBLISHING_LOG_HEADERS, SHEET_TABS.PUBLISHING_LOG);

    const idCol = headerMap.get('LOG_ID')!;
    return dataRows
      .filter((row) => (row[idCol] ?? '').trim().length > 0)
      .map((row) => mapRowToObject(row, headerMap, PUBLISHING_LOG_HEADERS));
  }

  async updatePublishingLogResult(
    logId: string,
    patch: PublishingLogResultPatch,
  ): Promise<void> {
    await this.updateRowFields(
      SHEET_TABS.PUBLISHING_LOG,
      'LOG_ID',
      logId,
      PUBLISHING_LOG_HEADERS,
      patch,
    );
  }
}
