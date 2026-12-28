import type { RoomState } from '@/realtime/room-store';

/**
 * 部屋が終わったとき、どこまで進んでいたか。
 * - after_final: 最終ランキングを出したあと
 * - midway: それより前（待機・出題・結果の途中）
 * - not_entered: 部屋に入る前に断られた。回答者では、終わったときにつながっておらず、あとで読み込み直した参加者
 */
// 秘密を持たない端末（終わったときにつながっていて秘密を消した人、まだ参加していない人）は、名前を入れて参加しようとして断られる。
// そのときは player-room が別の画面（ended）にするので、not_entered には来ない
export type RoomEnd = 'after_final' | 'midway' | 'not_entered';

/** room_ended で閉じたあとの段階を、手元に残っているストアから読む。room_ended で閉じていなければ null */
export function roomEndOf({
  connection,
  closeReason,
  room,
  finalRanking,
}: Pick<RoomState, 'connection' | 'closeReason' | 'room' | 'finalRanking'>): RoomEnd | null {
  if (connection !== 'closed' || closeReason !== 'room_ended') return null;
  if (room === null) return 'not_entered';
  return room.phase === 'final' && finalRanking !== null ? 'after_final' : 'midway';
}
