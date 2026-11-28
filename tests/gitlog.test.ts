import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore JS モジュール
import { collectHistory, collectRedirectTimes, parseGitLog, recentWindowSize, RECENT_LIMIT } from '../src/lib/gitlog-core.js';

let repo: string;
const cacheFile = () => path.join(repo, 'cache.json');

function git(args: string[], env: Record<string, string> = {}) {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf-8', env: { ...process.env, ...env } });
}
function commit(msg: string, date: string, extra: string[] = []) {
  git(['add', '-A']);
  git(
    ['-c', 'user.name=yuma shimizu', '-c', 'user.email=46545607+mouseos@users.noreply.github.com',
      'commit', '-q', '-m', msg, ...extra],
    { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  );
}

beforeAll(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-git-'));
  git(['init', '-q', '.']);
  fs.mkdirSync(path.join(repo, 'content/device'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'content/device/テスト機.md'), '---\nname: テスト機\n---\n本文\n');
  commit('初回追加', '2026-11-01T10:00:00+09:00', ['-m', 'Co-authored-by: Editor Taro <taro@example.com>']);
  fs.appendFileSync(path.join(repo, 'content/device/テスト機.md'), '追記\n');
  commit('更新', '2026-11-02T10:00:00+09:00');
  fs.rmSync(path.join(repo, 'content/device/テスト機.md'));
  commit('削除', '2026-11-03T10:00:00+09:00');
});

afterAll(() => {
  fs.rmSync(repo, { recursive: true, force: true });
});

describe('collectHistory', () => {
  it('日本語ファイル名・削除・Co-authored-by を読み取る', () => {
    const h = collectHistory({ cwd: repo, cacheFile: cacheFile(), env: {} });
    expect(h.commits).toHaveLength(3);
    expect(h.commits[0].subject).toBe('削除');
    expect(h.commits[0].changes[0].status).toBe('D');
    expect(h.commits[2].coAuthors[0]).toContain('Editor Taro');
    expect(h.files['content/device/テスト機.md'].hash).toBe(h.commits[0].hash);
    // 日時は unix 秒（2026-11-03 10:00 +09:00）
    expect(h.commits[0].time).toBe(Math.floor(Date.parse('2026-11-03T10:00:00+09:00') / 1000));
  });

  it('増分収集でも同じ結果になる', () => {
    const h1 = collectHistory({ cwd: repo, cacheFile: cacheFile(), env: {} });
    fs.writeFileSync(path.join(repo, 'content/device/b.md'), 'x\n');
    commit('b を追加', '2026-11-04T10:00:00+09:00');
    const h2 = collectHistory({ cwd: repo, cacheFile: cacheFile(), env: {} });
    expect(h2.commits).toHaveLength(4);
    expect(h2.commits[0].subject).toBe('b を追加');
    expect(h2.commits.slice(1).map((c: any) => c.hash)).toEqual(h1.commits.map((c: any) => c.hash));
  });
});

