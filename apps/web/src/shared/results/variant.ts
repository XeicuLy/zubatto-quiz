/** 結果とランキングの部品の大きさ。projector は画面の幅で伸び、mobile は狭い列に固定の大きさで収める */
// mobile では、md: などの画面の幅で切り替わるクラスを使わない。PC で開いたときに、狭い列の中で効いてしまう
export type Variant = 'projector' | 'mobile';
