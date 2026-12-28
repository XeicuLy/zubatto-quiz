import type { Participants } from '@zubatto-quiz/protocol';
import { useRef } from 'react';

import { usePickUpDroppedFocus } from '@/components/a11y/focus';

interface WaitingRoomProps {
  /** 自分の名前 */
  name: string;
  participants: Participants['participants'];
  /** 秘密を localStorage に保存できたか。できなければ、読み込み直すと戻れない */
  persisted: boolean;
}

/** 待機画面。自分の名前と、参加者の名前を並べる */
// 名前は {name} で文字として出す。innerHTML 系の API は使わない（名前に書いたタグが動いてしまうため）。
// 「部屋に入っています…」の画面と入れ替わって現れ、そこにあったフォーカスは body へ落ちるので、自分の名前の見出しで拾う
export function WaitingRoom({ name, participants, persisted }: WaitingRoomProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  usePickUpDroppedFocus(heading);
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-5 pt-10 pb-24">
      <p className="text-muted-foreground">参加しました</p>
      <h1 ref={heading} tabIndex={-1} className="mt-2 name-wrap text-title font-bold focus-target">
        {name}
      </h1>
      {!persisted && (
        <p className="mt-4 rounded-chip border-2 border-alert px-4 py-3 text-body">
          このブラウザでは参加の情報を保存できないため、ページを読み込み直すと、この名前と得点には戻れません。
        </p>
      )}

      <div className="mt-8 rounded-panel border-2 border-dashed border-border p-6 text-center">
        <p className="text-heading font-bold text-phrase">ホストが始めるのを待っています</p>
        <p className="mt-2 text-muted-foreground">
          いま <span className="text-lead font-bold text-foreground">{participants.length}</span> 人が参加中
        </p>
      </div>

      <h2 id="participants-heading" className="mt-8 font-bold text-muted-foreground">
        参加者
      </h2>
      <ul aria-labelledby="participants-heading" className="mt-3 flex flex-wrap gap-2">
        {participants.map((participant) => (
          <li key={participant.participantId} className="name-wrap rounded-chip bg-secondary px-3 py-1.5">
            {participant.name}
          </li>
        ))}
      </ul>
    </main>
  );
}
