import { Link } from '@tanstack/react-router';

export function NotFoundScreen() {
  return (
    <main className="mx-auto max-w-md px-6 py-16 text-center">
      <h1 tabIndex={-1} className="text-title font-bold focus-target">
        ページが見つかりません
      </h1>
      <p className="mt-4 text-muted-foreground">URL が正しいか確かめてください。</p>
      <Link to="/" className="mt-8 inline-block font-bold underline">
        トップへ戻る
      </Link>
    </main>
  );
}
