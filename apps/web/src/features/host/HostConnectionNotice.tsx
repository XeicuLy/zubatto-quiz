import { Link } from '@tanstack/react-router';
import type { CloseReason } from '@zubatto-quiz/protocol';
import { type ReactNode, useRef } from 'react';

import { usePickUpDroppedFocus } from '@/components/a11y/focus';
import type { ConnectionStatus } from '@/realtime/client';
import { ReconnectingOverlay } from '@/shared/connection/ReconnectingOverlay';
import { useConnectionAnnouncement } from '@/shared/connection/use-connection-announcement';
import type { RoomEnd } from '@/shared/results/room-end';
import { MessageScreen } from '@/shared/status/MessageScreen';

interface HostConnectionNoticeProps {
  connection: ConnectionStatus;
  closeReason: CloseReason | null;
  /** room_ended で閉じたときの段階（roomEndOf）。それ以外は null */
  roomEnd: RoomEnd | null;
  /** 接続しているときの画面 */
  children: ReactNode;
}

/**
 * 進行画面の接続の状態（A1）。回答者の ConnectionNotice と同じ形で、投影しても読める大きさにする。
 * つなぎ直しているあいだは中身を薄くして押せなくし、上に帯を重ねる（ReconnectingOverlay の projector）。
 * ホストには X1 の置き換えも名前の入力もないので、つなぎ直さずに閉じるのは、ほぼ部屋が終わったときか、部屋が見つからないときだけ。
 * 最終ランキングのあとに部屋が終わったときは、映している最終ランキングを残す。操作の帯の代わりの HostEndedBar は HostPage が出す（#97）
 * 読み上げは、HostEndedBar の分もここから __root の Announcer に渡す。見える帯や画面には role="status" を付けない
 */
export function HostConnectionNotice({ connection, closeReason, roomEnd, children }: HostConnectionNoticeProps) {
  const closed = connection === 'closed' ? closedMessageOf(closeReason) : null;
  useConnectionAnnouncement({ connection, reconnecting: reconnectingMessage, closed });

  if (roomEnd === 'after_final') {
    return children;
  }
  if (closed !== null) {
    return (
      <MessageScreen variant="projector" title={closed.title} body={closed.body}>
        <BackToListLink />
      </MessageScreen>
    );
  }
  if (connection !== 'reconnecting') {
    return children;
  }
  return (
    <ReconnectingOverlay variant="projector" message={reconnectingMessage}>
      {children}
    </ReconnectingOverlay>
  );
}

const reconnectingMessage = '接続が切れました。つなぎ直しています。進行の操作は、つながってからできます';

interface Message {
  title: string;
  body: string;
}

const roomEndedMessage: Message = {
  title: 'この部屋は終わりました',
  body: 'また遊ぶときは、問題セットの一覧から新しく部屋を作ってください。',
};

const closedMessages: Partial<Record<CloseReason, Message>> = {
  room_ended: roomEndedMessage,
  // 他人の部屋（S1）と、終わってから7日で片づいた部屋（S5）も同じ code で閉じられる。どれかは分からないので、
  // ログインしているアカウントも確かめてもらう
  room_not_found: {
    title: '部屋が見つかりません',
    body: 'URL が正しいか、部屋を作ったアカウントでログインしているかを確かめてください。終わってから時間がたった部屋も開けません。',
  },
};

function closedMessageOf(reason: CloseReason | null): Message {
  return (
    (reason !== null && closedMessages[reason]) || {
      title: '接続が閉じました',
      body: 'ページを読み込み直してください。',
    }
  );
}

/**
 * 最終ランキングのあとに部屋が終わったとき、操作の帯の代わりに出す。接続は閉じたので、どの操作も送れない。読み上げは HostConnectionNotice が渡す。
 * 押した「部屋を終える」の確かめは操作の帯ごと消え、フォーカスが body へ落ちるので、終わったことの文で拾う（#331）
 */
export function HostEndedBar() {
  const title = useRef<HTMLParagraphElement>(null);
  usePickUpDroppedFocus(title);
  return (
    <footer className="sticky bottom-0 z-10 border-t border-border bg-background px-stage py-4">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p ref={title} tabIndex={-1} className="text-stage-label font-bold focus-target">
          {roomEndedMessage.title}
        </p>
        <BackToListLink />
      </div>
    </footer>
  );
}

function BackToListLink() {
  return (
    <Link
      to="/admin"
      className="self-start text-stage-label font-bold underline focus-visible:outline-4 focus-visible:outline-offset-4 focus-visible:outline-ring"
    >
      問題セットの一覧に戻る
    </Link>
  );
}
