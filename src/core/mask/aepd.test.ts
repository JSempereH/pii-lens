import { aepd, isIdentityDocument } from "./aepd";
import { DEFAULT_MASK_CONFIG, withStrategy } from "./config";
import { applyMask, REDACT_BAR } from "./operators";

describe("AEPD masking", () => {
  // The five examples of the AEPD's own document.
  it.each([
    ["12345678X", "***4567**"],
    ["L1234567X", "****4567*"],
    ["ABC123456", "*****3456"],
    ["XY12345678AB", "*****4567***"],
    ["ABCD123XY", "*****23XY"],
  ])("writes %s as %s", (value, expected) => {
    expect(aepd(value)).toBe(expected);
  });

  it("gives the same four digits however the number is written", () => {
    expect(aepd("12.345.678-X")).toBe("***4567**");
    expect(aepd("12345678 X")).toBe("***4567**");
  });

  it("shows nothing of a short number, where four characters would be most of it", () => {
    expect(aepd("1234567")).toBe("*******");
    expect(aepd("123")).toBe("***");
  });

  it("is only used on identity documents: everything else is hidden whole", () => {
    expect(["12345678Z", "x-1234567-l", "AAB123456"].every(isIdentityDocument)).toBe(true);
    expect(["281234567840", "1234 BCD", "123/2024", "A1B2C3D4E5F6"].some(isIdentityDocument)).toBe(
      false,
    );
    const text = "12345678Z 281234567840 a@b.co";
    const config = withStrategy(
      withStrategy(DEFAULT_MASK_CONFIG, "ID_NUMBER", { kind: "aepd" }),
      "EMAIL",
      { kind: "aepd" },
    );
    const span = (start: number, end: number, type: "ID_NUMBER" | "EMAIL") =>
      ({ start, end, type, detector: "rules", score: 1, status: "pending" }) as const;
    const { output } = applyMask(
      text,
      [span(0, 9, "ID_NUMBER"), span(10, 22, "ID_NUMBER"), span(23, 29, "EMAIL")],
      config,
    );
    expect(output).toBe(`***4567** ${REDACT_BAR} ${REDACT_BAR}`);
  });
});
