import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");

/** Il testo di un lavoro: dalla sua riga «  nome:» fino al lavoro dopo. */
function lavoro(nome: string): string {
  const righe = ci.split("\n");
  const inizio = righe.findIndex((r) => r === `  ${nome}:`);
  expect(inizio, `lavoro ${nome} non trovato`).toBeGreaterThan(-1);
  let fine = righe.length;
  for (let i = inizio + 1; i < righe.length; i++) {
    if (/^  [A-Za-z0-9_-]+:\s*$/.test(righe[i])) {
      fine = i;
      break;
    }
  }
  return righe.slice(inizio, fine).join("\n");
}

describe("R07 CI: la prova delle semine demo gira nel lavoro del Postgres", () => {
  const script = "tests/sql/harness/riparazione-r12-le-semine-girano.sh";

  it("lo script esiste ancora", () => {
    expect(existsSync(join(root, script))).toBe(true);
  });

  it("un passo di rls-locale (quello col Postgres e le prove SQL) lo lancia", () => {
    const l = lavoro("rls-locale");
    expect(l).toContain("image: postgres");
    expect(l).toContain("tests/sql/harness/run.sh");
    expect(l).toMatch(new RegExp(`run:\\s*bash ${script.replace(/[.]/g, "\\.")}\\s+\\S+`));
  });

  it("nessun altro lavoro lo lancia al posto suo", () => {
    expect(ci.split(script).length - 1).toBe(1);
  });
});
