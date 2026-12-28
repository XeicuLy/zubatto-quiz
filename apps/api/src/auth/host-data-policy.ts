// ホストについて D1 に何を保存するかの規則。アプリが使わない個人情報（本名・email・アバター・トークン・IP など）は持たない（ADR 0016）。
// ログインの hook（create-auth.ts）と、既にある行の書き換え（scripts/scrub-host-data.ts）の両方がここから値を引き、行の形をそろえる

/** 合成の email のドメイン。.invalid は届かないことが決まっているトップレベルドメイン（RFC 6761） */
const SYNTHETIC_EMAIL_DOMAIN = 'users.zubakui.invalid';

/** GitHub の ID から作る email。Better Auth は user.email に NOT NULL UNIQUE を求めるので、本物の代わりに入れる */
// scripts/scrub-host-data.ts は syntheticEmail('') を後ろの部分として使う。`<ID><後ろの部分>` の形を変えるときは、そちらも見る
export const syntheticEmail = (githubUserId: string) => `${githubUserId}@${SYNTHETIC_EMAIL_DOMAIN}`;

/** GitHub のプロフィールから、user の行に入れる値を作る（github の mapProfileToUser） */
// Better Auth は既定の値（本名・本物の email・アバター）の上にこの値を重ねるので、4つとも必ず書く。
// image は型が null を受けないので undefined にする。キーがあれば既定のアバターを上書きし、D1 には NULL が入る。
// emailVerified を false にすると、email の一致でほかのアカウントと結ばれるのも止まる。
// id は、Better Auth の型では string だが、GitHub の応答では number なので、どちらも受ける
export const hostUserFromGithub = (profile: { id: string | number; login: string }) => ({
  name: profile.login,
  email: syntheticEmail(String(profile.id)),
  emailVerified: false,
  image: undefined,
});

/** account の行で空にする列。GitHub のトークンは使わないので持たない（scope は2回目のログインでは Better Auth が渡さない） */
export const EMPTIED_ACCOUNT_FIELDS = {
  accessToken: null,
  refreshToken: null,
  idToken: null,
  scope: null,
} as const;

/** session の行で空にする列。ログインしたときの IP と User-Agent は使わないので持たない */
export const EMPTIED_SESSION_FIELDS = {
  ipAddress: null,
  userAgent: null,
} as const;
