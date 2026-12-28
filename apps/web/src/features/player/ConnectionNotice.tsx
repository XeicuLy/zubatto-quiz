import type { CloseReason } from '@zubatto-quiz/protocol';
import type { ReactNode } from 'react';

import type { ConnectionStatus } from '@/realtime/client';
import { ReconnectingOverlay } from '@/shared/connection/ReconnectingOverlay';
import { useConnectionAnnouncement } from '@/shared/connection/use-connection-announcement';
import type { RoomEnd } from '@/shared/results/room-end';
import { MessageScreen } from '@/shared/status/MessageScreen';

import { TopLink } from './TopLink';

interface ConnectionNoticeProps {
  connection: ConnectionStatus;
  closeReason: CloseReason | null;
  /** room_ended で閉じたときの段階（roomEndOf）。それ以外は null */
  roomEnd: RoomEnd | null;
  /** 接続しているときの画面 */
  children: ReactNode;
}

/**
 * 接続の状態を画面に出す。つなぎ直しているあいだは中身に「再接続中」を重ね、つなぎ直さずに閉じたら中身の代わりに理由を出す。
 * 最終ランキングのあとに部屋が終わったときだけは、中身を残し、上に終わったことを出す
 */
// ホストの HostConnectionNotice と1つにしないのは、閉じたときの文と、終わったあとに残すものが違うため。同じなのは重ね表示だけなので、そこを部品にした。
// 名前の入力に戻す閉じ方（resume_failed など）は、ここに来る前に player-room が扱う。
// 見える知らせには role="status" を付けない。箱と中身が同時に現れると読まれないので、読み上げは __root の Announcer に文を渡す
export function ConnectionNotice({ connection, closeReason, roomEnd, children }: ConnectionNoticeProps) {
  const closed = connection === 'closed' ? closedMessageOf(closeReason, roomEnd) : null;
  useConnectionAnnouncement({ connection, reconnecting: reconnectingMessage, closed });

  if (closed !== null && roomEnd !== 'after_final') {
    return (
      <MessageScreen variant="mobile" title={closed.title} body={closed.body}>
        {/* 部屋が終わったらもう戻れないので、入口へ出る道を置く。別のタブで開かれたときは、そのタブで続けられる */}
        {roomEnd !== null && <TopLink />}
      </MessageScreen>
    );
  }
  if (connection !== 'reconnecting') {
    // つながっているときと同じ並びで返し、終わっても中身を作り直さない。作り直すと、優勝の出てくるアニメーションがもう一度流れる
    return (
      <>
        {/* ここには入口へのリンクを置かない。離れると、手元の最終ランキングも消えるため */}
        {roomEnd === 'after_final' && <RoomEndedBanner />}
        {children}
      </>
    );
  }
  return (
    <ReconnectingOverlay variant="mobile" message={reconnectingMessage}>
      {children}
    </ReconnectingOverlay>
  );
}

interface Message {
  title: string;
  body: string;
}

const reconnectingMessage = '接続が切れました。つなぎ直しています';

const closedMessages: Partial<Record<CloseReason, Message>> = {
  // このタブは自動でつなぎ直さない。つなぎ直すと、2つのタブが閉じ合い続ける
  replaced: {
    title: '別のタブで開かれました',
    body: 'この部屋を別のタブで開いたため、このタブの接続を閉じました。続きは、あとから開いたタブで遊べます。名前と得点はそのまま引き継がれています。',
  },
};

function RoomEndedBanner() {
  const message = roomEndedMessages.after_final;
  return (
    <div className="mx-auto max-w-md px-5 pt-4">
      <div className="rounded-panel border-2 border-border bg-card px-4 py-3">
        <p className="font-bold">{message.title}</p>
        <p className="mt-1 text-note text-muted-foreground">{message.body}</p>
      </div>
    </div>
  );
}

// スクリーンのない会場もあるので、結果がどこに出ているかは言わない。
// 部屋の DO は、終わった部屋に結果を返さない。最終の結果は、終わったときに開いていた画面にしか残らない
const roomEndedMessages: Record<RoomEnd, Message> = {
  after_final: {
    title: 'この部屋は終わりました',
    body: '遊んでくれてありがとうございました。最終の結果は、読み込み直すと見られなくなります。残したいときは、画面を撮っておいてください。',
  },
  // ホストが終えたときも、部屋の期限で終わったときも同じ code なので、誰が終えたかは言わない
  midway: {
    title: 'この部屋は終わりました',
    body: '最終ランキングの発表の前に、部屋が終わりました。遊んでくれてありがとうございました。',
  },
  // 終わったときにつながっておらず、あとで読み込み直した人。どこで終わったかは分からない。
  // 部屋の DO は、秘密が参加者の行と合ったときだけ resume を room_ended で閉じるので、来るのは遊んだ人だけで、お礼を言ってよい。
  // 遊んでいない人の join が断られたときは、player-room が ended の画面にするので、ここには来ない
  not_entered: {
    title: 'この部屋は終わりました',
    body: '遊んでくれてありがとうございました。部屋が終わったので、結果はもう見られません。',
  },
};

function closedMessageOf(reason: CloseReason | null, roomEnd: RoomEnd | null): Message {
  if (roomEnd !== null) {
    return roomEndedMessages[roomEnd];
  }
  return (
    (reason !== null && closedMessages[reason]) || {
      title: '接続が閉じました',
      body: 'ページを読み込み直してください。',
    }
  );
}
