export function distMetres(lat1: number, lon1: number, lat2: number, lon2: number): number;
export function normalisePhone(raw: string | null | undefined): string | null;
export function normalisePostcode(raw: string | null | undefined): string | null;
export function cleanNameTokens(name: string | null | undefined): Set<string>;
export function namesSimilar(a: string | null | undefined, b: string | null | undefined): boolean;

export interface MatchableRow {
  id?: string;
  name?: string | null;
  lat: number;
  lon: number;
  phone?: string | null;
  postcode?: string | null;
  selections?: string[];
  extra_sources?: string[];
  [key: string]: unknown;
}

export function findDuplicateMatch<T extends MatchableRow>(
  candidate: MatchableRow,
  nearby: readonly T[],
  options?: { radiusM?: number; parkMode?: boolean },
): T | null;

export function mergeEnrichment<T extends MatchableRow>(
  target: T,
  incoming: Record<string, unknown>,
  sourceTag?: string,
): T;
