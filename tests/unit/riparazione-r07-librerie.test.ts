import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Versioni minime corrette indicate da `npm audit` (GHSA-w3gc-668g-rf8f, GHSA-hrxw-jjj6-2g2j, GHSA-37g9-w4hg-h9qr).
const MINIME: Record<string, { min: string; solo_major?: number }> = {
  "cross-spawn": { min: "7.1.1" },
  dompurify: { min: "3.5.0" },
  // l'avviso di ws riguarda solo la linea 8.x (>=8.0.0 <8.23.0)
  ws: { min: "8.23.0", solo_major: 8 },
};

function cmp(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

const lock = JSON.parse(readFileSync(join(process.cwd(), "package-lock.json"), "utf8")) as {
  packages: Record<string, { version?: string }>;
};

describe("R07 librerie: le copie installate sono oltre la versione dell'avviso", () => {
  for (const [nome, { min, solo_major }] of Object.entries(MINIME)) {
    it(`ogni copia di ${nome} e' >= ${min}`, () => {
      const copie = Object.entries(lock.packages).filter(
        ([percorso]) => percorso === `node_modules/${nome}` || percorso.endsWith(`/node_modules/${nome}`),
      );
      expect(copie.length).toBeGreaterThan(0);
      for (const [percorso, info] of copie) {
        const v = info.version as string;
        if (solo_major !== undefined && Number(v.split(".")[0]) !== solo_major) continue;
        expect(cmp(v, min), `${percorso} ${v} < ${min}`).toBeGreaterThanOrEqual(0);
      }
    });
  }
});
