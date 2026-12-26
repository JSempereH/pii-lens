import { mergeSpans } from "../merge";
import type { EntityType } from "../types";
import { findRuleSpans } from "./engine";

/** Detect and describe hits as [type, matched text]. */
function hits(text: string): [EntityType, string][] {
  return mergeSpans(findRuleSpans(text)).map((s) => [s.type, text.slice(s.start, s.end)]);
}

describe("positive cases", () => {
  const cases: [string, string, EntityType, string][] = [
    // email
    [
      "email",
      "Write to maria.example+tag@example.org today",
      "EMAIL",
      "maria.example+tag@example.org",
    ],
    ["email unicode", "Mail: jürgen@beispiel.de.", "EMAIL", "jürgen@beispiel.de"],
    // url
    ["url", "See https://example.org/a/b?x=1&y=2.", "URL", "https://example.org/a/b?x=1&y=2"],
    ["url www", "Visit www.example.com, please", "URL", "www.example.com"],
    ["url parens", "(see https://example.org/page)", "URL", "https://example.org/page"],
    // ip
    ["ipv4", "server at 192.168.10.24 is down", "IP", "192.168.10.24"],
    ["ipv4 near a mask", "gateway 255.1.1.1 hop", "IP", "255.1.1.1"],
    ["ipv6", "host 2001:db8::1 replied", "IP", "2001:db8::1"],
    // iban
    [
      "iban spaced",
      "IBAN ES91 2100 0418 4502 0005 1332 for payment",
      "IBAN",
      "ES91 2100 0418 4502 0005 1332",
    ],
    ["iban compact", "DE89370400440532013000", "IBAN", "DE89370400440532013000"],
    ["iban gb", "GB82 WEST 1234 5698 7654 32.", "IBAN", "GB82 WEST 1234 5698 7654 32"],
    // card
    ["card", "card 4111 1111 1111 1111 expires", "CREDIT_CARD", "4111 1111 1111 1111"],
    ["card dashes", "5555-5555-5555-4444", "CREDIT_CARD", "5555-5555-5555-4444"],
    ["amex", "378282246310005", "CREDIT_CARD", "378282246310005"],
    // ids
    ["dni", "DNI 12345678Z.", "ID_NUMBER", "12345678Z"],
    ["dni with dots", "con 12.345.678-Z, vecino", "ID_NUMBER", "12.345.678-Z"],
    ["dni with 7 digits and dots", "y 1.234.567 L.", "ID_NUMBER", "1.234.567 L"],
    [
      "phone with non-breaking hyphens",
      "Tel 612\u2011345\u2011678",
      "PHONE",
      "612\u2011345\u2011678",
    ],
    ["dni with an en dash", "id 12345678\u2013Z", "ID_NUMBER", "12345678\u2013Z"],
    ["dni dash", "12345678-Z", "ID_NUMBER", "12345678-Z"],
    ["nie", "NIE X1234567L", "ID_NUMBER", "X1234567L"],
    ["cif", "CIF A58818501", "ID_NUMBER", "A58818501"],
    ["steuer-id", "Steuer-ID 65929970489", "ID_NUMBER", "65929970489"],
    ["steuer-id grouped", "Steuer-ID 65 929 970 489", "ID_NUMBER", "65 929 970 489"],
    // phones
    ["phone es intl", "tel +34 612 345 678.", "PHONE", "+34 612 345 678"],
    ["phone es national", "llama al 612 345 678", "PHONE", "612 345 678"],
    ["phone es compact", "movil 612345678", "PHONE", "612345678"],
    ["phone es 00", "0034 612 345 678", "PHONE", "0034 612 345 678"],
    ["phone de intl", "Tel. +49 30 12345678", "PHONE", "+49 30 12345678"],
    ["phone de national", "Tel. 030 12345678", "PHONE", "030 12345678"],
    ["phone de slash", "Telefon 030/12345678", "PHONE", "030/12345678"],
    ["phone de paren", "(0151) 12345678", "PHONE", "(0151) 12345678"],
    ["phone uk intl", "call +44 20 7946 0958", "PHONE", "+44 20 7946 0958"],
    ["phone uk national", "call 020 7946 0958", "PHONE", "020 7946 0958"],
    ["phone uk mobile", "07700 900123", "PHONE", "07700 900123"],
    ["phone us", "call (555) 010-0999", "PHONE", "(555) 010-0999"],
    ["phone us dashes", "call 212-555-0123", "PHONE", "212-555-0123"],
    // dates
    ["date dmy slash", "born 14/03/1985", "DATE", "14/03/1985"],
    ["date dmy dot", "geboren am 14.03.1985", "DATE", "14.03.1985"],
    ["date iso", "on 1985-03-14", "DATE", "1985-03-14"],
    ["date es text", "el 3 de abril de 2025", "DATE", "3 de abril de 2025"],
    ["date es text no year", "el 3 de abril llegamos", "DATE", "3 de abril"],
    ["date de text", "am 14. März 1985", "DATE", "14. März 1985"],
    ["date en text", "on 3 April 1990", "DATE", "3 April 1990"],
    ["date en mdy", "on April 3, 1990", "DATE", "April 3, 1990"],
    ["date month year de", "seit Januar 2033 hier", "DATE", "Januar 2033"],
    ["date month year es", "desde enero de 2025", "DATE", "enero de 2025"],
    ["date month year en", "in March 2020 we", "DATE", "March 2020"],
    ["date leap day", "29/02/2024", "DATE", "29/02/2024"],
    // postal
    ["postal keyword", "CP: 28001", "ADDRESS", "28001"],
    ["postal plz", "PLZ 10115", "ADDRESS", "10115"],
    ["postal city", "28001 Madrid", "ADDRESS", "28001 Madrid"],
    ["postal city two words", "10115 Berlin Mitte", "ADDRESS", "10115 Berlin Mitte"],
    ["postcode uk", "London SW1A 1AA", "ADDRESS", "SW1A 1AA"],
    ["postal keyword in a form", "- **Postcode:** 46226", "ADDRESS", "46226"],
    ["postal keyword with of", "with a postcode of 68111.", "ADDRESS", "68111"],
    ["postal keyword four digits", "Postcode: 2690", "ADDRESS", "2690"],
    ["postal keyword zip plus four", "ZIP 90210-1234", "ADDRESS", "90210-1234"],
    ["postal keyword after", "within the 14213 postcode area", "ADDRESS", "14213"],
    ["us zip after a state code", "Buffalo, NY 14221, USA", "ADDRESS", "14221"],
    ["us zip after a state and comma", "Lawrence, KS, 66046, USA.", "ADDRESS", "66046"],
    ["us zip after a state name", "Boulder Creek, California, 95006 |", "ADDRESS", "95006"],
    ["us zip after the country", "Conroe, USA, 77306.", "ADDRESS", "77306"],
    ["postcode canada", "Postcode: K4N 6G3", "ADDRESS", "K4N 6G3"],
    // Spanish administrative and court documents
    ["nuss", "NAF 28/12345678/40.", "ID_NUMBER", "28/12345678/40"],
    ["nuss compact", "Seguridad Social: 281234567840", "ID_NUMBER", "281234567840"],
    ["plate", "el vehículo matrícula 1234 BCD circulaba", "ID_NUMBER", "1234 BCD"],
    ["plate compact", "aparcó el 1234BCD allí", "ID_NUMBER", "1234BCD"],
    ["plate old", "turismo con matrícula M-1234-AB", "ID_NUMBER", "M-1234-AB"],
    ["catastral", "finca 9872023VH5797S0001WX en", "ADDRESS", "9872023VH5797S0001WX"],
    [
      "csv",
      "Código Seguro de Verificación: Ab3dE-9kLmN_7pQrS2tUv",
      "ID_NUMBER",
      "Ab3dE-9kLmN_7pQrS2tUv",
    ],
    ["csv short name", "CSV: GEN-1a2b-3c4d-5e6f", "ID_NUMBER", "GEN-1a2b-3c4d-5e6f"],
    ["nig", "N.I.G.: 28079 00 3 2023 0001234", "ID_NUMBER", "28079 00 3 2023 0001234"],
    ["case", "Expediente n.º 123/2024 del", "ID_NUMBER", "123/2024"],
    ["case with letters", "Expte.: SAN-2024/00123,", "ID_NUMBER", "SAN-2024/00123"],
    ["case court", "Diligencias previas 45/2023", "ID_NUMBER", "45/2023"],
    ["clinical record", "Historia clínica nº 0034512", "ID_NUMBER", "0034512"],
    ["policy", "Póliza núm. 12-345678", "ID_NUMBER", "12-345678"],
    // us ssn
    ["us ssn", "his number 550-76-6523 was", "ID_NUMBER", "550-76-6523"],
    // card typed or made up: low confidence
    [
      "card without a valid checksum",
      "card 4916 7834 2109 6587 expires",
      "CREDIT_CARD",
      "4916 7834 2109 6587",
    ],
    [
      "amex style without a valid checksum",
      "3456 123789 45678",
      "CREDIT_CARD",
      "3456 123789 45678",
    ],
  ];

  it.each(cases)("%s", (_name, text, type, match) => {
    expect(hits(text)).toContainEqual([type, match]);
  });
});

