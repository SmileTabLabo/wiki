# 読みモデルと検索索引の形式

`scripts/build-index.mjs` が `out/search/` へ生成し、検索 Pages プロジェクト
（`stl-search.pages.dev`）へそのまま載せる。生成は決定的で、同じ入力からは
同じ内容（manifest の generatedAt を除く）が出る。

## 共通

- JSON は整形しない（1行）。
- クライアントは最初に `manifest.json` を取り、`hash` を各ファイルの
  クエリ `?h=<hash>` に付けてキャッシュを切り替える。
- シャードキー（s/、names/、idx/、backlinks/、redirects/）は
  「正規化した文字列の先頭2文字」。正規化は `src/lib/normalize.js`:
  NFKC 化 → 小文字化 → 空白・ハイフン・中黒・アンダースコア除去。

## manifest.json

```json
{
  "version": 1,
  "sourceCommit": "<git HEAD の SHA>",
  "generatedAt": "<ISO日時>",
  "hash": "<全ファイルのハッシュ先頭16桁>",
  "docCount": 12345,
  "termShards": 64,
  "docShards": 64,
  "files": { "<相対パス>": "<sha256>" }
}
```

## s/<シャード>.json — 構造化検索の候補

配列の配列。1要素が1ページ:

```
[slug, 名称, 型番, 別名[], マーキング[], カテゴリslug[], コレクション]
```

ページは、名称・型番・別名・マーキングのそれぞれの正規化先頭2文字の
シャード全てに現れる。ヘッダーの即時候補（`src/scripts/suggest.ts`）が使う。

## names/<シャード>.json — 名称から slug

`{ "<正規化した名称・型番・別名・マーキング>": "<slug>" }`。
編集側の名前解決用。同名が衝突した場合は先勝ち。

## idx/<コレクション>/<シャード>.json — 読みモデル

ページの配列:

```json
[{ "slug": "...", "name": "...", "path": "content/device/x.md", "oid": "<git blob SHA>" }]
```

シャードは名称の正規化先頭2文字。oid は HEAD 時点の blob SHA で、
編集側が競合判定に使う。

## catgraph.json — カテゴリグラフ

```json
{
  "categories": { "<slug>": { "name": "...", "collection": "category",
                              "parents": ["..."], "children": ["..."] } },
  "directMembers": { "<カテゴリslug>": ["<所属ページslug>", "..."] }
}
```

## backlinks/<シャード>.json — 逆引き

`{ "<対象slug>": ["<参照元slug>", "..."] }`。関連項目と本文 `[[ ]]` の両方を含む。
シャードは対象 slug の先頭2文字。

## redirects/<シャード>.json — 転送

`{ "<旧slug>": "<最終転送先slug>" }`。連鎖は解決済み。
`_redirects` の上限（1,800件）を超えた分の受け皿で、404ページの
スクリプトが引く。シャードは旧 slug の先頭2文字。

## t/<番号>.json と d/<番号>.json — 全文検索

分かち書きは `src/lib/tokenize.js`: CJK の連なりは bigram、英数字は単語。

- `t/`: 転置索引。`{ "<語>": { "<slug>": <tf> } }`。
  シャード番号は `fnv1a(語) % termShards`（`src/lib/search-core.js`）。
  termShards は総量から決まる2の冪（最小64、1シャード約100KB 目標）。
- `d/`: 文書メタ。`{ "<slug>": ["<タイトル>", "<抜粋300文字>"] }`。
  シャード番号は `fnv1a(slug) % docShards`。

検索は AND + tf-idf（idf = log(1 + 文書数/df)）。実装は
`src/lib/search-core.js` の `scoreResults` を索引生成とクライアントで共有する。

## _headers

検索プロジェクト用に同梱する:

```
Access-Control-Allow-Origin: <SITE_ORIGIN>
Cache-Control: public, max-age=60
X-Content-Type-Options: nosniff
```
