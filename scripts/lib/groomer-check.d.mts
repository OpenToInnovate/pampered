export interface GroomerCheckResult {
  matched: boolean;
  reason: string;
  services: string[];
  snippet: string | null;
}

export function extractVisibleText(html: string): string;
export function isBotChallengeHtml(html: string): boolean;
export function classifyGroomerText(text: string, venueName?: string): GroomerCheckResult;
