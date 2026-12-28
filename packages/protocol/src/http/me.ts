import * as z from 'zod';

/** ログインしているホスト自身のことを返す GET /api/me の応答 */
// 画面が管理者向けのリンクを出すかを決めるためのもの。守りは API の requireAdmin にある
export const meResponseSchema = z.object({
  /** 管理者のホストか。管理者だけが、ホストの一覧・追加・外すをできる */
  isAdmin: z.boolean(),
});
export type MeResponse = z.infer<typeof meResponseSchema>;
