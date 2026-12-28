import { createFileRoute } from '@tanstack/react-router';

import { QuestionSetEditor } from '@/features/admin/QuestionSetEditor';
import { pageTitle } from '@/lib/page-title';

/** 問題セットを作る。空の下書きから始め、最初の保存で作る。保存しないで離れたら、何も残らない */
export const Route = createFileRoute('/admin/sets/new')({
  head: () => pageTitle('問題セットを作る'),
  component: NewQuestionSetPage,
});

function NewQuestionSetPage() {
  return <QuestionSetEditor initial={undefined} />;
}