describe('collectRedirectTimes（M-8）', () => {
  let repo2: string;
  const t = (iso: string) => Math.floor(Date.parse(iso) / 1000);
  function git2(args: string[], env: Record<string, string> = {}) {
    return execFileSync('git', args, { cwd: repo2, encoding: 'utf-8', env: { ...process.env, ...env } });
  }
  function commit2(msg: string, date: string) {
    git2(['add', '-A']);
    git2(
      ['-c', 'user.name=yuma shimizu', '-c', 'user.email=46545607+mouseos@users.noreply.github.com', 'commit', '-q', '-m', msg],
      { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    );
  }
  const file = () => path.join(repo2, 'data/redirects.yaml');
  const cache = () => path.join(repo2, 'rt-cache.json');

  beforeAll(() => {
    repo2 = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-git-rt-'));
    git2(['init', '-q', '.']);
    fs.mkdirSync(path.join(repo2, 'data'), { recursive: true });
    fs.writeFileSync(file(), 'old-a: page-a\n');
    commit2('転送 old-a を追加', '2026-11-01T10:00:00+09:00');
    fs.writeFileSync(file(), 'old-a: page-a\nold-b: page-b\n');
    commit2('転送 old-b を追加', '2026-11-05T10:00:00+09:00');
    fs.writeFileSync(file(), 'old-a: page-c\nold-b: page-b\n');
    commit2('old-a の転送先を変更', '2026-11-10T10:00:00+09:00');
  });

  afterAll(() => {
    fs.rmSync(repo2, { recursive: true, force: true });
  });

  it('項目ごとの初出（転送先変更は変更時点）の日時が取れる', () => {
    const times = collectRedirectTimes({ cwd: repo2, file: file(), cacheFile: cache() });
    expect(times).not.toBeNull();
    expect(times!.get('old-b')).toBe(t('2026-11-05T10:00:00+09:00'));
    expect(times!.get('old-a')).toBe(t('2026-11-10T10:00:00+09:00'));
  });

  it('キャッシュが効き、同じ結果が返る', () => {
    const times = collectRedirectTimes({ cwd: repo2, file: file(), cacheFile: cache() });
    expect(times!.get('old-b')).toBe(t('2026-11-05T10:00:00+09:00'));
    expect(fs.existsSync(cache())).toBe(true);
  });

  it('新しい転送を足すと、その項目だけ新しい日時になる', () => {
    fs.writeFileSync(file(), 'old-a: page-c\nold-b: page-b\nold-c: page-a\n');
    commit2('転送 old-c を追加', '2026-11-15T10:00:00+09:00');
    const times = collectRedirectTimes({ cwd: repo2, file: file(), cacheFile: cache() });
    expect(times!.get('old-c')).toBe(t('2026-11-15T10:00:00+09:00'));
    expect(times!.get('old-b')).toBe(t('2026-11-05T10:00:00+09:00'));
    expect(times!.get('old-a')).toBe(t('2026-11-10T10:00:00+09:00'));
  });

  it('差分の引き継ぎでも全走査と同じ結果になる（Q-2）', () => {
    // キャッシュがある状態で、転送先の変更と新規追加を含むコミットを足す
    fs.writeFileSync(file(), 'old-a: page-c\nold-b: page-d\nold-c: page-a\nold-d: page-b\n');
    commit2('old-b の転送先変更と old-d を追加', '2026-11-20T10:00:00+09:00');
    const times = collectRedirectTimes({ cwd: repo2, file: file(), cacheFile: cache() });
    expect(times!.get('old-d')).toBe(t('2026-11-20T10:00:00+09:00'));
    expect(times!.get('old-b')).toBe(t('2026-11-20T10:00:00+09:00'));
    expect(times!.get('old-a')).toBe(t('2026-11-10T10:00:00+09:00'));
    expect(times!.get('old-c')).toBe(t('2026-11-15T10:00:00+09:00'));
    // キャッシュを消して全走査した結果と一致する
    fs.rmSync(cache());
    const full = collectRedirectTimes({ cwd: repo2, file: file(), cacheFile: cache() });
    expect(Object.fromEntries(full!)).toEqual(Object.fromEntries(times!));
    // 変更なしの再呼び出しはキャッシュから同じ結果を返す
    const again = collectRedirectTimes({ cwd: repo2, file: file(), cacheFile: cache() });
    expect(Object.fromEntries(again!)).toEqual(Object.fromEntries(times!));
  });
});

describe('parseGitLog', () => {
  it('空入力は空配列', () => {
    expect(parseGitLog('')).toEqual([]);
  });
});

describe('保持窓（N-3）', () => {
  it('上限以下で、切り捨て件数が50件境界にそろう', () => {
    expect(recentWindowSize(0)).toBe(0);
    expect(recentWindowSize(300)).toBe(300);
    expect(recentWindowSize(1000)).toBe(1000);
    // 切り捨てる件数（count - 窓）が 50 の倍数になるので、古い側の境界が動かない
    expect((1030 - recentWindowSize(1030)) % 50).toBe(0);
    expect((1051 - recentWindowSize(1051)) % 50).toBe(0);
    expect((99999 - recentWindowSize(99999)) % 50).toBe(0);
    expect(recentWindowSize(99999)).toBeGreaterThanOrEqual(RECENT_LIMIT);
    expect(recentWindowSize(99999)).toBeLessThanOrEqual(RECENT_LIMIT + 49);
    expect(recentWindowSize(1200)).toBe(1000);
  });

  it('履歴が上限を超えても保持は窓までで、files は全履歴ぶん残る', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stl-gitlog-big-'));
    fs.mkdirSync(path.join(dir, 'content/device'), { recursive: true });
    execFileSync('git', ['init', '-q', '-b', 'master'], { cwd: dir });
    const chunks: string[] = [];
    let mark = 0;
    const blob = (text: string) => {
      mark++;
      chunks.push(`blob\nmark :${mark}\ndata ${Buffer.byteLength(text)}\n${text}\n`);
      return mark;
    };
    const commit = (ts: number, msg: string, b: number) => {
      mark++;
      chunks.push(
        `commit refs/heads/master\nmark :${mark}\nauthor A <a@example.com> ${ts} +0000\ncommitter A <a@example.com> ${ts} +0000\ndata ${Buffer.byteLength(msg)}\n${msg}\nM 100644 :${b} content/device/a.md\n`,
      );
    };
    commit(1700000000, 'c0\n', blob('v0\n'));
    for (let i = 1; i < 1200; i++) commit(1700000000 + i * 60, `c${i}\n`, blob(`v${i}\n`));
    chunks.push('done\n');
    execFileSync('git', ['fast-import', '--quiet', '--done'], { cwd: dir, input: chunks.join('') });
    const h = collectHistory({ cwd: dir, env: {} });
    expect(h.count).toBe(1200);
    expect(h.commits.length).toBe(recentWindowSize(1200));
    expect(h.commits.length).toBeLessThanOrEqual(RECENT_LIMIT);
    expect(h.commits[0].subject).toBe('c1199');
    expect(h.files['content/device/a.md']).toBeTruthy();
    fs.rmSync(dir, { recursive: true, force: true });
  }, 60000);
});
