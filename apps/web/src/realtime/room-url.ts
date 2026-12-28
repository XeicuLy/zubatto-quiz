/** 部屋の WebSocket の入口。play は回答者用、host はホスト用 */
export type RoomEntry = 'play' | 'host';

/** 部屋の WebSocket の URL を、開いているページと同じオリジンで作る */
// ページのクエリやハッシュは持ち込まない。再接続用の秘密も URL に入れず、最初のメッセージで送る。URL はログや履歴に残るため
export function roomSocketUrl(roomId: string, entry: RoomEntry, page: Pick<URL, 'protocol' | 'host'>): string {
  const protocol = page.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${page.host}/api/rooms/${roomId}/ws/${entry}`;
}

/** 回答者に共有する参加用の URL。POST /api/rooms が返す joinUrl と同じ値を、部屋の ID から作り直す */
// 画面と API は同じオリジンなので、進行画面を読み込み直しても同じ URL になる
export function roomJoinUrl(roomId: string, page: Pick<URL, 'origin'>): string {
  return `${page.origin}/r/${roomId}`;
}