describe("negative cases (no false alarms on ordinary text)", () => {
  it.each([
    "Version 1.2.3 was released in 2024.",
    "We shipped 3 may be 5 items, 12 pieces.",
    "Call 911 now.",
    "Total: 1,234.56 EUR",
    "Room 101 on floor 4.",
    "In 1985 and 2020 things changed.",
    "the soldiers march 2020 miles",
    "it may 2020 be better",
    "Januar 1800 war kalt",
    "subnet_mask 255.255.255.0 set",
    "mask 255.255.0.0 and 0.0.0.0 default",
    "broadcast 255.255.255.255",
    "32/13/2020 is not a date",
    "30/02/2024 is not a date",
    "29/02/2023 is not a date",
    "12:30:45 is a time",
    "aa:bb:cc:dd:ee:ff is a MAC address",
    "256.1.1.1 is not an IP",
    "4111111111111112 is a bare run without a checksum",
    "order 1234 5678 9012 3456 shipped",
    "000-12-3456, 666-12-3456, 900-12-3456, 123-00-4567 and 123-45-0000 are never issued",
    "AB 12345 and XX 54321 are not states",
    "Postcode of Spain is a number",
    "Item 4821 in room 90210 of the hotel",
    "12345678 a la tienda",
    "50000 Euros de capital",
    "un consumo de 1000 KWH y 2000 RPM",
    "Ley 39/2015, de procedimiento administrativo",
    "el expediente 12 y los autos",
    "autos de 2024",
    "28/12345678/41 no supera el control",
    "9872023VH5797S0001WY no es una referencia",
    "CSV: descargue el fichero",
    "los empleados y colegiados",
  ])("%s", (text) => {
    expect(hits(text)).toEqual([]);
  });

  it("does not read a bare month abbreviation after a number as a date", () => {
    expect(hits("we met 3 mar")).toEqual([]);
    expect(hits("page 5 may help")).toEqual([]);
  });
});

