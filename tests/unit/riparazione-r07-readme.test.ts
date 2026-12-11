import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const readme = readFileSync(join(root, "README.md"), "utf8");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
  dependencies: Record<string, string>;
  engines: { node: string };
};

describe("R07 README: niente affermazioni false", () => {
  it("non dice che le migrazioni sono tutte idempotenti o ripetibili senza paura", () => {
    expect(readme).not.toMatch(/Tutte le migrations sono \*\*idempotenti\*\*/);
    expect(readme).not.toMatch(/senza paura/);
    expect(readme).not.toMatch(/migrations?\s+\(idempotenti/);
  });

  it("non ferma l'elenco delle migrazioni alla 037", () => {
    expect(readme).not.toMatch(/037_\*\.sql/);
    expect(readme).not.toMatch(/da 001 a 037/);
  });

  it("non manda i lavori a orario su servizi esterni: stanno in vercel.json", () => {
    expect(readme).not.toMatch(/triggerati da fuori/);
    expect(readme).not.toMatch(/cron-job\.org/);
    expect(readme).toMatch(/vercel\.json/);
  });

  it("la versione di Next citata coincide con package.json", () => {
    const major = /(\d+)/.exec(pkg.dependencies.next)![1];
    expect(readme).toMatch(new RegExp(`Next\\.js ${major}\\b`));
    expect(readme).not.toMatch(/Next\.js 14/);
  });

  it("la versione di Node citata coincide con engines", () => {
    const major = /(\d+)/.exec(pkg.engines.node)![1];
    expect(readme).toMatch(new RegExp(`Node\\.js ${major}\\b`));
    expect(readme).not.toMatch(/Node\.js 20\+/);
  });
});
