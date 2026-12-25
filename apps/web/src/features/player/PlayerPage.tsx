import { MAX_PARTICIPANTS } from '@zubatto-quiz/protocol';
import { useStore } from 'zustand';

import { FinalRanking } from '@/shared/results/FinalRanking';
import { roomEndOf } from '@/shared/results/room-end';
import type { SoundPlayer } from '@/shared/sound/sound-player';
import { SoundToggle } from '@/shared/sound/SoundToggle';
import { StatusScreen } from '@/shared/status/StatusScreen';

import { ConnectionNotice } from './ConnectionNotice';
import { JoinForm } from './JoinForm';
import type { PlayerEntry, PlayerRoom } from './player-room';
import { QuestionView } from './QuestionView';
import { RefusedScreen } from './RefusedScreen';
import { ResultView } from './ResultView';
import { WaitingRoom } from './WaitingRoom';

/**
 * 回答者の画面（F2・F3・F10・F17）。どの画面を出すかは player-room の entry が決め、ここは描くだけ。
 * 接続の開け閉めは route の onEnter・onLeave と「参加する」の押下が行うので、ここでは effect を使わない
 */
export function PlayerPage({ player, sound }: { player: PlayerRoom; sound: SoundPlayer }) {
  const entry = useStore(player.store, (state) => state.entry);

  switch (entry.screen) {
    case 'form':
      // 断られて戻るたびに入力欄を作り直し、残した名前と理由を出し直す
      return (
        <JoinForm
          key={`${entry.notice}:${entry.name}`}
          notice={entry.notice}
          defaultName={entry.name}
          onJoin={player.join}
        />
      );
    case 'full':
      return (
        <RefusedScreen
          title="この部屋は満員です"
          body={`1つの部屋に入れるのは${MAX_PARTICIPANTS}人までです。ホストに、別の部屋を作れるか聞いてください。`}
        />
      );
    case 'not_found':
      // 終わってから7日で片づいた部屋（S5）も、ない部屋と同じ code で閉じられる。どちらかは分からない
      return (
        <RefusedScreen
          title="部屋が見つかりません"
          body="URL が正しいか、ホストに確かめてください。終わってから時間がたった部屋も開けません。"
        />
      );
    case 'ended':
      // 参加していない人なので、遊んだ人むけのお礼は言わない
      return <RefusedScreen title="この部屋は終わりました" body="この部屋には、もう参加できません。" />;
    case 'room':
      return <InRoom entry={entry} onAnswer={player.answer} sound={sound} />;
  }
}

/**
 * 接続を開いたあとの画面。部屋の段階で出し分ける。
 * 効果音の切り替え（F18）は、どの段階でも右下に置く。どの画面も下に pb-24 の余白があるので、ボタンや結果に重ならない
 */
function InRoom({
  entry,
  onAnswer,
  sound,
}: {
  entry: Extract<PlayerEntry, { screen: 'room' }>;
  onAnswer: PlayerRoom['answer'];
  sound: SoundPlayer;
}) {
  const state = useStore(entry.room);
  return (
    <>
      <ConnectionNotice connection={state.connection} closeReason={state.closeReason} roomEnd={roomEndOf(state)}>
        <RoomScreen entry={entry} onAnswer={onAnswer} />
      </ConnectionNotice>
      {/* 画面の右下に浮かせる。面から浮いて見えるよう、カードの色と厚みを足し、枠は 1px に細くする。
          枠の色は outline の border-foreground のままで、カードの色に 3:1 以上になる */}
      <SoundToggle
        sound={sound}
        variant="outline"
        size="sm"
        className="fixed right-4 bottom-4 z-10 border bg-card shadow-panel"
      />
    </>
  );
}

function RoomScreen({
  entry,
  onAnswer,
}: {
  entry: Extract<PlayerEntry, { screen: 'room' }>;
  onAnswer: PlayerRoom['answer'];
}) {
  const { room, me, question, participants, finalRanking } = useStore(entry.room);
  // join で入ったときは名前が届かないので、入れた名前を使う
  const name = me?.name ?? entry.name ?? '';

  if (room === null) {
    return <StatusScreen variant="mobile">部屋に入っています…</StatusScreen>;
  }
  if (room.phase === 'lobby') {
    return <WaitingRoom name={name} participants={participants} persisted={entry.persisted} />;
  }
  if (room.phase === 'final') {
    // つなぎ直したときは、hostReady などのすぐあとに finalRanking が送り直される
    return finalRanking === null ? (
      <StatusScreen variant="mobile">最終の結果を発表しています</StatusScreen>
    ) : (
      <main className="mx-auto min-h-dvh max-w-md px-5 pt-4 pb-24">
        <FinalRanking ranking={finalRanking} variant="mobile" meId={me?.participantId} />
      </main>
    );
  }
  if (question === null) {
    // 出題からあとの段階でつなぎ直すと、resumed のすぐあとに今の問題が送り直される
    return <StatusScreen variant="mobile">部屋に入っています…</StatusScreen>;
  }
  if (question.myResult !== null && me !== null) {
    // 締切の集計が届いたら結果を出す。届くまでは QuestionView が締切の表示を続ける
    return (
      <ResultView
        question={question}
        myResult={question.myResult}
        phase={room.phase}
        questionCount={room.questionCount}
        meId={me.participantId}
      />
    );
  }
  return (
    <QuestionView
      // 次の問題に移ったら作り直し、押した印と計測を前の問題から持ち越さない
      key={question.questionId}
      question={question}
      phase={room.phase}
      questionCount={room.questionCount}
      name={name}
      onAnswer={onAnswer}
    />
  );
}
