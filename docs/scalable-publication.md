# 小規模のWikiから同じ公開手順で伸ばす

正本はGitのMarkdownと、内容ハッシュで固定した参照画像。記事のslug、公開URL、名称・型番／別名の検索方法を、配信先の都合で変えない。生成物は記事、転送、公開検索を1コミットでまとめ、画像は台帳の中で公開方法を分ける。編集Workerと互換用の検索ミラーは公開記事の閲覧経路には入れない。

## 公開する版を一つにする

1. ビルド時に参照画像を検証する。台帳にない画像が記事にあれば、本番用ビルドを止める。画像を調べるためだけに16個のリポジトリを取得しない。
2. キャッシュに戻す `dist` とは別に、公開するコピーを作る。そこに索引をバージョン付きのパスへ入れる。記事の索引参照先は公開コピーだけで書き換えるため、版の番号が変わっても記事描画キャッシュを全件破棄しない。
3. 本文・索引・配布画像のハッシュ、ファイル数、最大ファイルサイズ、転送ルール数を成果物の台帳に記録。配信直前に、保存後のファイルを読み直して照合する。超過ならアップロード前に止め、以前の公開版を維持する。
4. 既存の編集Worker向けには従来のURLでも読みモデルを更新する。編集ミラーはGit上の現在の本文を参照するもので、公開記事の索引とは独立。編集ミラーの更新に失敗した回は公開更新を進めない。公開検索は必ず自分の版の索引を読む。
5. 旧いHTMLを長く開いているタブで対象の索引版がなくなった場合は、利用不能を示し、現行版の再読込を促す。別の版の索引を黙って混ぜない。

## 配信先の切替条件

- 既定はCloudflare Pages。20,000ファイル、25 MiB/ファイル等の無料枠を事前検査する。
- GitHub Pagesへの切替は手動設定。GitHubで公開元をActionsにして、リポジトリ変数 `WIKI_PUBLISH_TARGET=github-pages`、`WIKI_SITE_ORIGIN`、`WIKI_SITE_BASE` を指定する。1 GBの公開上限を検査し、現行サイトのURL、10分の配備枠、月間転送量を確認する。変数を設定しただけで別ドメインを自動移管しない。
- R2は超過課金があるため、無料運用の公開経路では自動選択しない。Cloudflareのプロジェクト増設で上限を回避する方式も採用しない。
- 50万記事相当は静的HTMLを小分けに詰めるモードでローカル検証できる。本番で使う場合は、記事の安定URL、検索エンジンからの閲覧、静的な入口、動的リクエストとCPUの上限を合わせて検証する。動的配信や課金サービスには自動で切り替えない。

## ローカルから確認

```sh
npm ci
npm test
node --test tests/publication-regression.test.mjs
WIKI_SEARCH_BUNDLED=1 WIKI_REQUIRE_MEDIA=1 WIKI_BUNDLE_MEDIA=1 npm run build
mkdir -p .release/out
cp -a dist .release/dist
cp -a out/search .release/out/search
WIKI_SEARCH_BUNDLED=1 node scripts/deploy/cli.mjs --dir .release/dist --search-dir .release/out/search --prepare-only --manifest .release/release-manifest.json
WIKI_SEARCH_BUNDLED=1 node scripts/deploy/cli.mjs --dir .release/dist --search-dir .release/out/search --verify-only --manifest .release/release-manifest.json
node scripts/pack-preview.mjs .release/dist .release/preview
node --max-old-space-size=128 scripts/measure-pack.mjs
```

50,060記事の既存合成試験は記事185.6 MiB＋索引117.3 MiB。今回の50万件の詰め込み試験は合成HTMLのみで、実サイトの性能や本番無料枠での連続運用は証明しない。

- [Cloudflare Pagesの上限](https://developers.cloudflare.com/pages/platform/limits/)
- [Cloudflare Workersの上限](https://developers.cloudflare.com/workers/platform/limits/)
- [GitHub Pagesの上限](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)
- [既存の規模計測](measurements.md)
