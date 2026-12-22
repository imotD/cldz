import type pg from 'pg';

export type ChatStateAction =
  | 'AWAITING_CAPTION'
  | 'AWAITING_SCHEDULE_ORIGINAL'
  | 'AWAITING_SCHEDULE_RETRY'
  | 'AWAITING_SCHEDULE_RESCHEDULE';

export interface ChatStateRow {
  user_id: string;
  action: ChatStateAction;
  content_id: string;
  payload: Record<string, unknown>;
  updated_at: Date;
}

export async function getChatState(
  pool: pg.Pool,
  userId: number,
): Promise<ChatStateRow | null> {
  const result = await pool.query<ChatStateRow>(
    `SELECT * FROM chat_state WHERE user_id = $1`,
    [userId],
  );
  return result.rows[0] ?? null;
}

export async function setChatState(
  pool: pg.Pool,
  params: {
    userId: number;
    action: ChatStateAction;
    contentId: string;
    payload?: Record<string, unknown>;
  },
): Promise<void> {
  await pool.query(
    `INSERT INTO chat_state (user_id, action, content_id, payload, updated_at)
     VALUES ($1, $2, $3, $4::jsonb, NOW())
     ON CONFLICT (user_id)
     DO UPDATE SET
       action = EXCLUDED.action,
       content_id = EXCLUDED.content_id,
       payload = EXCLUDED.payload,
       updated_at = NOW()`,
    [params.userId, params.action, params.contentId, JSON.stringify(params.payload ?? {})],
  );
}

export async function clearChatState(pool: pg.Pool, userId: number): Promise<void> {
  await pool.query(`DELETE FROM chat_state WHERE user_id = $1`, [userId]);
}
