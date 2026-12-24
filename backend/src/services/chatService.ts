import { z } from 'zod';
import { pool } from '../db/pool.js';
import { AppError } from '../middleware/errorHandler.js';
import { matchHub } from '../sockets/matchSocket.js';
import type { ChatMessageRecord } from '../types/index.js';
import { moderateChatMessage } from './aiService.js';
import { ensureMatchExists } from './matchService.js';

export const chatMessageSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Message text is required')
    .max(500, 'Message cannot exceed 500 characters'),
});

interface ChatRow {
  id: string;
  match_id: string;
  user_id: string;
  user_name: string;
  text: string;
  moderation_status: 'approved' | 'rejected' | 'pending';
  created_at: Date;
}

function toChatRecord(row: ChatRow): ChatMessageRecord {
  return {
    id: row.id,
    matchId: row.match_id,
    userId: row.user_id,
    userName: row.user_name,
    text: row.text,
    moderationStatus: row.moderation_status,
    createdAt: row.created_at.toISOString(),
  };
}

export async function postChatMessage(
  matchId: string,
  userId: string,
  userName: string,
  input: unknown,
): Promise<ChatMessageRecord> {
  const { text } = chatMessageSchema.parse(input);
  await ensureMatchExists(matchId);

  const moderation = await moderateChatMessage(text);
  if (!moderation.allowed) {
    await pool.query(
      `INSERT INTO chat_messages (match_id, user_id, text, moderation_status)
       VALUES ($1, $2, $3, 'rejected')`,
      [matchId, userId, text],
    );
    throw new AppError(
      422,
      moderation.reason ?? 'Message rejected by moderation',
      'MODERATION_REJECTED',
    );
  }

  const res = await pool.query<Omit<ChatRow, 'user_name'>>(
    `INSERT INTO chat_messages (match_id, user_id, text, moderation_status)
     VALUES ($1, $2, $3, 'approved')
     RETURNING id, match_id, user_id, text, moderation_status, created_at`,
    [matchId, userId, text],
  );

  const row = res.rows[0];
  if (!row) {
    throw new AppError(500, 'Failed to save chat message', 'CHAT_SAVE_FAILED');
  }

  const message = toChatRecord({ ...row, user_name: userName });
  matchHub.broadcastEvent(matchId, { type: 'chat', message });
  return message;
}

export async function getChatMessages(
  matchId: string,
  limit = 50,
): Promise<ChatMessageRecord[]> {
  await ensureMatchExists(matchId);
  const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 200);

  const res = await pool.query<ChatRow>(
    `SELECT c.id, c.match_id, c.user_id, u.name AS user_name,
            c.text, c.moderation_status, c.created_at
     FROM chat_messages c
     INNER JOIN users u ON u.id = c.user_id
     WHERE c.match_id = $1 AND c.moderation_status = 'approved'
     ORDER BY c.created_at DESC
     LIMIT $2`,
    [matchId, safeLimit],
  );

  return res.rows.reverse().map(toChatRecord);
}
