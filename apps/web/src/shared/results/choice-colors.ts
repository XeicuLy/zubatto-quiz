/** 進行画面で選択肢を出すときの色。色だけに頼らず、必ず番号と一緒に出す */
// Tailwind はクラス名を文字列のまま探すので、色のクラスは組み立てずに選択肢ごとに書いておく。
// 部品と別のファイルにするのは、node で動く test/contrast.test.ts が読むため（test/ の tsconfig は JSX を読まない）。
// panel の上の番号の丸（badge）は、背景の色を重ねて影のように暗くする。panel は暗い面にしか出ないので、これで足りる
export const choiceColors = [
  {
    panel: 'bg-choice-1 text-choice-1-foreground',
    badge: 'bg-background/25',
    badgeMuted: 'bg-choice-1 text-choice-1-foreground',
    bar: 'bg-choice-1/35',
  },
  {
    panel: 'bg-choice-2 text-choice-2-foreground',
    badge: 'bg-background/25',
    badgeMuted: 'bg-choice-2 text-choice-2-foreground',
    bar: 'bg-choice-2/35',
  },
  {
    panel: 'bg-choice-3 text-choice-3-foreground',
    badge: 'bg-background/25',
    badgeMuted: 'bg-choice-3 text-choice-3-foreground',
    bar: 'bg-choice-3/35',
  },
  // 黄色の上は白い字が読めないので、濃い字にする
  {
    panel: 'bg-choice-4 text-choice-4-foreground',
    badge: 'bg-background/15',
    badgeMuted: 'bg-choice-4 text-choice-4-foreground',
    // 明るい黄色は、ほかと同じ35%で重ねると上の muted-foreground が 4.5:1 に届かない（test/contrast.test.ts）
    bar: 'bg-choice-4/20',
  },
] as const;
