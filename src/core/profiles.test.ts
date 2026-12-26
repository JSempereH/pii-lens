import { BUILTIN_PROFILES, applyLeave, parseProfile, profileFile, type Profile } from "./profiles";
import { reviewKey } from "./review";
import type { Span } from "./types";

const span = (start: number, end: number, extra: Partial<Span> = {}): Span => ({
  start,
  end,
  type: "ORG",
  detector: "model",
  score: 0.8,
  status: "pending",
  ...extra,
});

describe("profiles", () => {
  const own: Profile = {
    ...BUILTIN_PROFILES.publish,
    name: "Town council",
    terms: [{ text: "Maria Sanchez", type: "PERSON" }],
    allow: ["+34 900 000 000"],
  };

  it("comes back from its file, with the lists only when asked for", () => {
    const back = parseProfile(profileFile(own, true));
    expect(back).toEqual({
      name: own.name,
      config: own.config,
      leave: own.leave,
      terms: own.terms,
      allow: own.allow,
    });
    const without = profileFile(own, false);
    expect(without).not.toMatch(/Maria|900 000/);
    expect(parseProfile(without).terms).toBeUndefined();
  });

  it("refuses a file that would mask something else than it says", () => {
    const good = JSON.parse(profileFile(own, false)) as Record<string, unknown>;
    const bad = [
      "not json",
      "[]",
      JSON.stringify({ ...good, schema: "other" }),
      JSON.stringify({ ...good, leave: ["EVERYTHING"] }),
      JSON.stringify({ ...good, config: { PERSON: { kind: "nothing" } } }),
      JSON.stringify({ ...good, config: { PERSON: { kind: "asterisk", keepLast: 2, char: "a" } } }),
      JSON.stringify({ ...good, terms: [{ text: 1 }] }),
    ];
    for (const file of bad) expect(() => parseProfile(file), file).toThrow();
  });

  it("masks a type the file does not mention", () => {
    const good = JSON.parse(profileFile(own, false)) as Record<string, unknown>;
    expect(parseProfile(JSON.stringify({ ...good, config: {} })).config.IBAN).toEqual({
      kind: "tag",
    });
  });

  it("leaves a type readable except values a person confirmed or added", () => {
    const text = "Alfa Beta Gamma";
    const spans = [
      span(0, 4),
      span(5, 9),
      span(10, 15, { detector: "user" }),
      span(0, 4, { type: "PERSON" }),
    ];
    const confirmed = new Set([reviewKey(text, span(5, 9))]);
    expect(applyLeave(text, spans, new Set(["ORG"]), confirmed).map((s) => s.status)).toEqual([
      "rejected",
      "pending",
      "pending",
      "pending",
    ]);
  });
});
