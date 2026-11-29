import { ConfirmDialog } from '@/components/ui/confirm-dialog';

interface HostLeaveBarProps {
  /** 止めた移動を、そのまま進める */
  onLeave: () => void;
  /** 止めた移動をやめ、進行の画面に留まる */
  onStay: () => void;
}

/**
 * 進行の画面を離れかけたときに、操作の帯の代わりに出す確かめ（#337・ADR 0018）。
 * 編集画面の「保存していない変更があります」と同じく、画面を覆わずに帯の場所で確かめる。投影している画面と残り時間は見えたまま動く。
 * 離れても部屋は開いたままで、一覧の「進行中の部屋」から戻れることを添える。押し間違えても何も起きない「進行に戻る」に初めからフォーカスする
 */
export function HostLeaveBar({ onLeave, onStay }: HostLeaveBarProps) {
  return (
    <footer className="sticky bottom-0 z-10 border-t border-border bg-background px-stage py-4">
      <ConfirmDialog
        title="部屋の進行を離れます"
        detail="部屋は開いたまま残り、回答者は待ち続けます。問題セットの一覧の「進行中の部屋」から戻れます。"
        confirmLabel="離れる"
        cancelLabel="進行に戻る"
        onConfirm={onLeave}
        onCancel={onStay}
        size="lg"
      />
    </footer>
  );
}
