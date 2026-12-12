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

  it("non dice sort -V come ordine e nomina LC_ALL=C sort", () => {
    expect(readme).not.toMatch(/Esegui in ordine \(`sort -V`\)/);
    expect(readme).toMatch(/LC_ALL=C sort/);
  });

  it("il modo indicato per applicare le migrazioni è lo script, e il SQL Editor avverte che non registra", () => {
    expect(readme).toMatch(/Per applicarle:\s+1\. [^\n]*applica-migrazioni-mancanti\.sh/);
    expect(readme).not.toMatch(/1\. Vai sul tuo Supabase project/);
    expect(readme).toMatch(/SQL Editor[^\n]*\*\*non\*\* registra/);
    expect(readme).toMatch(/db:check-drift/);
  });

  it("non fissa un nome come ultima migrazione", () => {
    expect(readme).not.toMatch(/999zt/);
  });
});
