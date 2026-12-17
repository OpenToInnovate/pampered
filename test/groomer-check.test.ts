import { describe, expect, it } from "vitest";
import { classifyGroomerText } from "../scripts/lib/groomer-check.mjs";

describe("classifyGroomerText", () => {
  it("confirms dog grooming salons and extracts a service snippet", () => {
    const res = classifyGroomerText(
      "Welcome to Bark & Brush in Soho. We offer full groom, puppy groom, bath and brush, and nail clipping for all breeds.",
      "Bark & Brush",
    );
    expect(res.matched).toBe(true);
    expect(res.reason).toBe("matched");
    expect(res.services).toContain("full-groom");
    expect(res.services).toContain("bath-brush");
    expect(res.snippet).toContain("full groom");
  });

  it("rejects parked domains and permanently closed businesses", () => {
    const parked = classifyGroomerText("This domain has expired or is for sale on GoDaddy.", "Posh Paws");
    expect(parked.matched).toBe(false);
    expect(parked.reason).toBe("parked-or-closed");

    const closed = classifyGroomerText(
      "Thank you for your custom over the years. Our dog grooming salon has now closed permanently.",
      "Old Groomers",
    );
    expect(closed.matched).toBe(false);
    expect(closed.reason).toBe("parked-or-closed");
  });

  it("rejects human-only hair salons with no dog/pet context", () => {
    const human = classifyGroomerText(
      "London hairdresser offering balayage, highlights, keratin smoothing, and manicure packages.",
      "Studio Hair",
    );
    expect(human.matched).toBe(false);
    expect(human.reason).toBe("human-salon");
  });
});
