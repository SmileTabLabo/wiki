export const SLUG_RE: RegExp;
export const SLUG_MAX_LENGTH: number;
export const RESERVED_SLUGS: string[];
export function isValidSlug(slug: unknown): boolean;
export function isReservedSlug(slug: string): boolean;
export function slugProblem(slug: unknown): string | null;
export function filenameProblem(filename: unknown): string | null;
export function cleanText(value: unknown): string;
