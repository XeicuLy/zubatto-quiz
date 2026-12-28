import { queryOptions } from '@tanstack/react-query';
import {
  createQuestionSetResponseSchema,
  listQuestionSetsResponseSchema,
  questionSetDetailSchema,
  type QuestionSetDetail,
  type QuestionSetInput,
  type QuestionSetSummary,
} from '@zubatto-quiz/protocol';

import { request, retryUnlessClientError } from './request';

export async function fetchQuestionSets(): Promise<QuestionSetSummary[]> {
  const response = await request('GET', '/api/question-sets');
  return listQuestionSetsResponseSchema.parse(await response.json()).questionSets;
}

export const questionSetsQueryOptions = queryOptions({
  queryKey: ['question-sets'],
  queryFn: fetchQuestionSets,
  retry: retryUnlessClientError,
});

/** 正解を含む、問題セットの全体。ホストの編集画面だけが読む */
export async function fetchQuestionSet(id: string): Promise<QuestionSetDetail> {
  const response = await request('GET', `/api/question-sets/${encodeURIComponent(id)}`);
  return questionSetDetailSchema.parse(await response.json());
}

/** 編集画面で開く問題セット。キーが一覧の ['question-sets'] で始まるので、一覧を読み直すと、こちらも古い扱いになる */
// staleTime は既定の0のままにし、開くたびに読み直す。別のタブで保存した内容を、古い値のまま編集し始めないため。
// これだけでは足りない分は、routes/admin/sets/$setId.tsx の gcTime と cancelQueries が受け持つ
export const questionSetQueryOptions = (id: string) =>
  queryOptions({
    queryKey: ['question-sets', id],
    queryFn: () => fetchQuestionSet(id),
    retry: retryUnlessClientError,
  });

/** 問題セットを丸ごと書き換える。送る前に、画面で同じ questionSetSchema に通しておく */
export async function saveQuestionSet(id: string, input: QuestionSetInput): Promise<void> {
  await request('PUT', `/api/question-sets/${encodeURIComponent(id)}`, input);
}

/** 問題セットを作り、新しいセットの ID を返す。送る前に、画面で questionSetSchema に通しておく */
// サーバーは空のセットを受け付けないので、空の下書きは画面の中だけで持ち、最初の保存で呼ぶ
export async function createQuestionSet(input: QuestionSetInput): Promise<string> {
  const response = await request('POST', '/api/question-sets', input);
  return createQuestionSetResponseSchema.parse(await response.json()).id;
}

export async function deleteQuestionSet(id: string): Promise<void> {
  await request('DELETE', `/api/question-sets/${encodeURIComponent(id)}`);
}
