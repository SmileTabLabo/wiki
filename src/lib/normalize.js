/**
 * 検索用の文字列正規化（W-12/W-17/W-18 で共有）。
 * NFKC 化し、小文字化し、空白・ハイフン・中黒・アンダースコアを取り除く。
 */
export function normalizeText(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\-・_]+/g, '');
}

/** シャードキー: 正規化した文字列の先頭2文字（1文字ならその1文字） */
export function shardKey(normalized) {
  return normalized.slice(0, 2);
}

/** 登録位置（語頭と、英字の直後から始まる数字列の先頭）の正規化済み文字列内での位置 */
function registrationPositions(normalized) {
  const positions = [0];
  const re = /\d+/g;
  let m;
  while ((m = re.exec(normalized)) !== null) {
    if (m.index > 0 && /[a-z]/.test(normalized[m.index - 1])) positions.push(m.index);
  }
  return positions;
}

/**
 * 構造化候補の登録キー（N-15 / M-6）。値ごとに、空白で区切った語の先頭と、
 * 英字の直後から数字の連なりが始まる位置について、先頭2文字と3文字の
 * 両方を登録する。3文字キーでシャードの偏りを均し（「10」「x1」のような
 * 2文字キーへの集中を避ける）、2文字キーは短い問い合わせのために残す。
 * 例: "ASUS ZenPad" → {as, asu, ze, zen}、"MT8176" → {mt, mt8, 81, 817}、
 *     "Z581KL" → {z5, z58, 58, 581}
 * 数字だけの語や漢字の直後の数字列は登録しない（語頭のキーと重なり、
 * 数字のシャードに全件が集まってしまうため）。
 */
export function registrationKeys(value) {
  const keys = new Set();
  for (const word of String(value ?? '').split(/\s+/)) {
    const n = normalizeText(word);
    if (!n) continue;
    for (const pos of registrationPositions(n)) {
      const rest = n.slice(pos);
      keys.add(rest.slice(0, 2));
      keys.add(rest.slice(0, 3));
    }
  }
  return keys;
}

/**
 * 問い合わせ側のキー（M-6）。登録キーと同じ位置について、語が3文字以上なら
 * 3文字キーだけ、2文字なら2文字キーだけを返す。長い問い合わせでは
 * 小さいシャードだけを取りに行き、初回取得を軽くする。
 */
export function queryKeys(value) {
  const keys = new Set();
  for (const word of String(value ?? '').split(/\s+/)) {
    const n = normalizeText(word);
    if (!n) continue;
    for (const pos of registrationPositions(n)) {
      const rest = n.slice(pos);
      keys.add(rest.length >= 3 ? rest.slice(0, 3) : rest.slice(0, 2));
    }
  }
  return keys;
}
