import { createFileRoute } from '@tanstack/react-router';

import { questionSetsQueryOptions } from '@/api/question-sets';
import { openRoomsQueryOptions } from '@/api/rooms';
import { QuestionSetList } from '@/features/admin/QuestionSetList';

/** 問題セットの一覧（F7）と、進行中の部屋（ADR 0018）。読めなかったときは、それぞれの部品がその理由を出す */
export const Route = createFileRoute('/admin/')({
  // 先に読んでおく。失敗は捨てる。ログインが切れた（401）などは、エラーの画面ではなく一覧の中で知らせる
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.query(questionSetsQueryOptions).catch(() => undefined),
      context.queryClient.query(openRoomsQueryOptions).catch(() => undefined),
    ]);
  },
  component: QuestionSetList,
});
