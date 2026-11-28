/**
 * 1ページあたりの入力の上限（W-04）。
 * 巨大入力で描画や索引が二乗時間になることを防ぐ（NS-2）。
 * このモジュールは依存のない純粋な ESM とし、編集側とも共有する（W-29）。
 */

export const LIMITS = {
  /** 本文の最大バイト数（UTF-8） */
  bodyBytes: 1024 * 1024,
  /** 専用記法ブロック（::: で始まる行）の最大数 */
  directiveBlocks: 500,
  /** [[ ]] リンクの最大数 */
  wikiLinks: 2000,
  /** 脚注（定義＋参照）の最大数 */
  footnotes: 500,
  /** categories + parents の最大数 */
  categoriesAndParents: 50,
  /** aliases の最大数 */
  aliases: 50,
  /** marking の最大数 */
  marking: 50,
  /** status_map の最大行数 */
  statusMapRows: 200,
  /** 1行の最大文字数 */
  lineLength: 10000,
  /** front matter の YAML ノード数の上限 */
  yamlNodes: 10000,
  /** front matter の YAML の深さの上限 */
  yamlDepth: 32,
};

/** status_map に許す値 */
export const STATUS_MAP_VALUES = new Set(['ok', 'partial', 'ng', '']);

function asList(v) {
  if (v === undefined || v === null || v === '') return [];
  return Array.isArray(v) ? v : [v];
}

/**
 * 本文テキストに対する上限検査。
 * @param {string} body
 * @returns {string[]} 問題の一覧（空なら合格）
 */
export function checkBodyLimits(body) {
  const problems = [];
  const text = String(body ?? '');
  if (Buffer.byteLength(text, 'utf8') > LIMITS.bodyBytes) {
    problems.push(`本文が ${LIMITS.bodyBytes} バイトを超えています`);
  }
  const lines = text.split('\n');
  let directives = 0;
  for (const line of lines) {
    if (line.length > LIMITS.lineLength) {
      problems.push(`1行が ${LIMITS.lineLength} 文字を超えています`);
      break;
    }
    if (/^:::\S/.test(line)) directives++;
  }
  if (directives > LIMITS.directiveBlocks) {
    problems.push(`専用記法ブロックが ${LIMITS.directiveBlocks} 個を超えています`);
  }
  const links = (text.match(/\[\[/g) ?? []).length;
  if (links > LIMITS.wikiLinks) {
    problems.push(`[[ ]] が ${LIMITS.wikiLinks} 個を超えています`);
  }
  const footnotes = (text.match(/\[\^/g) ?? []).length;
  if (footnotes > LIMITS.footnotes) {
    problems.push(`脚注が ${LIMITS.footnotes} 個を超えています`);
  }
  return problems;
}

/**
 * front matter（解析済みオブジェクト）に対する上限検査。
 * @param {Record<string, any>} data
 * @returns {string[]} 問題の一覧（空なら合格）
 */
export function checkFrontMatterLimits(data) {
  const problems = [];
  const d = data ?? {};
  const cats = asList(d.categories).length + asList(d.parents).length;
  if (cats > LIMITS.categoriesAndParents) {
    problems.push(`categories と parents の合計が ${LIMITS.categoriesAndParents} 個を超えています`);
  }
  if (asList(d.aliases).length > LIMITS.aliases) {
    problems.push(`aliases が ${LIMITS.aliases} 個を超えています`);
  }
  if (asList(d.marking).length > LIMITS.marking) {
    problems.push(`marking が ${LIMITS.marking} 個を超えています`);
  }
  if (d.status_map !== undefined && d.status_map !== null) {
    if (typeof d.status_map !== 'object' || Array.isArray(d.status_map)) {
      problems.push('status_map はマッピングでなければなりません');
    } else {
      const entries = Object.entries(d.status_map);
      if (entries.length > LIMITS.statusMapRows) {
        problems.push(`status_map が ${LIMITS.statusMapRows} 行を超えています`);
      }
      for (const [k, v] of entries) {
        if (!STATUS_MAP_VALUES.has(String(v ?? ''))) {
          problems.push(`status_map の値が不正です: ${k}: ${String(v)}（ok / partial / ng / 空文字のみ）`);
        }
      }
    }
  }
  return problems;
}

/** YAML のノード数と深さを数え、上限を超えたら問題を返す */
export function checkYamlShape(value) {
  const problems = [];
  let nodes = 0;
  const walk = (v, depth) => {
    if (problems.length) return;
    nodes++;
    if (nodes > LIMITS.yamlNodes) {
      problems.push(`front matter のノード数が ${LIMITS.yamlNodes} を超えています`);
      return;
    }
    if (depth > LIMITS.yamlDepth) {
      problems.push(`front matter の深さが ${LIMITS.yamlDepth} を超えています`);
      return;
    }
    if (Array.isArray(v)) for (const item of v) walk(item, depth + 1);
    else if (v && typeof v === 'object') for (const item of Object.values(v)) walk(item, depth + 1);
  };
  walk(value, 0);
  return problems;
}
