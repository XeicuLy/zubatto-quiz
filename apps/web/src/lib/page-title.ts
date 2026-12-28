/** サービスの名前。index.html の <title> と同じにする */
export const APP_NAME = 'ズバクイ';

/** ルートの head に渡す、タブのタイトル「<画面名> | ズバクイ」。部屋の ID・参加者の名前・問題セットの名前は入れない */
// 画面が替わってもページは読み込み直されないので、スクリーンリーダーはこのタイトルで画面が替わったことを知る。
// 名前や ID を入れないのは、タブの名前が画面共有や履歴に残るため
export function pageTitle(screenName: string) {
  return { meta: [{ title: `${screenName} | ${APP_NAME}` }] };
}

/** notFound() を投げる経路の head に渡す。中身が 404 の画面のときは、__root の「ページが見つかりません」を残す */
// TanStack Router は、beforeLoad で notFound() を投げた経路の head も呼ぶので、
// 何もしないと 404 の画面に「クイズに参加」のような経路のタイトルが付く
export function pageTitleUnlessNotFound(screenName: string) {
  // 引数の型を書いておく。head の引数を文脈から推論させると、loader の型と循環して loaderData が never になる
  return ({ match }: { match: { status: string } }) => (match.status === 'notFound' ? {} : pageTitle(screenName));
}
