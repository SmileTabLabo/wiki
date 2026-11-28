export const LIMITS: {
  bodyBytes: number;
  directiveBlocks: number;
  wikiLinks: number;
  footnotes: number;
  categoriesAndParents: number;
  aliases: number;
  marking: number;
  statusMapRows: number;
  lineLength: number;
  yamlNodes: number;
  yamlDepth: number;
};
export const STATUS_MAP_VALUES: Set<string>;
export function checkBodyLimits(body: string): string[];
export function checkFrontMatterLimits(data: Record<string, any>): string[];
export function checkYamlShape(value: unknown): string[];
