import { useAnnouncement } from '@/components/a11y/announce';
import { MessageScreen } from '@/shared/status/MessageScreen';

import { TopLink } from './TopLink';

/** 部屋に入れなかったときの画面（満員・部屋がない・入る前に終わっていた）。入れ直しても通らないので、入口へのリンクを置く */
// 画面には role="status" を付けない。箱と中身が同時に現れると読まれないので、__root の Announcer に文を渡す
export function RefusedScreen({ title, body }: { title: string; body: string }) {
  // 「参加する」のあとに画面が替わり、続けて遊べないので、急ぎの知らせとして読み上げる
  useAnnouncement(`${title}。${body}`, 'assertive');
  return (
    <MessageScreen variant="mobile" title={title} body={body}>
      <TopLink />
    </MessageScreen>
  );
}
