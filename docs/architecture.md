# アーキテクチャ

## 全体像

```
正本 (GitHub)
  SmileTabLabo/wiki            コンテンツ・コード・設定（このリポジトリ）
  SmileTabLabo/stl-wiki-backend 編集バックエンド（非公開）
  SmileTabLabo/wiki-media-<0..f> メディア実体（sha256 の先頭1桁で分割）

編集
  編集 Worker（/admin）: GitHub App 経由で wiki リポジトリへコミット

ビルド (GitHub Actions)
  scripts/build.mjs: 検証 → 指紋計算 → 差分だけ Astro 描画 → 索引生成 → 配信アダプタ

配信
  本体 Pages プロジェクト (stl): ビルド済み HTML のみ
  検索 Pages プロジェクト (stl-search): 読みモデルと検索索引（out/search/）
  画像・ファイル: メディアリポジトリから jsDelivr（初出コミットで固定）
  20MB 超: R2 または raw 直リンク（data/files.yaml の台帳）
```

## ビルド

- 入力の検証は読み込み時（`src/lib/load.js`）に集約する。front matter は yaml の
  core スキーマで読み、エイリアス・重複キー・マージキーを禁止する。
  slug の形式・予約語・重複、本文と front matter の上限（`src/lib/limits.js`）、
  転送表の連鎖・ループ・衝突もここで弾く。不正があればビルドは失敗する。
- ページ同士の関係は `src/lib/graph.ts` の索引（Map）経由でのみ参照する。
  関連は `src/lib/relation-fields.js` の項目だけから作り、値が slug 形式の
  ときだけリンクにする。
- 描画は marked の拡張で全て処理する（前処理・プレースホルダ置換はしない）。
  コードブロック内は変換対象にならない。ページの HTML は Infobox・自動生成節まで
  まとめてから最後に1回だけサニタイズする（`src/lib/sanitize.ts`）。
- 差分ビルド: ページごとに「依存する入力の指紋」（自ページの内容、リンク先・関連先の
  名称と存在、逆引き集合、カテゴリ所属、最終更新コミット、メディア解決結果）を持ち、
  変わったページだけを Astro に描画させる。コード版（src/ 一式のハッシュ）や
  サイト設定が変わったら全ビルドする。夜間に全ビルドと照合して指紋の漏れを検出する
  （publish ワークフローの schedule 実行）。

## 規模の天井と判断ポイント

- 本体 Pages（無料）の上限は 20,000 ファイル/プロジェクト。HTML は概ね
  1ページ1ファイル＋ページ分け分で、実効上限は約19,500ページ。
- 検索索引は別プロジェクトに分離済みで、ファイル数はほぼ一定（シャード方式）。
  画像はリポジトリ分割＋jsDelivr で本体のファイル数に数えない。
- 約15,000ページ時点で HTML の置き場を決める必要がある:
  - H1: Pages 有料化（上限100,000ファイル）
  - H2: GitHub Pages へ移行（ファイル数上限なし、容量1GB が先に効く）
  - H3: コレクション単位で Pages プロジェクトを分割
  - H4: Pages Functions フォールバック
  配信先は `site.config.mjs` の `DEPLOY_TARGET` と URL 生成関数で切り替えられるため、
  移行は設定変更とアダプタ側の作業で済む。
- 計測結果は [measurements.md](measurements.md)。

## セキュリティ境界

- 公開側は静的ファイルのみ。CSP は `_headers`（Cloudflare）または meta（GitHub Pages）で
  `default-src 'none'` を基調とし、script/style は同一オリジンの外部ファイルだけを許可する。
  生成物にインライン script/style がないことは `scripts/check-inline.mjs` で検査する。
- 本文由来の HTML はサニタイズを通る。システム用 class・id は目印
  （ビルドごとのランダム値）がある要素だけに残し、利用者が偽装できない。
- 編集セッションは /admin（別アプリ）側にあり、公開側は資格情報を持たない。
