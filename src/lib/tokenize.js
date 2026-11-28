/**
 * 全文検索の分かち書き（W-18、決定 D2）。
 * NFKC 化して小文字にし、CJK の連なりは bigram、英数字の連なりは単語にする。
 * Intl.Segmenter は使わない。
 */
const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const WORD_RE = /[a-z0-9]/;

export function tokenize(text) {
  const s = String(text ?? '').normalize('NFKC').toLowerCase();
  const tokens = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (CJK_RE.test(ch)) {
      let j = i + 1;
      while (j < s.length && CJK_RE.test(s[j])) j++;
      const run = s.slice(i, j);
      if (run.length === 1) {
        tokens.push(run);
      } else {
        for (let k = 0; k + 1 < run.length; k++) tokens.push(run.slice(k, k + 2));
      }
      i = j;
    } else if (WORD_RE.test(ch)) {
      let j = i + 1;
      while (j < s.length && WORD_RE.test(s[j])) j++;
      tokens.push(s.slice(i, j));
      i = j;
    } else {
      i++;
    }
  }
  return tokens;
}

/** 文書の term frequency Map */
export function termFrequencies(text) {
  const tf = new Map();
  for (const t of tokenize(text)) tf.set(t, (tf.get(t) ?? 0) + 1);
  return tf;
}
