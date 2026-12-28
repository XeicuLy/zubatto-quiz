import { CLOSE_CODES, type CloseReason } from '@zubatto-quiz/protocol';

import { getAttachment, setAttachment, type Attachment } from './attachment';
import { acceptedAtTag, closeExpiredPending } from './pending-timeout';

/** 回答者用の入口から受け付ける接続の上限。未確認の接続と、置き換えの途中の古い接続も含むので、回答者50名の約2倍にする */
export const MAX_CONNECTIONS = 100;

/** ホスト用の入口から受け付ける接続の上限。PC とスマホの両方で開いたり、リロードが重なったりしても足りる本数にする */
// 回答者用とは別に数える。部屋の URL を知る人が回答者用の枠を埋めても、ホストがつなげて進行を止めないようにするため
export const MAX_HOST_CONNECTIONS = 5;

/** 開いている接続の本数を、ホスト用と回答者用（未確認を含む）に分けて数える */
export function countOpenConnections(ctx: DurableObjectState): Record<RoomEntry['role'], number> {
  const websockets = ctx.getWebSockets();
  // DO が閉じた接続も、相手が close を返すまでは CLOSING のまま一覧に残る。数えると、閉じた接続が枠を使い続ける
  const openSockets = websockets.filter((websocket) => websocket.readyState === WebSocket.OPEN);
  const roleHost = openSockets
    .map((openSocket) => getAttachment(openSocket))
    .filter((attachment) => attachment?.role === 'host');
  return { host: roleHost.length, player: openSockets.length - roleHost.length };
}

/** 接続を受け付けずに、理由の code で閉じる。Worker の入口（routes/ws.ts）からも使える */
export function refuseConnection(
  reason: Extract<CloseReason, 'connection_limit' | 'room_ended' | 'room_not_found'>,
): Response {
  // HTTP の 4xx で断ると、ブラウザには理由のない切断（1006）にしか見えず、つなぎ直し続ける。いったん開いて、code で理由を伝える。
  // accept() で受けた接続は getWebSockets() に入らないので、本数に数えない
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.close(CLOSE_CODES[reason], reason);
  return new Response(null, { status: 101, webSocket: client });
}

/** 接続を受け付けて、101 の応答とその接続を返す。枠が上限に達していれば 4503 で閉じ、接続は返さない */
export function acceptConnection(
  ctx: DurableObjectState,
  attachment: Attachment,
): { response: Response; accepted?: WebSocket } {
  // ホスト用の接続はホストの枠、回答者用の接続（attachment が null）は回答者用の枠と比べる
  const role = attachment?.role === 'host' ? 'host' : 'player';
  const limit = role === 'host' ? MAX_HOST_CONNECTIONS : MAX_CONNECTIONS;
  const now = Date.now();
  // alarm は最大1分ほど遅れるので、時間を過ぎた未確認の接続を、数える前にここでも閉じる
  closeExpiredPending(ctx, now);

  // ここから acceptWebSocket までに await を挟まない。挟むと、間に別の接続が割り込んで上限を超える
  if (countOpenConnections(ctx)[role] >= limit) {
    return { response: refuseConnection('connection_limit') };
  }

  const { 0: client, 1: server } = new WebSocketPair();
  // 回答者用の接続は attachment を書かず、null（未確認）のままにする。join か resume が通ったら player を書く。
  // 未確認のあいだの時間切れを確かめられるよう、受け付けた時刻をタグに入れる
  if (attachment) {
    ctx.acceptWebSocket(server);
    setAttachment(server, attachment);
  } else {
    ctx.acceptWebSocket(server, [acceptedAtTag(now)]);
  }
  return { response: new Response(null, { status: 101, webSocket: client }), accepted: server };
}

/** どの入口から来た接続か。host の ownerId は、Worker がログイン Cookie のセッションから決めた値 */
export type RoomEntry = { role: 'host'; ownerId: string } | { role: 'player' };

/** Worker から DO へ ownerId を渡す内部のヘッダー。roomRequest が作った要求にしか付かない */
const OWNER_ID_HEADER = 'x-zubakui-owner-id';

/** Worker から部屋の DO へ渡す要求を、一から作る */
// ブラウザの要求を写さないので、Cookie も、外から付けられた偽の ownerId のヘッダーも DO に届かない。
// URL のホスト名は DO の中でしか使わないので、何でもよい
export function roomRequest(entry: RoomEntry): Request {
  const headers = new Headers({ upgrade: 'websocket' });
  if (entry.role === 'host') {
    headers.set(OWNER_ID_HEADER, entry.ownerId);
  }
  return new Request(`https://room/${entry.role}`, { headers });
}

/** roomRequest が作った要求から、入口を読み戻す。知らない経路は undefined */
export function readRoomEntry(request: Request): RoomEntry | undefined {
  const { pathname } = new URL(request.url);
  if (pathname === '/player') {
    return { role: 'player' };
  }
  const ownerId = request.headers.get(OWNER_ID_HEADER);
  if (pathname === '/host' && ownerId !== null) {
    return { role: 'host', ownerId };
  }
  return undefined;
}
