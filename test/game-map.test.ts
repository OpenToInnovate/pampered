import { describe, expect, it } from "vitest";
import { CLUSTER_SIZE, PIN_HEIGHT, PIN_WIDTH, clusterBadgeSvg, gamePinSvg } from "../src/map/game-pins";
import {
  INTERCHANGE_BADGE_W,
  SINGLE_BADGE_W,
  interchangeSvg,
  railIconSvg,
  roundelSvg,
  stationNetworks,
} from "../src/map/tube";

describe("game-pins", () => {
  it("renders a sticker-bordered drop-pin containing the selection colour and glyph", () => {
    const svg = gamePinSvg("#21768B", "fork");
    expect(svg).toContain(`viewBox="0 0 ${PIN_WIDTH} ${PIN_HEIGHT}"`);
    expect(svg).toContain('fill="#21768B"');
    expect(svg).toContain("<ellipse");
    expect(svg).not.toContain("#FFD23F");
  });

  it("adds a golden perk star when starred and a golden aura/crown when selected", () => {
    const starred = gamePinSvg("#1D7A5E", "paw", { starred: true });
    expect(starred).toContain('fill="#FFD23F"');

    const selected = gamePinSvg("#1D7A5E", "paw", { selected: true });
    expect(selected).toContain('stroke="#FFD23F"');
    expect(selected).toContain('fill="#FFD23F"');
  });

  it("renders Creature Comforts light-purple themed pin with plum outline and glyph", () => {
    const cc = gamePinSvg("#E8D5FF", "cross", {
      iconColour: "#4A1D7A",
      outlineColour: "#4A1D7A",
      starred: true,
    });
    expect(cc).toContain('fill="#E8D5FF"');
    expect(cc).toContain('stroke="#4A1D7A"');
    expect(cc).toContain('fill="#FFD23F"');
  });

  it("falls back safely on invalid hex colours or unknown icons", () => {
    const svg = gamePinSvg("not-a-colour", "nonexistent");
    expect(svg).toContain('fill="#21768B"');
    expect(svg).toContain("<svg");
  });

  it("renders distinct comic cluster medallions for sm, md, and lg tiers", () => {
    const sm = clusterBadgeSvg("sm");
    const md = clusterBadgeSvg("md");
    const lg = clusterBadgeSvg("lg");
    expect(sm).toContain(`viewBox="0 0 ${CLUSTER_SIZE} ${CLUSTER_SIZE}"`);
    expect(sm).toContain("#FF8A34");
    expect(md).toContain("#F25449");
    expect(lg).toContain("#8247E5");
  });
});

describe("realistic London transit emblems", () => {
  it("draws two-tone TfL roundels with corporate blue bars and network names", () => {
    const tube = roundelSvg("tube");
    expect(tube).toContain(`width="${SINGLE_BADGE_W}"`);
    expect(tube).toContain("#DC241F");
    expect(tube).toContain("#0019A8");
    expect(tube).toContain("UNDERGROUND");

    const overground = roundelSvg("overground");
    expect(overground).toContain("#EF7B10");
    expect(overground).toContain("#0019A8");
    expect(overground).toContain("OVERGROUND");

    const elizabeth = roundelSvg("elizabeth");
    expect(elizabeth).toContain("#6950A1");
    expect(elizabeth).toContain("#0019A8");
    expect(elizabeth).toContain("ELIZABETH");

    const dlr = roundelSvg("dlr");
    expect(dlr).toContain("#00AFAD");
    expect(dlr).toContain("#0019A8");
    expect(dlr).toContain("DLR");
  });

  it("draws the National Rail red plaque with white interlocking double-arrow", () => {
    const nr = railIconSvg();
    expect(nr).toContain("#DC241F");
    expect(nr).toContain("M-11 -13 L6 -5 L-6 5 L11 13");
  });

  it("deduplicates station networks and pairs true multi-network interchanges", () => {
    expect(
      stationNetworks({
        lines: ["bakerloo", "circle", "hammersmith-city", "jubilee", "metropolitan"],
        primary: "bakerloo",
      }),
    ).toEqual(["tube"]);

    expect(
      stationNetworks({
        lines: ["central", "jubilee", "elizabeth"],
        primary: "central",
      }),
    ).toEqual(["tube", "elizabeth"]);

    expect(
      stationNetworks({
        lines: ["central", "northern", "dlr"],
        primary: "central",
      }),
    ).toEqual(["tube", "dlr"]);

    const capsule = interchangeSvg(["tube", "elizabeth"]);
    expect(capsule).toContain(`width="${INTERCHANGE_BADGE_W}"`);
    expect(capsule).toContain("#DC241F");
    expect(capsule).toContain("#6950A1");
  });
});
