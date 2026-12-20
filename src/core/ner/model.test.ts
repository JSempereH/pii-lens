import { describe, expect, it } from "vitest";
import { LABEL_TO_TYPE, NER_MODEL } from "./model";
import { ENTITY_TYPES } from "../types";

describe("pinned model", () => {
  it("pins an immutable 40-hex commit and a SHA-256 for every file", () => {
    expect(NER_MODEL.revision).toMatch(/^[0-9a-f]{40}$/);
    for (const [file, hash] of Object.entries(NER_MODEL.files)) {
      expect(hash, file).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("only maps labels to known entity types", () => {
    for (const type of Object.values(LABEL_TO_TYPE)) expect(ENTITY_TYPES).toContain(type);
  });

  it("declares the license the ADR documents", () => {
    expect(NER_MODEL.license).toBe("AFL-3.0");
  });
});
