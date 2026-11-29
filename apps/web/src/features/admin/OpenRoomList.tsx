import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { OpenRoom, RoomSnapshot } from '@zubatto-quiz/protocol';
import { useId } from 'react';

import { openRoomsQueryOptions } from '@/api/rooms';
import { buttonVariants } from '@/components/ui/button';
import { describeApiError } from '@/shared/feedback/api-error';
import { LoadErrorCard } from '@/shared/feedback/LoadErrorCard';

/** 作った時刻。ホストは日本にいるので、端末の時刻の設定によらず日本の時刻で出す。同じ日に何部屋も作るので、時と分まで出す */
const createdTime = new Intl.DateTimeFormat('ja-JP', {
  month: 'long',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Tokyo',
});

/**
 * 進行中の部屋（#337・ADR 0018）。問題セットの一覧の上に出し、進行の画面を離れても、タブを閉じても、別の端末からでも戻れるようにする。
 * 開いている部屋が無いとき・読んでいるあいだは何も出さない。部屋の ID は文字として出さず、リンクの行き先にだけ入れる（S3）。
 * 読めなかったら節の中で知らせる。ただしログインが切れた（401）ときは、問題セットの一覧が同じことを知らせるので出さない
 */
export function OpenRoomList() {
  const rooms = useQuery(openRoomsQueryOptions);
  const headingId = useId();

  if (rooms.isPending || (rooms.isError && describeApiError(rooms.error) === 'unauthorized')) {
    return null;
  }
  if (rooms.isSuccess && rooms.data.length === 0) {
    return null;
  }
  return (
    <section aria-labelledby={headingId} className="mt-8">
      <h2 id={headingId} className="text-heading font-bold">
        進行中の部屋
      </h2>
      {rooms.isError ? (
        <LoadErrorCard
          error={rooms.error}
          failed="進行中の部屋を読めませんでした"
          retry={() => void rooms.refetch()}
          titleAs="p"
          className="mt-3"
        />
      ) : (
        <ul className="mt-3 divide-y divide-border rounded-panel border border-border bg-card">
          {rooms.data.map((room) => (
            <OpenRoomRow key={room.roomId} room={room} />
          ))}
        </ul>
      )}
    </section>
  );
}

function OpenRoomRow({ room }: { room: OpenRoom }) {
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-3 p-5">
      <div className="min-w-0 flex-1 basis-56">
        <h3 className="font-bold wrap-anywhere">{room.room.title}</h3>
        <p className="mt-1 text-note text-muted-foreground">
          {stageOf(room.room)} / {room.participantCount}人 / {createdTime.format(new Date(room.createdAt))}に作成
        </p>
      </div>
      <Link to="/rooms/$roomId/host" params={{ roomId: room.roomId }} className={buttonVariants({ size: 'sm' })}>
        進行に戻る
      </Link>
    </li>
  );
}

/** 部屋の今の段階を、一覧の1行で読める言葉にする。出題から途中経過までは、何問目かだけを出す */
function stageOf({ phase, questionIndex, questionCount }: RoomSnapshot): string {
  if (phase === 'lobby') {
    return '参加の受付中';
  }
  if (phase === 'final') {
    return '最終ランキング';
  }
  return `第${(questionIndex ?? 0) + 1}問 / 全${questionCount}問`;
}
