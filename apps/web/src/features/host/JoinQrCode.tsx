import { encode } from 'uqr';

import { qrPathOf } from './qr-path';

/** QR の規格が求める、まわりの余白のマスの数 */
// 余白も viewBox のマスに含めるので、大きさを変えてもマスとの比が保たれる
const QUIET_ZONE = 4;

/** 参加用 URL の QR コード。投影した画面を、スマホのカメラで読めるようにする */
// 誤り訂正は、投影の反射やぼけを考えて M 以上にする。boostEcc は、マスの数が同じまま入るなら Q・H に上げる。
// 強制カラーモードでも、明るい地に暗いマスのまま描く。
// 大きさは幅（vw）と高さ（vh）の小さいほうで決める。幅だけだと、横に長い画面で高さがはみ出す
export function JoinQrCode({ url }: { url: string }) {
  const { size, data } = encode(url, { ecc: 'M', boostEcc: true, border: QUIET_ZONE });

  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label="参加用 URL の QR コード"
      className="size-[clamp(12rem,min(21vw,36vh),28rem)] shrink-0 rounded-chip bg-primary text-primary-foreground forced-color-adjust-none"
    >
      {/* crispEdges にしないと、隣り合う四角の境目がにじんで細い線が出ることがある */}
      <path fill="currentColor" shapeRendering="crispEdges" d={qrPathOf(data)} />
    </svg>
  );
}
