import type { ComponentProps } from 'react';
import { useStore } from 'zustand';

import { Button } from '@/components/ui/button';

import type { SoundPlayer } from './sound-player';

/** 見た目は置く場所（進行の操作の帯と、回答者の画面の右下）で変えるので、Button の variant・size・className をそのまま受け取る */
export type SoundToggleProps = Pick<ComponentProps<typeof Button>, 'variant' | 'size' | 'className'> & {
  sound: SoundPlayer;
};

/** 効果音の切り替え。押すと何が起きるかを、ボタンの文字にする。Web Audio のないブラウザでは出さない */
// 名前は「音を出す」と「音を止める」の対だけにする。「消す」は、問題セットや選択肢を消す意味で使っている。
// 音を出す設定でも、ブラウザがまだ止めていれば「音を出す」にする。押すと鳴るようになるので、消しているときに押したのと結果が同じ。
// 押したこと自体が操作なので、そのハンドラの中で鳴らせるようにし、unlockOnGestures にはこのボタンを任せない
export function SoundToggle({ sound, ...look }: SoundToggleProps) {
  const { muted, ready, available } = useStore(sound.state);

  if (!available) {
    return null;
  }
  return (
    <Button
      {...look}
      // SOUND_TOGGLE_ATTRIBUTE。テストで同じ名前かを確かめる
      data-sound-toggle=""
      onClick={() => {
        if (muted || ready) {
          sound.setMuted(!muted);
        } else {
          sound.unlock();
        }
      }}
    >
      {!muted && ready ? '音を止める' : '音を出す'}
    </Button>
  );
}
