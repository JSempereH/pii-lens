import {
  catastralOk,
  cifOk,
  dniLetterOk,
  ibanChecksum,
  ibanShapeOk,
  ipv4Ok,
  ipv6Ok,
  luhn,
  nieLetterOk,
  nussOk,
  steuerIdOk,
  validDayMonth,
} from "./validators";

describe("luhn", () => {
  it.each(["4111111111111111", "5555555555554444", "378282246310005", "6011111111111117"])(
    "accepts the public test card %s",
    (n) => expect(luhn(n)).toBe(true),
  );
  it.each(["4111111111111112", "1234567812345678", "", "4111 1111"])("rejects %j", (n) =>
    expect(luhn(n)).toBe(false),
  );
});

describe("Spanish Social Security number", () => {
  it.each(["281234567840", "010012345651"])("accepts %s", (n) => expect(nussOk(n)).toBe(true));
  it.each(["281234567841", "991234567840", "28123456784", ""])("rejects %j", (n) =>
    expect(nussOk(n)).toBe(false),
  );
});

describe("Spanish cadastral reference", () => {
  it("accepts a reference with both control letters right", () =>
    expect(catastralOk("9872023VH5797S0001WX")).toBe(true));
  it.each(["9872023VH5797S0001WY", "9872024VH5797S0001WX", "9872023VH5797S0001", ""])(
    "rejects %j",
    (r) => expect(catastralOk(r)).toBe(false),
  );
});

describe("IBAN", () => {
  it.each([
    "ES9121000418450200051332",
    "DE89370400440532013000",
    "GB82WEST12345698765432",
    "FR1420041010050500013M02606",
    "NL91ABNA0417164300",
    "IT60X0542811101000000123456",
  ])("accepts the standard example %s", (iban) => {
    expect(ibanChecksum(iban)).toBe(true);
    expect(ibanShapeOk(iban)).toBe(true);
  });

  it("rejects a single changed digit", () => {
    expect(ibanChecksum("ES9121000418450200051333")).toBe(false);
    expect(ibanChecksum("DE89370400440532013001")).toBe(false);
  });

  it("flags a wrong length for a known country", () => {
    expect(ibanShapeOk("ES912100041845020005133")).toBe(false);
  });
});

describe("Spanish identifiers", () => {
  it.each(["12345678Z", "00000000T", "12345678z"])("DNI %s is valid", (id) =>
    expect(dniLetterOk(id)).toBe(true),
  );
  it.each(["12345678A", "1234567Z", "123456789"])("DNI %s is invalid", (id) =>
    expect(dniLetterOk(id)).toBe(false),
  );

  it("validates NIE control letters", () => {
    expect(nieLetterOk("X1234567L")).toBe(true);
    expect(nieLetterOk("X1234567A")).toBe(false);
  });

  it.each(["A58818501", "B00000000", "Q2826000H"])("CIF %s is valid", (id) =>
    expect(cifOk(id)).toBe(true),
  );
  it.each(["A58818502", "Q2826000A", "B0000000A"])("CIF %s is invalid", (id) =>
    expect(cifOk(id)).toBe(false),
  );
});

describe("German Steuer-ID", () => {
  it.each(["65929970489", "86095742719"])("accepts the published example %s", (id) =>
    expect(steuerIdOk(id)).toBe(true),
  );
  it.each([
    ["65929970488", "wrong check digit"],
    ["05929970489", "leading zero"],
    ["12345678901", "no repeated digit"],
    ["11111111111", "too many repeats"],
    ["6592997048", "too short"],
  ])("rejects %s (%s)", (id) => expect(steuerIdOk(id)).toBe(false));
});

describe("IP addresses", () => {
  it.each(["192.168.10.24", "0.0.0.0", "255.255.255.255"])("IPv4 %s", (ip) =>
    expect(ipv4Ok(ip)).toBe(true),
  );
  it.each(["256.1.1.1", "1.2.3", "1.2.3.4.5", "a.b.c.d"])("not IPv4 %s", (ip) =>
    expect(ipv4Ok(ip)).toBe(false),
  );

  it.each([
    "2001:db8:85a3:0:0:8a2e:370:7334",
    "2001:db8::1",
    "::1",
    "::",
    "fe80::1",
    "::ffff:192.168.1.1",
    "1:2:3:4:5:6:7::",
  ])("IPv6 %s", (ip) => expect(ipv6Ok(ip)).toBe(true));

  it.each([
    "12:30:45",
    "aa:bb:cc:dd:ee:ff",
    "1::2::3",
    "2001:db8:::1",
    "12345::1",
    "1:2:3:4:5:6:7:8:9",
  ])("not IPv6 %s", (ip) => expect(ipv6Ok(ip)).toBe(false));
});

describe("validDayMonth", () => {
  it("handles month lengths and leap years", () => {
    expect(validDayMonth(31, 4)).toBe(false);
    expect(validDayMonth(29, 2, 2024)).toBe(true);
    expect(validDayMonth(29, 2, 2023)).toBe(false);
    expect(validDayMonth(29, 2, 1900)).toBe(false);
    expect(validDayMonth(29, 2, 2000)).toBe(true);
    expect(validDayMonth(1, 13)).toBe(false);
    expect(validDayMonth(0, 1)).toBe(false);
  });
});
