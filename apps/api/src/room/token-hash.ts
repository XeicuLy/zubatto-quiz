/** 再接続用の秘密の SHA-256。DO は秘密そのものを持たず、これだけを保存して比べる */
export const hashToken = (token: string): Promise<ArrayBuffer> =>
  crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
