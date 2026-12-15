import { describe, expect, it } from "vitest";
import {
  classifyDogFriendlyText,
  extractVisibleText,
  findSubpageCandidates,
  isBotChallengeHtml,
} from "../scripts/lib/website-dog-check.mjs";

describe("extractVisibleText", () => {
  it("extracts meta descriptions, JSON-LD descriptions, and strips scripts/styles", () => {
    const html = `
      <html>
        <head>
          <meta name="description" content="A dog-friendly neighbourhood café in Hackney." />
          <script type="application/ld+json">{"@type":"CafeOrCoffeeShop","description":"Water bowls and treats ready."}</script>
          <style>.hidden { display: none; }</style>
          <script>console.log("dog-friendly ignored script");</script>
        </head>
        <body><h1>Welcome</h1><p>Open daily 8am–5pm.</p></body>
      </html>
    `;
    const text = extractVisibleText(html);
    expect(text).toContain("dog-friendly neighbourhood café in Hackney");
    expect(text).toContain("Water bowls and treats ready");
    expect(text).toContain("Open daily 8am–5pm");
    expect(text).not.toContain("ignored script");
    expect(text).not.toContain("display: none");
  });
});

describe("findSubpageCandidates", () => {
  it("ranks dog/faq subpages ahead of generic links and stays same-origin", () => {
    const html = `
      <a href="https://instagram.com/pub">Instagram</a>
      <a href="/menu.pdf">Menu PDF</a>
      <a href="/about">About us</a>
      <a href="/faqs">FAQs</a>
      <a href="/dog-policy">Dogs &amp; Families</a>
    `;
    const links = findSubpageCandidates(html, "https://thepub.co.uk/");
    expect(links).toEqual([
      "https://thepub.co.uk/dog-policy",
      "https://thepub.co.uk/faqs",
    ]);
  });
});

describe("classifyDogFriendlyText", () => {
  it("matches explicit positive dog-friendly phrases and extracts amenities", () => {
    const res = classifyDogFriendlyText(
      "Come visit our cosy taproom! Dogs are warmly welcome inside and we keep fresh water bowls and free dog treats by the bar.",
      "Camden Ale House",
    );
    expect(res.matched).toBe(true);
    if (res.matched) {
      expect(res.dogPolicy).toBe("inside");
      expect(res.dogWater).toBe("yes");
      expect(res.dogTreats).toBe("yes");
      expect(res.snippet).toContain("Dogs are warmly welcome inside");
    }
  });

  it("classifies garden/terrace-only rules accurately as outside", () => {
    const res = classifyDogFriendlyText(
      "Well-behaved dogs are welcome in our sunny beer garden and patio courtyard.",
      "The Crown",
    );
    expect(res.matched).toBe(true);
    if (res.matched) {
      expect(res.dogPolicy).toBe("outside");
    }
  });

  it("handles restaurant-excluded + garden-allowed honestly as outside", () => {
    const res = classifyDogFriendlyText(
      "No dogs in the dining room, however well-behaved dogs are welcome on our outdoor terrace.",
      "Riverside Bistro",
    );
    expect(res.matched).toBe(true);
    if (res.matched) {
      expect(res.dogPolicy).toBe("outside");
    }
  });

  it("rejects negative policies including assistance-dogs-only", () => {
    expect(
      classifyDogFriendlyText("Sorry, no dogs allowed except assistance dogs only.", "Bistro").matched,
    ).toBe(false);
    expect(
      classifyDogFriendlyText("We love animals, however we are not dog-friendly due to an open kitchen.", "Cafe").matched,
    ).toBe(false);
    expect(
      classifyDogFriendlyText("Guide dogs only inside the premises.", "Tea Room").matched,
    ).toBe(false);
  });

  it("ignores pub names and hot-dog menu items so they never false-positive", () => {
    expect(
      classifyDogFriendlyText("Welcome to The Dog & Duck! Serving artisan hot dogs and craft beers.", "The Dog & Duck").matched,
    ).toBe(false);
    expect(
      classifyDogFriendlyText("Welcome to BrewDog Soho! Try our spicy chili dog tonight.", "BrewDog Soho").matched,
    ).toBe(false);
  });

  it("ignores unanswered FAQ questions and classifies assistance-indoor / pet-outdoor as outside", () => {
    expect(
      classifyDogFriendlyText("Are you dog friendly? Unfortunately we only allow assistance dogs.", "TGI Fridays").matched,
    ).toBe(false);

    const faqPos = classifyDogFriendlyText(
      "Are your pubs dog-friendly? Yes, well-behaved dogs are welcome in our bar area.",
      "Urban Pub",
    );
    expect(faqPos.matched).toBe(true);
    if (faqPos.matched) {
      expect(faqPos.snippet).not.toContain("Are your pubs");
      expect(faqPos.dogPolicy).toBe("inside");
    }

    const wildwood = classifyDogFriendlyText(
      "Guide and support dogs are always welcome inside our restaurants. While other dogs cannot join us indoors, they are more than welcome in our outdoor seating area.",
      "Wildwood",
    );
    expect(wildwood.matched).toBe(true);
    if (wildwood.matched) {
      expect(wildwood.dogPolicy).toBe("outside");
    }
  });

  it("detects chain-wide claims and dog menus", () => {
    const res = classifyDogFriendlyText(
      "Every pub in our family is dog-friendly, with a special doggy menu and water bowls.",
      "Hearty Pubs",
    );
    expect(res.matched).toBe(true);
    if (res.matched) {
      expect(res.chainWide).toBe(true);
      expect(res.dogMenu).toBe("yes");
      expect(res.dogWater).toBe("yes");
    }
  });
});

describe("isBotChallengeHtml", () => {
  it("flags Cloudflare challenge pages", () => {
    expect(isBotChallengeHtml("<title>Just a moment...</title>")).toBe(true);
    expect(isBotChallengeHtml("<html><body><h1>The Crown Pub</h1></body></html>")).toBe(false);
  });
});
