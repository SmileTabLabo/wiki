import { randomBytes } from 'node:crypto';

/**
 * システム生成要素の目印（W-10 / D8）。
 * 描画側が作る要素には data-stl-sys="<ビルドごとの乱数>" を付ける。
 * サニタイズでは、この値が一致する要素だけにシステム用 class と id を残し、
 * 属性自体は出力から取り除く（値が漏れると偽装に使えるため）。
 */
export const SYS_NONCE: string = randomBytes(8).toString('hex');

export const sysAttr = ` data-stl-sys="${SYS_NONCE}"`;
