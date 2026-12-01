import { useBlocker } from '@tanstack/react-router';
import type { HostCommand } from '@zubatto-quiz/protocol';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useStore } from 'zustand';

import { roomEndOf } from '@/shared/results/room-end';
import type { SoundPlayer } from '@/shared/sound/sound-player';
import { StatusScreen } from '@/shared/status/StatusScreen';

import { settleFocus, type Stage, stageAfter } from './host-commands';
import type { HostRoom } from './host-room';
import { HostConnectionNotice, HostEndedBar } from './HostConnectionNotice';
import { HostControls } from './HostControls';
import { HostLeaveBar } from './HostLeaveBar';
import { HostLobby } from './HostLobby';
import { HostStage } from './HostStage';

/**
 * ホストの進行画面（F1・F3・F8・F16）。部屋の段階で出し分け、ここは描くだけ。
 * 上に投影する部分（待機・出題から最終ランキングまで）を、下に進行の操作の帯を置く。
 * 接続の開け閉めは route の onEnter・onLeave が行うので、ここでは effect を使わない
 */
/** 離れるのを止めるかどうかは disabled で切り替える。関数は描くたびに作り直さない（作り直すと登録し直しになる） */
const blockLeaving = () => true;

export function HostPage({ host, joinUrl, sound }: { host: HostRoom; joinUrl: string; sound: SoundPlayer }) {
  const state = useStore(host.room);
  const roomEnd = roomEndOf(state);
  return (
    <HostConnectionNotice connection={state.connection} closeReason={state.closeReason} roomEnd={roomEnd}>
      <HostScreen host={host} joinUrl={joinUrl} sound={sound} ended={roomEnd === 'after_final'} />
    </HostConnectionNotice>
  );
}

function HostScreen({
  host,
  joinUrl,
  sound,
  ended,
}: {
  host: HostRoom;
  joinUrl: string;
  sound: SoundPlayer;
  ended: boolean;
}) {
  const { room, participants, question, finalRanking, connection } = useStore(host.room);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // ホストがこのタブで押し、段階が変わるはずの操作を送ったときの行き先（送った順）。アラームの締切や別のタブの操作では付かない。
  // 返事の前に ② の帯で「途中経過」と「次の問題」を続けて押せるので、1つでなく並びで持つ
  const pendingFocus = useRef<Stage[]>([]);
  const phase = room?.phase;
  const questionIndex = room?.questionIndex;

  // 部屋が開いているうちに離れかけたら確かめる（#337・ADR 0018）。経路の移動とブラウザの「戻る」は帯で、タブを閉じるのは beforeunload で。
  // 部屋が届く前は帯を出す場所が無く、つなぎ直しているあいだは画面が inert で帯を押せないので、止めない。
  // 部屋が終わったか断られて閉じたら、戻れる部屋が無いので止めない
  const leaveUnguarded = connection !== 'open' || room === null;
  const blocker = useBlocker({ shouldBlockFn: blockLeaving, disabled: leaveUnguarded, withResolver: true });
  const blocked = blocker.status === 'blocked';
  const wasBlocked = useRef(false);
  const { reset } = blocker;

  // 確かめているあいだに止めなくてよくなったら、止めていた移動を取り消す。次の2つがある。
  // - 画面が残る: 最終ランキングのあとに別のタブで部屋が終わった。disabled は blocker の登録を外すだけで、止めた移動の Promise は解かない
  // - 画面ごと消える: つなぎ直しや途中で部屋が終わると、HostConnectionNotice の木の形が変わり、この画面が作り直される。新しい画面の blocker は何も止めていない
  // どちらも放っておくと、URL は戻った先、画面は進行のまま残る。描画では先に確かめの帯を外す。移らずに留まるのは、選んでいる途中で勝手に画面を変えないため。
  // 「離れる」（proceed）や「進行に戻る」のあとに cleanup の reset が呼ばれても、解いた Promise をもう一度解くだけで、何も起きない
  useEffect(() => {
    if (!blocked) {
      return undefined;
    }
    if (leaveUnguarded) {
      reset?.();
    }
    return () => reset?.();
  }, [leaveUnguarded, blocked, reset]);

  // 「進行に戻る」で帯が操作に戻ると、押したボタンは消え、フォーカスが body に落ちる。いま映している段階の見出しで拾う。
  // reset は止めた移動の Promise を解くだけで、帯が戻るのはそのあとの描画なので、押したときではなく、戻った描画のあとに移す
  useLayoutEffect(() => {
    if (blocked) {
      wasBlocked.current = true;
      return;
    }
    if (wasBlocked.current) {
      wasBlocked.current = false;
      if (document.activeElement === null || document.activeElement === document.body) {
        headingRef.current?.focus();
      }
    }
  }, [blocked]);

  // 返事の前に切れたら印を捨てる。つなぎ直したあとの段階は、送った操作で変わったのか別のタブの操作で変わったのか分からない。
  // 今は HostConnectionNotice の木の形が変わってこの画面ごと作り直されるので消えるが、その形に頼らない
  useLayoutEffect(() => {
    if (connection === 'reconnecting' || connection === 'closed') {
      pendingFocus.current = [];
    }
  }, [connection]);

  // 押したボタンは帯ごと作り直されて消え、フォーカスが <body> に落ちる。新しい段階を描いたら、その見出しへ移す。
  // 主ボタンへ移さないのは、Enter を続けて押すと ① から ② へ、見せずに進んでしまうから。
  // 行き先と違う段階に移ったら、送った操作は断られている（締切を過ぎたやり直しは、先に ① が届いてから断られる）。
  // 部屋の DO は1本の接続のメッセージを順に処理するので、断られた返事より先に、その段階の配信が届く
  useLayoutEffect(() => {
    if (phase === undefined || questionIndex === undefined) {
      return;
    }
    const { focus, rest } = settleFocus(pendingFocus.current, { phase, questionIndex });
    pendingFocus.current = rest;
    if (focus) {
      headingRef.current?.focus();
    }
  }, [phase, questionIndex]);

  function send(command: HostCommand): boolean {
    const sent = host.send(command);
    const next = sent && room !== null ? stageAfter(room, command) : null;
    if (next !== null) {
      pendingFocus.current = [...pendingFocus.current, next];
    }
    return sent;
  }

  // 他人の部屋やない部屋は、hostReady が届かずに 4404 で閉じられ、HostConnectionNotice が理由を出す
  if (room === null) {
    return (
      <div className="flex min-h-dvh flex-col">
        <StatusScreen variant="projector">部屋につないでいます…</StatusScreen>
      </div>
    );
  }
  return (
    <div className="flex min-h-dvh flex-col">
      {room.phase === 'lobby' ? (
        <HostLobby room={room} participants={participants} joinUrl={joinUrl} headingRef={headingRef} />
      ) : (
        <HostStage
          room={room}
          question={question}
          finalRanking={finalRanking}
          participantCount={participants.length}
          headingRef={headingRef}
        />
      )}
      {blocked && !leaveUnguarded ? (
        <HostLeaveBar onLeave={() => blocker.proceed?.()} onStay={() => blocker.reset?.()} />
      ) : ended ? (
        <HostEndedBar />
      ) : (
        // 段階が変わったら作り直し、やり直し・終了を確かめている途中の表示を、次の段階へ持ち越さない
        <HostControls
          key={`${room.phase}:${room.questionIndex}`}
          room={room}
          progress={question?.progress ?? null}
          onSend={send}
          sound={sound}
        />
      )}
    </div>
  );
}
