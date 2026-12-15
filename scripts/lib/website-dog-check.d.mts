export function extractVisibleText(html: string): string;
export function findSubpageCandidates(html: string, baseUrl: string): string[];
export function isBotChallengeHtml(html: string): boolean;

export type DogWebsiteVerdict =
  | {
      matched: true;
      dogPolicy: "yes" | "inside" | "outside";
      snippet: string;
      dogWater: "yes" | null;
      dogTreats: "yes" | null;
      dogMenu: "yes" | null;
      chainWide: boolean;
    }
  | {
      matched: false;
      reason: "empty" | "negative-policy" | "no-match";
    };

export function classifyDogFriendlyText(text: string, venueName?: string): DogWebsiteVerdict;
