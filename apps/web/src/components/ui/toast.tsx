import { Toast as ToastPrimitive } from '@base-ui/react/toast';

/** 画面に1つの toast の manager。画面はこれを直接触らず、shared/feedback の notify を使う */
// Toaster の Provider がこれを購読するので、hook の外（mutation の onSuccess）からも出せる
const toastManager = ToastPrimitive.createToastManager();

const createToastManager = ToastPrimitive.createToastManager;

type ToastManager = ReturnType<typeof createToastManager>;

/** 成功を知らせる toast。画面からは notify() で出す。失敗は toast にせず、原因の近くに role="alert" で出す */
// Base UI の toast を使う。shadcn/ui の sonner は、読み込み時に <style> を <head> へ差し込み、CSP に止められる。
// Portal は使わない。body の直下に描くと、Storybook の .stage の箱の外に出て、暗い面の色が当たらない。
// 閉じるボタン・アクション・説明は写していない。成功の知らせは待てば消え、文は題1つで足りる。
// 読み上げは、Viewport が自分で持つ aria-live="polite" に任せ、announce は呼ばない
function Toaster({ toastManager: manager = toastManager }: { toastManager?: ToastManager }) {
  // 一度に見せるのは1つだけ。積み重なると、低い画面（横向きのスマホ）では下の操作の帯まで伸び、ボタンのクリックを取る。
  // 新しいものが出たら古いものは隠れるが、読み上げは出たときに済んでいる
  return (
    <ToastPrimitive.Provider toastManager={manager} limit={1}>
      {/* 画面の上に出す。下に出すと、固定した操作の帯の「保存する」や「第1問を出す」を覆う。
          管理画面では、上の帯のログアウトやリンクも覆わないよう、測った帯の高さ（--header-height）だけ下げる。
          スマホでは幅いっぱい（両端は余白）、広い画面では右に寄せる。toast のないところはクリックを下の画面へ通す */}
      <ToastPrimitive.Viewport
        aria-label="通知"
        className="pointer-events-none fixed inset-x-4 top-[calc(var(--header-height,0px)+--spacing(4))] z-50 mx-auto flex max-w-sm flex-col gap-related sm:right-4 sm:left-auto sm:mx-0 sm:w-full"
      >
        <ToastList />
      </ToastPrimitive.Viewport>
    </ToastPrimitive.Provider>
  );
}

/** 数が上限を超えた古いものは隠す。払って閉じる向きは、出ている角の方（上か右）にする。Base UI の既定は下か右 */
// 重ねて縮める動きは写していない。動きは最速正解者と優勝の発表の1か所だけにする決まりのため
function ToastList() {
  const { toasts } = ToastPrimitive.useToastManager();
  return toasts.map((toast) => (
    <ToastPrimitive.Root
      key={toast.id}
      toast={toast}
      swipeDirection={['up', 'right']}
      className="pointer-events-auto flex items-start gap-related rounded-panel bg-primary p-item text-primary-foreground shadow-lg select-none data-limited:hidden"
    >
      <CheckIcon />
      {/* 題は問題セットの名前を含み、長いことがある。どこでも折り返して幅に収める。
          Base UI は既定で <h2> を描き、画面の見出しの並びに知らせが混ざるので <p> にする（toast の名前には変わらずなる） */}
      <ToastPrimitive.Title render={<p />} className="min-w-0 text-body font-bold wrap-anywhere" />
    </ToastPrimitive.Root>
  ));
}

/** 成功の印。文が意味を持つので、読み上げない。大きさは本文の1行の高さにそろえる */
function CheckIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="mt-[0.2em] size-5 shrink-0"
    >
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

export { createToastManager, Toaster, toastManager };
export type { ToastManager };
