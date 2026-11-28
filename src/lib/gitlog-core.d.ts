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
  commits: GitCommit[];
  files: Record<string, { time: number; hash: string; subject: string }>;
  shallow?: boolean;
  unavailable?: boolean;
}
export declare function parseGitLog(text: string): GitCommit[];
export declare function collectHistory(opts: {
  cwd: string;
  cacheFile?: string;
  env?: NodeJS.ProcessEnv;
}): GitHistory;
