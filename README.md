# SmileTabLabo Wiki（公開側フロントエンド）

Astro による静的サイト。仕様の正本は上位の `EDITOR_SPEC.md`（特に6章コンテンツモデル・12章デザイン）。
アーキテクチャの詳細は [docs/architecture.md](docs/architecture.md)、索引の形式は
[docs/read-model.md](docs/read-model.md)、メディアの扱いは [docs/media.md](docs/media.md)、
配信方法は [docs/deploy.md](docs/deploy.md)、規模計測は [docs/measurements.md](docs/measurements.md)、
無料枠での拡張と配信先の切り替えは [docs/scalable-publication.md](docs/scalable-publication.md)。

## 起動方法

```sh
npm install
npm run dev     # 開発サーバー
npm run build   # 差分ビルド（scripts/build.mjs）。初回やコード変更時は全ビルドになる
npm test        # 単体テスト（vitest）
npm run test:e2e # ブラウザテスト（playwright）
node scripts/build.mjs --check  # 検証だけの全ビルド（成果物・キャッシュを残さない）
node scripts/check-inline.mjs   # インライン script/style の検査
node scripts/check-links.mjs    # 内部リンクの実在検査
```

## 構成

```
content/<collection>/<slug>.md   コンテンツ正本（device, component, maker, series,
                                 category, software, technique, analysis, project,
                                 glossary, page）
data/redirects.yaml              改名・別名の転送表（旧 slug: 新 slug）
data/files.yaml                  20MB 超ファイル等の台帳（R2 / raw 直リンク）
data/ban.yaml / data/protected.yaml  編集側用データ（公開側では検証のみ）
data/templates/*.yaml            テンプレート定義（編集側と共有）
data/raw/<slug>/                 取り込み原文（編集側が保存、公開側は表示しない）
src/lib/load.js                  front matter の安全な読み込み（yaml core スキーマ）
src/lib/graph.ts                 ページ関係の索引（関連・カテゴリ・転送）
src/lib/render.ts                Markdown 変換（marked 拡張で専用記法・脚注・[[slug]]・<llm>）
src/lib/sanitize.ts              制限付き HTML サニタイザ（規則の正本は src/lib/validate/）
src/lib/infobox.ts               frontmatter → Infobox / project の動作状況表
src/lib/gitlog.ts                git 履歴（最終更新・最近の更新。増分キャッシュ付き）
src/lib/media.ts                 /m/<sha256>.<ext> → 配信 URL の解決
scripts/build.mjs                ビルド基盤（指紋による差分ビルド）
scripts/build-index.mjs          読みモデルと検索索引を out/search/ へ生成
scripts/media-manifest.mjs       承認済み画像の台帳を読み、公開対象を検証
scripts/deploy/                  配信アダプタ（cloudflare-pages / github-pages / r2）
```

メディア実体はこのリポジトリにはコミットしない。本文は `/m/<sha256>.<ext>` で参照し、
許可した小さいラスタ画像だけ同じ成果物に入れる。SVG等は引き続き別オリジンから配信する
（[docs/media.md](docs/media.md)）。

## 実装済みの描画機能

- frontmatter から Infobox を自動生成。関連項目は、値が slug 形式のときだけ参照先ページへのリンクにする。
- 専用記法: `:::warning` / `:::note` / `:::verify{状態}` / `:::collapse{タイトル}` / `:::sources`（行末 `<llm>` は「LLM」小ラベル化）。
- 表セル内の `{{ok}}` `{{partial}}` `{{ng}}` `{{unknown}}` を動作状態バッジ化。
- 脚注 `[^1]`（参照順に採番）、内部リンク `[[slug]]`（転送解決あり、存在しない slug は赤リンク）。
- H2 直下の `<llm>` がある節へ ambox 風告知を挿入し、タグは除去。それ以外の位置の `<llm>` も除去して警告する。
- カテゴリページ: 子カテゴリ＋所属ページを自動生成（200件ごとにページ分け、子孫込みの一覧は `/<slug>/all/`）。
- 逆引き一覧（直接＋2段辿り）を本文末尾に自動生成。
- project: frontmatter の `status_map` から動作状況表を自動生成（行は実在する機能だけ。空欄=未確認、凡例付き）。
- 転送: `data/redirects.yaml` を検証し（連鎖解決・ループ・衝突はビルドエラー）、`_redirects`（上限1,800件）と
  検索プロジェクト上のシャード＋404ページの JS フォールバックで処理する。
- 検索: 構造化候補（ヘッダー）と全文検索（/search/）は別プロジェクトの索引を使う
  （CJK bigram + tf-idf、[docs/read-model.md](docs/read-model.md)）。
- サニタイズ: ページ全体を最後に1回だけ通す。システム用 class は目印がある要素だけに残り、
  利用者の id には `u-` が付き、画像は `/m/` の論理パスだけが通る。
- 最近の更新: git 履歴からコミット単位で生成（50件ごとにページ分け）。各記事の「最終更新」も git 優先。
- スマホ（<720px）: Infobox 全幅、H2 節の開閉（Minerva 風。状態は保存せず、アンカー指定節は開く）。

## 編集システムについて

編集システム（/admin、GitHub OAuth、保存フロー）は別リポジトリ（編集バックエンド）で提供され、
同ドメインの /admin に配置される。タブやヘッダーの「編集」リンクはその /admin 配下へのリンク、
「履歴」リンクは GitHub 上のファイル履歴へのリンクである。
