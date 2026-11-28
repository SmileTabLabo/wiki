export declare function fnv1a(str: string): number;
export declare function planShardCount(totalBytes: number, targetBytes?: number, min?: number, max?: number): number;
export declare function shardOf(key: string, count: number): number;
export declare function scoreResults(
  postingsList: { term: string; postings: Record<string, number> }[],
  totalDocs: number,
): { slug: string; score: number }[];
