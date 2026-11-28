export declare function resolveRedirects(
  pages: Iterable<string> | Set<string>,
  redirects: Record<string, string>,
): { resolved: Map<string, string>; errors: string[] };
