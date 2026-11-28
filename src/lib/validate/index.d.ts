export declare const RULES: {
  slugPattern: string;
  reservedSlugs: string[];
  limits: Record<string, number>;
  statusMapValues: string[];
  allowedTags: string[];
  dropWithContent: string[];
  userClasses: Record<string, string[]>;
  systemClasses: string[];
  mediaPathPattern: string;
};
export declare function checkSlug(slug: unknown): string | null;
export declare function checkFrontMatter(data: unknown): string[];
export declare function checkBody(body: unknown): string[];
