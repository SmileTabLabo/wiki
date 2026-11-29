# 読みモデルと検索索引の形式

`scripts/build-index.mjs` が `out/search/` へ生成し、検索 Pages プロジェクト
（`stl-search.pages.dev`）へそのまま載せる。生成は決定的で、同じ入力からは
同じ内容（manifest の generatedAt を除く）が出る。

## 共通

- JSON は整形しない（1行）。
- クライアントは最初に `manifest.json` を取り、`hash` を各ファイルの
  クエリ `?h=<hash>` に付けてキャッシュを切り替える。
- シャードキー（names/、idx/、backlinks/、redirects/）は
  「正規化した文字列の先頭2文字」。s/ だけは登録キーの集合（下記）。
  正規化は `src/lib/normalize.js`:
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
  "stopTerms": ["<よく出る語>", "..."]
}
```

ファイルごとのハッシュ表は `files.json`（`{ "<相対パス>": "<sha256>" }`）に
分けてある（M-6）。クライアントが最初に取る manifest.json を小さく保ち、
ページ移動のたびの再取得を軽くするため。ファイル単位の照合に使うとき
だけ `files.json` を取る。`files.json` 自体が上限を超える場合は、他の
シャードと同じく `{"split": N}` ＋ `files.<番号>.json` に分割される。

## s/<シャード>.json — 構造化検索の候補

配列の配列。1要素が1ページ:

```
[slug, 名称, 型番, 別名[], マーキング[], カテゴリslug[], コレクション, カテゴリ名[]]
```

登録キーは `src/lib/normalize.js` の `registrationKeys`:
名称・型番・別名・マーキング・カテゴリ名のそれぞれについて、
空白で区切った語ごとの先頭と、英字の直後から数字の連なりが
始まる位置の、それぞれ2文字と3文字の両方を登録する。
これにより「MT8176」を「8176」から、「ASUS ZenPad」を「zenpad」から
引ける（N-15）。3文字キーも登録するのは、2文字だけだと人気の接頭辞
（`10` や `x1` 等）に候補が集中し、初回取得が重くなるため（M-6）。
ページは、その全キーのシャードに現れる。
ヘッダーの即時候補（`src/scripts/suggest.ts`）が使い、問い合わせ側は
`queryKeys`（3文字以上の語は3文字キー、2文字の語は2文字キー）で
シャードを並列に取る。

s/、names/、idx/、backlinks/、redirects/、catmembers/、x/、t/、d/ の
シャードが 180KB を超える場合は分割される（W-17）。本体ファイルは
`{"split": N}` になり、中身は `<名前>.0.json` 〜 `<名前>.<N-1>.json` に
入る（配列は要素の分割、オブジェクトは項目の分割）。読む側は本体が
この形なら分割分を全て読んで結合する。
t/ は、1語ぶんの転置リストだけで上限を超える場合に、その語の投稿
リスト自体を割って複数の分割ファイルに同じキーを出す。読む側は
キーごとに投稿を結合すること。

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
                              "parents": ["..."], "children": ["..."] } }
}
```

## catmembers/<シャード>.json — カテゴリの所属一覧

`{ "<カテゴリslug>": ["<所属ページslug>", "..."] }`。
シャードはカテゴリ slug の先頭2文字。所属は全ページ分になるため
catgraph.json とは分け、大きい場合は他シャードと同じく分割される。

## backlinks/<シャード>.json — 逆引き

`{ "<対象slug>": ["<参照元slug>", "..."] }`。関連項目と本文 `[[ ]]` の両方を含む。
本文リンクの抽出は描画側と共通の `src/lib/graph-core.js` を使い、
コードブロック（フェンス・インライン）の中の `[[ ]]` は数えない（N-20）。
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
- `d/`: 文書メタ。`{ "<slug>": ["<タイトル>", "<抜粋300文字>", "<種別>"] }`（3要素目は UI再設計で追加した種別。読み側は欠けていても動く）。
  シャード番号は `fnv1a(slug) % docShards`。

検索は AND + tf-idf（idf = log(1 + 文書数/df)）。実装は
`src/lib/search-core.js` の `scoreResults` を索引生成とクライアントで共有する。
問い合わせの語数は上限16（`capTerms`、N-16）。

索引の元本文は、ビルド済み HTML の `<article>` の中身だけを使う
（ヘッダーやメニューなどの共通文字列は索引に入らない、N-6）。
出力は差分方式で、変わったファイルだけを書き換える（N-7）。

文書の5割超に出る語は「よく出る語」として通常の転置リスト（t/）に入れず、
`manifest.json` の `stopTerms` に列挙する（計画 R-12、基準は M-3 で
2割から5割へ変更）。転置リスト自体は捨てず、語ごとの専用ファイル
`x/<fnv1a(語) の16進>.json`（`{ "<語>": { "<slug>": <tf> } }`）に保持する。
保持するのは tf の上位 1,000 件まで（`manifest.json` の `stopTopK`、Q-1）。
同語だけの検索で表示するのは上位20件だけなので全件は要らず、全件保持
だと同語を含む全ページぶんの転送量が1回の検索で発生してしまう。
検索側は、他の語と組み合わせた問い合わせからは同語を外し（識別力が
低く結果を薄めるため）、同語だけで検索された場合に限り x/ を遅延取得
して検索する。これにより、テンプレート共通の見出し（概要・分解・
ファームウェア等）だけの検索も可能になる。

## _headers

検索プロジェクト用に同梱する:

```
Access-Control-Allow-Origin: <SITE_ORIGIN>
Cache-Control: public, max-age=60
X-Content-Type-Options: nosniff
```
