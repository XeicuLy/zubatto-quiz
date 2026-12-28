import type { Meta, StoryObj } from '@storybook/react-vite';
import type { RoomPhase, RoomSnapshot } from '@zubatto-quiz/protocol';
import { fn } from 'storybook/test';
import { createStore } from 'zustand/vanilla';

import type { SoundPlayer, SoundState } from '@/shared/sound/sound-player';

import { HostControls } from './HostControls';

/** 10問の部屋。第9問は最後から2問目、第10問は最後の問題 */
const room = (phase: RoomPhase, questionIndex: number | null): RoomSnapshot => ({
  title: '内輪クイズ',
  questionCount: 10,
  phase,
  questionIndex,
});

/**
 * 効果音。本物（createSoundPlayer）は AudioContext と localStorage で状態が変わるので、
 * 鳴らせる状態に止めたストアを渡し、切り替えのボタンを「音を止める」で出す。押しても状態は変わらない
 */
const sound: SoundPlayer = {
  state: createStore<SoundState>()(() => ({ muted: false, ready: true, available: true })),
  unlock: fn(),
  play: fn(),
  setMuted: fn(),
};

/**
 * 進行の操作の帯。今の段階で押せる進む操作だけを右に出し、最後のものをいちばん目立たせる。
 * やり直しと終了は、押すと帯の中で確かめる。やり直せるのは出題と受付中だけで、ほかの段階ではボタンが薄くなって押せない
 */
const meta = {
  component: HostControls,
  args: { room: room('question', 2), progress: null, onSend: fn(() => true), sound },
  argTypes: { sound: { control: false } },
  globals: { surface: 'stage', viewport: { value: 'projector', isRotated: false } },
} satisfies Meta<typeof HostControls>;

export default meta;

type Story = StoryObj<typeof meta>;

/** 待機。まだ問題を出していないので、やり直しは押せない */
export const Lobby: Story = {
  args: { room: room('lobby', null) },
};

/** 出題。受付を始めるだけで、締め切りは押せない。ボタンの横にホストへの説明を出す */
export const Question: Story = {};

/** 受付中。時間を待たずに締め切れる */
export const Accepting: Story = {
  args: { room: room('accepting', 2), progress: { answeredCount: 3, participantCount: 4 } },
};

/** 受付中に全員が答えた。説明の文が替わり、同じ文を読み上げる。締め切るかはホストが決める */
export const AcceptingAllAnswered: Story = {
  args: { room: room('accepting', 2), progress: { answeredCount: 4, participantCount: 4 } },
};

/** ① のあと。② の発表だけ */
export const Revealed: Story = {
  args: { room: room('revealed', 2) },
};

/** ② のあと。③ の途中経過か、次の問題。次の問題をいちばん目立たせる */
export const Fastest: Story = {
  args: { room: room('fastest', 2) },
};

/** 最後から2問目の ② のあと。最後の2問は順位を伏せるので、③ を出さない */
export const FastestBeforeLast: Story = {
  args: { room: room('fastest', 8) },
};

/** 最後の問題の ② のあと。最終ランキングへ */
export const FastestLast: Story = {
  args: { room: room('fastest', 9) },
};

/** 最終ランキング。進む操作がないので、右の主ボタンで部屋を終える。もうやり直せないので、左には音の切り替えだけが残る */
export const Final: Story = {
  args: { room: room('final', 9) },
};

/** スマホの幅。進む操作のボタンは帯の幅を分け合い、親指で押しやすくする */
export const Mobile: Story = {
  args: { room: room('fastest', 2) },
  globals: { viewport: { value: 'mobile', isRotated: false } },
};