describe("values wrapped over two lines (text read from a PDF)", () => {
  const spans = (text: string) =>
    mergeSpans(findRuleSpans(text)).map((s) => [s.type, text.slice(s.start, s.end)]);

  it("finds a whole IBAN that wraps, when its checksum passes", () => {
    const text = "Refunds go to ES91 2100 0418 4502 0005\n1332 unless stated";
    expect(spans(text)).toContainEqual(["IBAN", "ES91 2100 0418 4502 0005\n1332"]);
  });

  it("does not join an IBAN-shaped value across a line break when the checksum fails", () => {
    const found = spans("ES91 2100 0418 4502 0005\n1333 next");
    expect(found.filter(([t]) => t === "IBAN")).toEqual([]);
  });

  it("still ends an IBAN at the line break when the next line starts with letters", () => {
    expect(spans("ES91 2100 0418 4502 0005 1332\nAB12 more")).toContainEqual([
      "IBAN",
      "ES91 2100 0418 4502 0005 1332",
    ]);
  });

  it("finds a card that wraps, and a card followed by a line of digits", () => {
    expect(spans("card 4111 1111\n1111 1111 ok")).toContainEqual([
      "CREDIT_CARD",
      "4111 1111\n1111 1111",
    ]);
    expect(spans("card 4111 1111 1111 1111\n12 items")).toContainEqual([
      "CREDIT_CARD",
      "4111 1111 1111 1111",
    ]);
  });
});

describe("typo tolerance (recall first)", () => {
  it("keeps a DNI with the wrong control letter at low confidence", () => {
    const [span] = mergeSpans(findRuleSpans("Nº 12345678A"));
    expect(span?.type).toBe("ID_NUMBER");
    expect(span?.score).toBe(0.5);
  });

  it("keeps an IBAN with a failed checksum at low confidence", () => {
    const [span] = mergeSpans(findRuleSpans("IBAN ES91 2100 0418 4502 0005 1333 here"));
    expect(span?.type).toBe("IBAN");
    expect(span?.score).toBe(0.5);
  });

  it("keeps a card-shaped number with a failed checksum at low confidence", () => {
    const [span] = mergeSpans(findRuleSpans("card 4111 1111 1111 1112 here"));
    expect(span?.type).toBe("CREDIT_CARD");
    expect(span?.score).toBe(0.5);
  });

  it("scores a US social security number higher when it is named", () => {
    const bare = findRuleSpans("id 550-76-6523").find((s) => s.type === "ID_NUMBER");
    const named = findRuleSpans("SSN: 550-76-6523").find((s) => s.type === "ID_NUMBER");
    expect(bare?.score).toBe(0.7);
    expect(named?.score).toBeGreaterThan(0.7);
  });

  it("scores checksum-validated values at 1", () => {
    const iban = findRuleSpans("ES91 2100 0418 4502 0005 1332").find((s) => s.type === "IBAN");
    expect(iban?.score).toBe(1);
  });
});

