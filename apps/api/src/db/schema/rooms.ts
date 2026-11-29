import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { user } from './auth';

const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;

/**
 * ホストが作った部屋（ADR 0018）。「この ID の部屋の DO は、このホストのもの」だけを持つ。
 * 題名・段階・参加者・終わったかどうかは部屋の DO が正本なので、ここには写さない。一覧を返すたびに DO の summary で尋ねる。
 * D1 を読み書きするときは、いつも owner_id で絞る（S1）
 */
export const rooms = sqliteTable(
  'rooms',
  {
    // 部屋の DO の ID（newUniqueId の64桁の16進）。部屋の URL そのものなので、持ち主の応答の外へ出さない（S3）
    id: text('id').primaryKey(),
    // Better Auth の user.id（ADR 0003）。ホストを外して user を消したら、その人の行も消す（ADR 0016）
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).default(nowMs).notNull(),
  },
  (t) => [index('rooms_owner_id_idx').on(t.ownerId)],
);
