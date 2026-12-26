import { RulesDetector } from "./engine";

const orgs = async (text: string): Promise<string[]> =>
  (await new RulesDetector().detect(text))
    .filter((s) => s.type === "ORG")
    .map((s) => text.slice(s.start, s.end));

describe("Spanish organizations", () => {
  it.each([
    ["Demanda contra Cerámicas del Júcar, S.L. por impago.", "Cerámicas del Júcar, S.L."],
    ["Contra Cerámicas Júcar S.A.U., en rebeldía.", "Cerámicas Júcar S.A.U."],
    ["La mercantil HIJOS DE TOMÁS PLA, S.A. alega", "HIJOS DE TOMÁS PLA, S.A."],
    ["Factura de Ríos & Peña SL del día 3", "Ríos & Peña SL"],
    ["La empresa Aceites Ojeda Sociedad Limitada recurre", "Aceites Ojeda Sociedad Limitada"],
    [
      "el Excmo. Ayuntamiento de San Millán de la Cogolla acuerda",
      "Excmo. Ayuntamiento de San Millán de la Cogolla",
    ],
    ["AYUNTAMIENTO DE SORIA", "AYUNTAMIENTO DE SORIA"],
    ["ante el Juzgado de lo Social n.º 3 de Huelva.", "Juzgado de lo Social n.º 3 de Huelva"],
    [
      "JUZGADO DE PRIMERA INSTANCIA N.º 2 DE ZAMORA",
      "JUZGADO DE PRIMERA INSTANCIA N.º 2 DE ZAMORA",
    ],
    ["la Audiencia Provincial de Palencia confirmó", "Audiencia Provincial de Palencia"],
    [
      "ingresó en el Hospital Universitario Virgen del Rocío ayer",
      "Hospital Universitario Virgen del Rocío",
    ],
    ["alumna del IES Rosalía de Castro.", "IES Rosalía de Castro"],
    ["cuenta en Banco Sabadell y", "Banco Sabadell"],
    ["la Asociación de Vecinos El Pinar pide", "Asociación de Vecinos El Pinar"],
  ])("finds the organization in %j", async (text, expected) => {
    expect(await orgs(text)).toEqual([expected]);
  });

  it.each([
    "El juzgado dictó sentencia y el ayuntamiento recurrió.",
    "Una Sociedad Limitada responde con su capital.",
    "La S.L. no compareció. La S.A. tampoco.",
    "Según el Banco de España y el Banco Central Europeo, sube.",
    "Fue al hospital y luego al colegio de su hijo.",
    "Ley 1/2000, de Enjuiciamiento Civil. El Tribunal Supremo lo confirma.",
    "Las SA y las SL tributan igual.",
    "This Hospital is large. The Hotel was fine.",
  ])("leaves %j alone", async (text) => {
    expect(await orgs(text)).toEqual([]);
  });
});
