# 配信

## 配信先の切り替え

`site.config.mjs` の環境変数で切り替える:

| 環境変数 | 既定値 | 意味 |
|---|---|---|
| `SITE_ORIGIN` | `https://smiletablabo.pages.dev` | 公開オリジン |
| `SITE_BASE` | `/` | ベースパス |
| `SEARCH_ORIGIN` | `https://stl-search.pages.dev` | 検索プロジェクトのオリジン |
| `EDITOR_ORIGIN` | （空＝同一オリジン） | 編集バックエンドのオリジン |
| `DEPLOY_TARGET` | `cloudflare-pages` | `cloudflare-pages` / `github-pages` / `r2` |
| `R2_PUBLIC_BASE` | （空） | R2 の公開ベース URL |
| `GITHUB_REPO` / `GITHUB_BRANCH` | `SmileTabLabo/wiki` / `master` | 履歴リンク用 |

## アダプタ（scripts/deploy/）

- 共通の入口は `scripts/deploy/index.mjs`。`prepare(dir, target)` が
  ビルド成果物を配信先の形式に合わせ、`deploy` がアップロードする。
- cloudflare-pages: 本体と公開検索を同じ成果物に入れて `wrangler pages deploy` で公開する。
  `out/search` の別プロジェクトは編集用互換ミラー。プロジェクト名は `deploy.config.json`。
- github-pages: 転送を meta refresh の HTML に変換し、`.nojekyll` を置き、
  `_headers` / `_redirects` を除く。CSP は BaseLayout が meta http-equiv で出す。
  アップロード自体はワークフロー側の actions が行う。
- r2: S3 互換 API へ差分同期する（SigV4 署名は自前実装、ETag=md5 で比較）。
  接続情報は環境変数 `R2_ENDPOINT` / `R2_BUCKET` / `R2_ACCESS_KEY_ID` /
  `R2_SECRET_ACCESS_KEY`。

## ワークフロー

- `publish.yml`: master への push でビルド→配信。concurrency は
  `publish` グループで直列化（cancel-in-progress: false）。
  ビルドジョブは秘密情報を持たず、配信ジョブ（environment: production）だけが
  `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` を使う。
  成果物は artifact 経由で渡し、配信ジョブは成果物の中身を実行しない。
- 夜間（03:00 JSTを指定。実行時刻はGitHubのキューで遅れ得る）の照合では、差分ビルドと
  全ビルドを比較する。不一致時は全ビルドをキャッシュへ保存し、ワークフローで通知する。
  夜間照合自体は配信しない。
- `ci.yml`: テストと `npm run build -- --check`（検証ビルド）。
- `measure.yml`: 手動実行の規模計測。

## 初回セットアップで必要な手作業

コード側は実装済みで、残りはアカウント側の作成・払い出しのみ:

1. メディアリポジトリ `wiki-media-0` 〜 `wiki-media-f`（公開）を
   SmileTabLabo 組織に作り、GitHub App のインストール対象に加える。
2. Pages プロジェクト `stl-search`（と検証用 `stl-staging` / `stl-search-staging`）を作る。
3. 本体 `stl` プロジェクトを Git 連携から直接アップロード方式へ切り替える。
4. GitHub environment `production` に Pages 用 API トークンを登録する。
5. 検証用に R2 バケットと GitHub Pages 検証用リポジトリを用意する。
6. 20MB 超ファイル用の R2 バケットと公開 URL の方式を決める。

公開前検査と無料枠での切替は [拡張設計](scalable-publication.md) を参照。
GitHub Pagesの切替はリポジトリ変数による明示設定だけで行い、上限超過時に自動移行しない。
