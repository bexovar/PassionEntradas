import { describe, expect, it } from "vitest";
import { TX, LANGS } from "./tienda-i18n";

// TKT-30: la prohibición de acceso automatizado figura en los Términos y el
// Aviso Legal remite a ella, en todos los idiomas.
describe("documentos legales: prohibición de scraping (TKT-30)", () => {
  for (const lang of LANGS) {
    const docs = TX[lang].legal.docs;
    const texto = (secciones: [string, string][]) => secciones.map(([h, b]) => `${h} ${b}`).join("\n");

    it(`${lang}: los Términos prohíben scraping, bots y eludir protecciones, con sus consecuencias`, () => {
      const t = texto(docs.terminos.sections);
      for (const palabra of [/scraping/i, /crawling/i, /data mining/i, /spiders/i, /bots/i]) expect(t).toMatch(palabra);
      expect(t).toMatch(lang === "es" ? /suspender o dar de baja la cuenta/ : /suspend or close the agency's account/);
      expect(t).toMatch(lang === "es" ? /acciones legales/ : /legal action/);
    });

    it(`${lang}: el Aviso Legal remite a la cláusula 5 de los Términos`, () => {
      const cl = docs.terminos.sections.find(([h]) => h.startsWith("5."));
      expect(cl?.[1]).toMatch(/scraping/);
      expect(texto(docs.aviso.sections)).toMatch(lang === "es" ? /cláusula 5 de los Términos/ : /clause 5 of the Terms/);
    });

    it(`${lang}: las secciones de los Términos siguen numeradas en orden`, () => {
      expect(docs.terminos.sections.map(([h]) => Number(h.split(".")[0]))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    });
  }
});
