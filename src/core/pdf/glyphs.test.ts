import { describe, expect, it } from "vitest";
import { matchGlyphs, readDrawnPage, type PageOps } from "./glyphs";
import { pictureArea } from "./images";

// Any distinct numbers do: the walker only compares them.
const NAMES = [
  "showText",
  "setFont",
  "save",
  "restore",
  "setCharSpacing",
  "setHScale",
  "transform",
  "setWordSpacing",
  "setLeading",
  "setTextRise",
  "beginText",
  "moveText",
  "setLeadingMoveText",
  "setTextMatrix",
  "nextLine",
  "setGState",
  "paintFormXObjectBegin",
  "paintFormXObjectEnd",
  "beginAnnotation",
  "endAnnotation",
  "paintImageXObject",
  "paintInlineImageXObject",
  "paintImageMaskXObject",
  "paintImageXObjectRepeat",
  "paintImageMaskXObjectRepeat",
  "paintImageMaskXObjectGroup",
  "paintInlineImageXObjectGroup",
] as const;
const OPS = Object.fromEntries(NAMES.map((n, i) => [n, i + 1])) as unknown as PageOps;
type Step = readonly [(typeof NAMES)[number], (readonly unknown[])?];

/** Every glyph is half an em wide. */
const glyphs = (s: string) =>
  Array.from(s, (unicode) => ({ unicode, width: 500, isSpace: unicode === " " }));
const draw = (steps: readonly Step[]) =>
  readDrawnPage(
    steps.map(([n]) => OPS[n]),
    steps.map(([, a]) => a ?? null),
    OPS,
    () => 0.001,
  );
const starts = (steps: readonly Step[]) =>
  draw(steps).units.map((u) => [Math.round(u.x0 * 100) / 100, Math.round(u.y0 * 100) / 100]);

describe("readDrawnPage", () => {
  it("follows kerning, spacing, scaling and rise", () => {
    expect(
      starts([
        ["beginText"],
        ["setFont", ["F", 10]],
        ["setCharSpacing", [1]],
        ["setWordSpacing", [2]],
        ["setHScale", [200]],
        ["setTextRise", [3]],
        ["moveText", [100, 50]],
        ["showText", [[...glyphs("a"), -500, ...glyphs("b c")]]],
      ]),
      // a: 5 + 1, kerning + 5 = 11; b: 5 + 1, space: 5 + 1 + 2 = 14 more. All doubled.
    ).toEqual([
      [100, 53],
      [122, 53],
      [150, 53],
    ]);
  });

  it("applies the text matrix, the current transform and form matrices, and restores them", () => {
    const show: Step = ["showText", [glyphs("a")]];
    expect(
      starts([
        ["setFont", ["F", 10]],
        ["save"],
        ["transform", [2, 0, 0, 2, 10, 0]],
        ["paintFormXObjectBegin", [new Float32Array([1, 0, 0, 1, 5, 5]), null]],
        ["beginText"],
        ["setTextMatrix", [new Float32Array([0, 1, -1, 0, 7, 0])]],
        show,
        show,
        ["paintFormXObjectEnd"],
        ["restore"],
        ["beginText"],
        ["setLeading", [12]],
        ["nextLine"],
        show,
      ]),
    ).toEqual([
      [34, 10],
      [34, 20],
      [0, -12],
    ]);
  });

  it("leaves annotations out and finds the pictures", () => {
    const page = draw([
      ["setFont", ["F", 10]],
      ["beginAnnotation", []],
      ["showText", [glyphs("no")]],
      ["paintImageXObject", ["x", 1, 1]],
      ["endAnnotation"],
      ["transform", [100, 0, 0, 50, 10, 20]],
      ["paintImageXObject", ["x", 1, 1]],
      ["paintImageMaskXObjectGroup", [[{ transform: [0.5, 0, 0, 0.5, 1, 0] }]]],
    ]);
    expect(page.text).toBe("");
    expect(page.images).toEqual([
      { x0: 10, y0: 20, x1: 110, y1: 70 },
      { x0: 110, y0: 20, x1: 160, y1: 45 },
    ]);
  });
});

describe("matchGlyphs", () => {
  const at = (x: number, y: number, s: string): Step[] => [
    ["beginText"],
    ["moveText", [x, y]],
    ["showText", [glyphs(s)]],
  ];
  const item = (str: string, x: number, y: number) => ({
    str,
    x,
    y,
    dx: 1,
    dy: 0,
    width: str.length * 5,
    height: 10,
  });

  it("places every character and measures the space to the neighbours", () => {
    const page = draw([
      ["setFont", ["F", 10]],
      ...at(10, 100, "to"),
      ...at(24, 100, "ab c"),
      ...at(50, 100, "on"),
    ]);
    const [m] = matchGlyphs(page, [item("ab c", 24, 100)]);
    expect(m).toEqual({ starts: [0, 5, 10, 15], ends: [5, 10, 15, 20], before: 4, after: 6 });
  });

  it("picks the right one of two equal strings, and gives up when none is there", () => {
    const page = draw([["setFont", ["F", 10]], ...at(10, 100, "ab"), ...at(10, 80, "ab")]);
    const out = matchGlyphs(page, [item("ab", 10, 80), item("ab", 10, 100), item("ab", 200, 100)]);
    expect(out.map((m) => m?.starts)).toEqual([[0, 5], [0, 5], undefined]);
  });
});

describe("pictureArea", () => {
  const view = [0, 0, 100, 100];
  const image = { x0: -20, y0: 10, x1: 80, y1: 90 };
  const unit = (y: number) => ({ x0: 10, y0: y, x1: 15, y1: y });

  it("asks for OCR of a large picture, clipped to the page, unless it is covered with text", () => {
    const drawn = { text: "a", units: [unit(20)], images: [image] };
    expect(pictureArea(3, drawn, view)).toEqual({ page: 3, x0: 0, y0: 10, x1: 80, y1: 90 });
    const units = Array.from({ length: 20 }, (_, i) => unit(20 + i));
    expect(pictureArea(3, { ...drawn, units }, view)).toBeNull();
  });

  it("ignores logos, and adds up the strips of a scan", () => {
    const strip = (y: number) => ({ x0: 0, y0: y, x1: 100, y1: y + 2 });
    const page = (images: (typeof image)[]) => ({ text: "", units: [], images });
    expect(pictureArea(0, page([strip(0)]), view)).toBeNull();
    expect(pictureArea(0, page([strip(0), strip(2), strip(4)]), view)).not.toBeNull();
    expect(pictureArea(0, page([]), view)).toBeNull();
  });
});
