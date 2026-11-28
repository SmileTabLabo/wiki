// レイアウト共通スクリプトの入口（W-12）。
// 条件付きで読み込むと Astro がインライン化する場合があるため、
// 1本にまとめて常に外部ファイルとして読み込む。
import { initSuggest } from './suggest';
import { initSections } from './sections';

function init() {
  initSuggest();
  if (document.body.dataset.article === '1') initSections();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