describe("Spanish streets and titled names", () => {
  const found = (text: string, type: string) =>
    mergeSpans(findRuleSpans(text))
      .filter((s) => s.type === type)
      .map((s) => text.slice(s.start, s.end));

  it.each([
    ["Vive en calle de los Olmos, 12, 3.º B de Lugo", "calle de los Olmos, 12, 3.º B"],
    ["en C/ San Roque 4 y", "C/ San Roque 4"],
    ["AVENIDA DE ANDALUCÍA, 135.", "AVENIDA DE ANDALUCÍA, 135"],
    ["avenida de Andalucía, n.º 7", "avenida de Andalucía, n.º 7"],
  ])("finds the street in %s", (text, street) => {
    expect(found(text, "ADDRESS")).toEqual([street]);
  });

  it.each(["la plaza de España estaba llena", "calle abajo 12 metros", "Plaza Mayor 2024"])(
    "leaves %s alone",
    (text) => {
      expect(found(text, "ADDRESS")).toEqual([]);
    },
  );

  it.each([
    ["ayuda a D.ª MARÍA DEL CARMEN GARCÍA NÚÑEZ, vecina", "MARÍA DEL CARMEN GARCÍA NÚÑEZ"],
    ["el procurador D. Ángel Luis de la Fuente Rey interpuso", "Ángel Luis de la Fuente Rey"],
    ["Doña Rocío Puig firma", "Rocío Puig"],
  ])("finds the name in %s", (text, name) => {
    expect(found(text, "PERSON")).toEqual([name]);
  });

  it.each(["Vitamin D. The patient", "Don Quijote cabalga", "Plan D. Sin cambios"])(
    "does not read a name in %s",
    (text) => {
      expect(found(text, "PERSON")).toEqual([]);
    },
  );
});

describe("offsets", () => {
  it("reports exact UTF-16 offsets, including after non-BMP characters", () => {
    const text = "\u{1F600} mail a@b.co end";
    const [email] = mergeSpans(findRuleSpans(text));
    expect(email).toBeDefined();
    expect(text.slice(email?.start, email?.end)).toBe("a@b.co");
  });

  it("sets detector, status and rule id", () => {
    const [span] = findRuleSpans("a@b.co");
    expect(span).toMatchObject({ detector: "rules", status: "pending", ruleId: "email.basic" });
  });
});

describe("overlap resolution", () => {
  it("prefers the URL over an email inside it", () => {
    expect(hits("https://example.org/u?mail=a@b.co ok")).toEqual([
      ["URL", "https://example.org/u?mail=a@b.co"],
    ]);
  });

  it("prefers a checksum-valid IBAN over phone or card lookalikes inside it", () => {
    const text = "ES91 2100 0418 4502 0005 1332";
    expect(hits(text)).toEqual([["IBAN", text]]);
  });

  it("keeps an IPv4 address as a single IP", () => {
    expect(hits("10.0.0.1")).toEqual([["IP", "10.0.0.1"]]);
  });
});

describe("robustness", () => {
  it("handles empty input", () => {
    expect(hits("")).toEqual([]);
  });

  it("stays fast on adversarial input", () => {
    const inputs = [
      "1".repeat(50_000),
      "a".repeat(50_000),
      "1 ".repeat(25_000),
      "+" + "1 ".repeat(5_000),
      "ES91" + " 1234".repeat(5_000),
      "http://" + "a.".repeat(20_000),
      "a@" + "b.".repeat(20_000),
      "1.".repeat(25_000),
      "a@".repeat(20_000),
      "a.".repeat(20_000),
      "1-".repeat(25_000),
      "(".repeat(20_000),
      "ES91 ".repeat(10_000),
      "12345 A ".repeat(5_000),
      ":".repeat(20_000) + "1".repeat(20_000),
    ];
    const t0 = performance.now();
    for (const input of inputs) findRuleSpans(input);
    // Linear rules finish in well under a second. A quadratic regex blows this up.
    expect(performance.now() - t0).toBeLessThan(1_500);
  });
});
