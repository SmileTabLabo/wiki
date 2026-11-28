export const COLLECTIONS: string[];
export const YAML_OPTIONS: Record<string, unknown>;
export class LoadError extends Error {
  errors: string[];
  constructor(errors: string[]);
}
export interface LoadedPage {
  slug: string;
  collection: string;
  data: Record<string, any>;
  body: string;
  virtual?: boolean;
  path: string | null;
}
export function splitFrontMatter(
  raw: string,
  errors: string[],
  label: string,
): { fm: string | null; body: string; fmLine: number } | null;
export function parseFrontMatter(
  fm: string | null,
  errors: string[],
  label: string,
  fmLine?: number,
): Record<string, any> | undefined;
export function parseYamlText(src: string, label?: string): any;
export function loadContent(contentDir: string): LoadedPage[];
export function createLoader(contentDir: string): {
  loadPages(): LoadedPage[];
  invalidate(): void;
};
