/** 描画1回分の文脈（W-09）。marked の拡張と renderer が共有する */
export interface RenderContext {
  warnings: Set<string>;
  toc: { depth: number; text: string; id: string }[];
  links: string[];
  footnoteDefs: Map<string, string>;
  footnoteOrder: string[];
  headingIds: Set<string>;
  warn(msg: string): void;
  claimHeadingId(base: string): string;
}

export function createRenderContext(reservedIds: string[] = []): RenderContext {
  const headingIds = new Set<string>(reservedIds);
  return {
    warnings: new Set<string>(),
    toc: [],
    links: [],
    footnoteDefs: new Map(),
    footnoteOrder: [],
    headingIds,
    warn(msg: string) {
      this.warnings.add(msg);
    },
    claimHeadingId(base: string) {
      const root = base || 'section';
      if (!headingIds.has(root)) {
        headingIds.add(root);
        return root;
      }
      for (let n = 2; ; n++) {
        const cand = `${root}-${n}`;
        if (!headingIds.has(cand)) {
          headingIds.add(cand);
          return cand;
        }
      }
    },
  };
}

export function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** レンダリング済みインライン HTML からタグを除いたテキスト（目次用） */
export function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}
