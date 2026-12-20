import { describe, expect, it } from "vitest";
import { ibanChecksum, luhn } from "../rules/validators";
import { valueKey } from "./operators";
import { makeSubstitute } from "./substitute";

const sub = (type: Parameters<typeof makeSubstitute>[0], v: string, seed = "s", attempt = 0) =>
  makeSubstitute(type, v, seed, attempt);

describe("makeSubstitute", () => {
  it("is deterministic for the same seed, type and value", () => {
    expect(sub("PERSON", "Ana Ruiz")).toBe(sub("PERSON", "Ana Ruiz"));
    expect(sub("PERSON", "ana ruiz")).toBe(sub("PERSON", "Ana Ruiz"));
  });

  it("changes with the seed and with the attempt", () => {
    const seen = new Set(["a", "b", "c", "d", "e"].map((s) => sub("PERSON", "Ana Ruiz", s)));
    expect(seen.size).toBeGreaterThan(1);
    expect(sub("PERSON", "Ana", "s", 0)).not.toBe(sub("PERSON", "Ana", "s", 1));
  });

  it("keeps the number of words and the capitalization style of a name", () => {
    expect(sub("PERSON", "Ana")?.split(" ")).toHaveLength(1);
    expect(sub("PERSON", "Ana Ruiz")?.split(" ")).toHaveLength(2);
    const shout = sub("PERSON", "MARÍA LÓPEZ") ?? "";
    expect(shout).toBe(shout.toUpperCase());
  });

  it("keeps a legal suffix on organizations", () => {
    expect(sub("ORG", "Siemens GmbH")).toMatch(/ GmbH$/);
    expect(sub("ORG", "Acme")).not.toMatch(/GmbH/);
  });

  it("generates checksum-valid IBANs with the original country and grouping", () => {
    for (const s of ["a", "b", "c", "d"]) {
      const out = sub("IBAN", "ES91 2100 0418 4502 0005 1332", s) ?? "";
      expect(out).toMatch(/^ES\d\d \d{4} \d{4} \d{4} \d{4} \d{4}$/);
      expect(ibanChecksum(out.replace(/\s/g, ""))).toBe(true);
      expect(out).not.toBe("ES91 2100 0418 4502 0005 1332");
    }
    const de = sub("IBAN", "DE89370400440532013000") ?? "";
    expect(de).toMatch(/^DE/);
    expect(ibanChecksum(de)).toBe(true);
  });

  it("has no IBAN substitute for an unknown country or wrong length", () => {
    expect(sub("IBAN", "XX00 1234")).toBeNull();
  });

  it("generates Luhn-valid cards with the same length and separators", () => {
    const out = sub("CREDIT_CARD", "4111 1111 1111 1111") ?? "";
    expect(out).toMatch(/^\d{4} \d{4} \d{4} \d{4}$/);
    expect(luhn(out.replace(/\s/g, ""))).toBe(true);
    expect(sub("CREDIT_CARD", "1234")).toBeNull();
  });

  it("keeps the shape of phones and ID numbers, and the +CC of phones", () => {
    const phone = sub("PHONE", "+34 612 345 678") ?? "";
    expect(phone).toMatch(/^\+34 \d{3} \d{3} \d{3}$/);
    expect(sub("ID_NUMBER", "12345678Z")).toMatch(/^\d{8}[A-Z]$/);
  });

  it("uses documentation ranges for IPs, and example.org for email and URLs", () => {
    expect(sub("IP", "8.8.8.8")).toMatch(/^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d+$/);
    expect(sub("IP", "2606:4700::1111")).toMatch(/^2001:db8::/);
    expect(sub("EMAIL", "ana@corp.es")).toMatch(/@example\.org$/);
    expect(sub("URL", "https://real.example.com/x")).toMatch(/^https:\/\/example\.org\//);
  });

  it("shifts numeric dates, keeping their format and validity", () => {
    for (const [value, re] of [
      ["15/03/1985", /^\d{2}\/\d{2}\/\d{4}$/],
      ["1985-03-15", /^\d{4}-\d{2}-\d{2}$/],
      ["12.05.1990", /^\d{2}\.\d{2}\.\d{4}$/],
    ] as const) {
      const out = sub("DATE", value) ?? "";
      expect(out).toMatch(re);
      expect(out).not.toBe(value);
    }
    expect(sub("DATE", "3 de marzo de 1985")).toBeNull();
    expect(sub("DATE", "31/02/2020")).not.toBeUndefined();
  });

  it("has no substitute for custom terms", () => {
    expect(sub("CUSTOM", "Project Falcon")).toBeNull();
  });

  it("never leaks the original through a substitute (fuzz)", () => {
    for (let i = 0; i < 200; i++) {
      const original = `Name${String(i)} Surname${String(i)}`;
      const out = sub("PERSON", original, "fuzz") ?? "";
      expect(valueKey("PERSON", out)).not.toBe(valueKey("PERSON", original));
    }
  });
});
