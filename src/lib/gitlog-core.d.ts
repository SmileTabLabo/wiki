export interface GitChange {
  status: string;
  path: string;
}
export interface GitCommit {
  hash: string;
  time: number;
  author: string;
  subject: string;
  coAuthors: string[];
  changes: GitChange[];
}
export interface GitHistory {
  head: string | null;
  /** 対象範囲の全コミット数 */
  count: number;
  /** 新しい順。保持窓（RECENT_LIMIT 件＋境界調整）だけ */
  commits: GitCommit[];
  files: Record<string, { time: number; hash: string; subject: string }>;
  shallow?: boolean;
  unavailable?: boolean;
}
export declare const RECENT_LIMIT: number;
export declare const RECENT_ALIGN: number;
export declare function recentWindowSize(count: number): number;
export declare function parseGitLog(text: string): GitCommit[];
export declare function slugFromContentPath(p: string): { collection: string; slug: string } | null;
export declare function collectHistory(opts: {
  cwd: string;
  contentDir?: string;
  cacheFile?: string;
  env?: NodeJS.ProcessEnv;
}): GitHistory;
