import { ENTITY_TYPES } from "./types";

describe("entity types", () => {
  it("covers the minimum required set exactly once", () => {
    const required = [
      "PERSON",
      "EMAIL",
      "PHONE",
      "ADDRESS",
      "ORG",
      "DATE",
      "ID_NUMBER",
      "IBAN",
      "CREDIT_CARD",
      "IP",
      "URL",
      "CUSTOM",
    ];
    expect([...ENTITY_TYPES].sort()).toEqual([...required].sort());
    expect(new Set(ENTITY_TYPES).size).toBe(ENTITY_TYPES.length);
  });
});
