# SmileTabLabo Wiki（公開側フロントエンド）

Astro による静的サイト。仕様の正本は上位の `EDITOR_SPEC.md`（特に6章コンテンツモデル・12章デザイン）。

## 起動方法

```sh
npm install
npm run dev     # 開発サーバー
npm run build   # astro build + node scripts/build-search.mjs（分かち書き全文検索索引を生成）
npm run preview # ビルド結果のプレビュー
node scripts/verify-search.mjs  # 全文検索索引の検証（ビルド後）
```

## 構成

```
content/<collection>/<slug>.md   コンテンツ正本（device, component, maker, series,
                                 category, software, technique, analysis, project,
                                 glossary, page）。Astro content collections は使わず、
                                 src/lib/content.ts が gray-matter で自前パースする
public/images/                   画像置き場（サンプル: z581kl/board.svg）
data/redirects.yaml              改名・別名の転送表（旧 slug: 新 slug）
data/ban.yaml                    ban リスト（編集側用データ。公開側では未使用）
data/protected.yaml              保護ページ一覧（編集側用データ。公開側では未使用）
data/templates/*.yaml            テンプレート定義 {id, name, collection, groups, body_headings}
src/lib/content.ts               読み込み、カテゴリ辿り、逆引き、転送表
src/lib/render.ts                Markdown 変換（marked）＋専用記法・脚注・[[slug]]・<llm>＋サニタイズ
src/lib/sanitize.ts              制限付き HTML サニタイザ（sanitize-html、仕様6章）
src/lib/gitlog.ts                ビルド時の git 履歴読み取り（最近の更新・最終更新。失敗時は updated へフォールバック）
src/lib/infobox.ts               frontmatter → Infobox / project の動作状況表
src/layouts/BaseLayout.astro     ヘッダー・左カラム（メニュー＋目次）・タブ・右ツール列
src/pages/[slug].astro           全ページ＋転送ページ生成
src/pages/index.astro            トップ（カテゴリ入口・最近のページ）
src/pages/recent.astro           最近の更新一覧（git 履歴ベース、50件）
src/pages/search.astro           全文検索ページ（PagefindUI、?q= で初期検索）
scripts/build-search.mjs         Pagefind 日本語分かち書き索引化（Node API）
scripts/verify-search.mjs        全文検索の検証スクリプト
src/pages/search-index.json.ts   構造化検索索引 → dist/search-index.json
src/styles/global.css            MediaWiki 風デザイン（仕様12章の数値基準）
```

## 実装済みの描画機能

- frontmatter から Infobox を自動生成。関連項目（SoC・製造元等）は参照先ページへのリンクにし、名称は参照先 frontmatter から引く。
- 専用記法: `:::warning` / `:::note` / `:::verify{状態}` / `:::collapse{タイトル}` / `:::sources`（行末 `<llm>` は「LLM」小ラベル化）。
- 表セル内の `{{ok}}` `{{partial}}` `{{ng}}` `{{unknown}}` を動作状態バッジ化。
- 脚注 `[^1]`、内部リンク `[[slug]]`（存在しない slug は赤リンク）。
- H2 直下の `<llm>` がある節へ ambox 風告知を挿入し、タグは除去。
- カテゴリページ: 子カテゴリ＋所属ページ（子孫カテゴリ経由含む）を自動生成。未作成カテゴリは一覧だけの自動ページを出す。
- メーカー/シリーズ/部品等へ逆引き一覧（直接＋2段辿り）を本文末尾に自動生成。
- project: frontmatter の `status_map` から動作状況表を自動生成（行は実在する機能だけ。空欄=未確認、凡例付き）。
- 転送: `data/redirects.yaml` から meta refresh の転送ページを生成。
- 検索: 構造化索引 `dist/search-index.json`＋ヘッダー即時候補（Enter で /search/?q= へ遷移）。全文検索は /search/ の PagefindUI で全ページから使える。
- 全文検索の索引は、ビルド時に本文を日本語分かち書き（Intl.Segmenter）してから Pagefind で索引化する方式（scripts/build-search.mjs）。複合語クエリ向けに原文形も併せて索引する。検証は scripts/verify-search.mjs。
- 制限付き HTML のサニタイズ（仕様6章）: src/lib/sanitize.ts が marked 出力に適用される。許可タグ・class 許可リスト・https/内部リンクのみ許可、on*・style 属性除去、script/style/iframe/form は中身ごと除去。
- 最近の更新: ビルド時に git 履歴から生成（トップページの「最近のページ」と /recent/ の一覧50件、各記事の「最終更新」も git 優先）。git が使えない環境では frontmatter の `updated` へフォールバックする。
- サンプル画像: public/images/z581kl/board.svg（Z581KL 基板模式図）を z581kl ページの画像節から参照。
- スマホ（<720px）: Infobox 全幅、H2 節の開閉（Minerva 風。localStorage に開節を記憶、アンカー指定節は開く、リード節は常時表示）。

## 未実装事項

- 編集システム（/admin、GitHub OAuth、保存フロー、検証、履歴・差し戻し UI）は対象外。/admin は編集側リポジトリで提供され、同ドメインの /admin に配置される。タブやヘッダーの「編集」「履歴」リンクはその /admin 配下へのリンクである。
