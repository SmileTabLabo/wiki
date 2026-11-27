# SmileTabLabo Wiki（公開側フロントエンド）

Astro による静的サイト。仕様の正本は上位の `EDITOR_SPEC.md`（特に6章コンテンツモデル・12章デザイン）。

## 起動方法

```sh
npm install
npm run dev     # 開発サーバー
npm run build   # astro build + pagefind --site dist（全文検索索引を生成）
npm run preview # ビルド結果のプレビュー
```

## 構成

```
content/<collection>/<slug>.md   コンテンツ正本（device, component, maker, series,
                                 category, software, technique, analysis, project,
                                 glossary, page）。Astro content collections は使わず、
                                 src/lib/content.ts が gray-matter で自前パースする
public/images/                   画像置き場
data/redirects.yaml              改名・別名の転送表（旧 slug: 新 slug）
data/ban.yaml                    ban リスト（編集側用データ。公開側では未使用）
data/protected.yaml              保護ページ一覧（編集側用データ。公開側では未使用）
data/templates/*.yaml            テンプレート定義 {id, name, collection, groups, body_headings}
src/lib/content.ts               読み込み、カテゴリ辿り、逆引き、転送表
src/lib/render.ts                Markdown 変換（marked）＋専用記法・脚注・[[slug]]・<llm>
src/lib/infobox.ts               frontmatter → Infobox / project の動作状況表
src/layouts/BaseLayout.astro     ヘッダー・左カラム（メニュー＋目次）・タブ・右ツール列
src/pages/[slug].astro           全ページ＋転送ページ生成
src/pages/index.astro            トップ（カテゴリ入口・最近のページ・全文検索 UI）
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
- 検索: 構造化索引 `dist/search-index.json`＋ヘッダー即時候補。全文検索は pagefind（トップページに Pagefind UI）。
- スマホ（<720px）: Infobox 全幅、H2 節の開閉（Minerva 風。localStorage に開節を記憶、アンカー指定節は開く、リード節は常時表示）。

## 未実装事項

- 編集システム（/admin、GitHub OAuth、保存フロー、検証、履歴・差し戻し UI）は対象外。タブやヘッダーの「編集」「履歴」リンクは /admin 配下へのプレースホルダ。
- 全文検索 UI はトップページのみ（ヘッダー検索は構造化索引の候補表示のみで、全文検索への遷移は未実装）。
- pagefind の日本語検索は、Node から検索 API 相当で「タブレット」「分解」「シリアルコンソール」「ブートローダー」等が該当ページにヒットすることを確認済み（事前の分かち書きなしで実用範囲）。ただし複合語の切り方によっては無関係なページも混ざるため、精度が問題になったらビルド時に分かち書きしてから索引化する方式へ切り替える。
- 画像のサンプルは未配置（public/images/ は空）。
- 制限付き HTML のサニタイズ（rehype-sanitize 相当）は未実装。本文 Markdown 内の生 HTML は marked の既定動作に依存する。
- 最近の更新は frontmatter の `updated` 日付順（仕様の git 履歴生成は未実装）。
