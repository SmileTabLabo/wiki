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

/**
 * 構造化候補の登録キー（N-15）。値ごとに、空白で区切った語の先頭2文字と、
 * 英字の直後から数字の連なりが始まる位置の2文字を登録する。
 * 例: "ASUS ZenPad" → {as, ze}、"MT8176" → {mt, 81}、"Z581KL" → {z5, 58}
 * 数字だけの語や漢字の直後の数字列は登録しない（語頭のキーと重なり、
 * 数字のシャードに全件が集まってしまうため）。
 */
export function registrationKeys(value) {
  const keys = new Set();
  for (const word of String(value ?? '').split(/\s+/)) {
    const n = normalizeText(word);
    if (!n) continue;
    keys.add(shardKey(n));
    const re = /\d+/g;
    let m;
    while ((m = re.exec(n)) !== null) {
      if (m.index > 0 && /[a-z]/.test(n[m.index - 1])) keys.add(shardKey(n.slice(m.index)));
    }
  }
  return keys;
}
