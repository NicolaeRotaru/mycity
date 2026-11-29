import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

/**
 * Onda 3 · CUC-R11-001 — La regola che vieta i tipi «qualunque» non era accesa per tutti: in
 * lib/analytics/server.ts il client della lettura del consenso era `{ from: (t: string) => any }`,
 * e il file stava nell'elenco di .eslintrc.json dove `no-explicit-any` è solo un avviso.
 *
 * Adesso il client è `Pick<SupabaseClient, 'from'>`, il file è uscito dall'elenco e lì un any nuovo
 * è un errore. Nell'elenco resta solo la pagina del reso, di una sessione del giro 3.
 */

type Messaggio = { ruleId: string | null; severity: number };
type Risultato = { messages: Messaggio[] };
const { ESLint } = createRequire(__filename)('eslint') as {
  ESLint: new (o: { cwd: string; cache: boolean }) => {
    lintFiles(f: string[]): Promise<Risultato[]>;
    lintText(t: string, o: { filePath: string }): Promise<Risultato[]>;
  };
};

const ROOT = join(__dirname, '..', '..');
const FILE = 'lib/analytics/server.ts';
const REGOLA = '@typescript-eslint/no-explicit-any';

describe('CUC-R11-001 · lib/analytics/server.ts senza any, e fuori dall elenco ad avviso', () => {
  it('il file non ha più any', async () => {
    const eslint = new ESLint({ cwd: ROOT, cache: false });
    const [r] = await eslint.lintFiles([join(ROOT, FILE)]);
    expect(r!.messages.filter((m) => m.ruleId === REGOLA)).toEqual([]);
  }, 60_000);

  it('un any nuovo in quel file è un errore, non un avviso', async () => {
    const config = JSON.parse(readFileSync(join(ROOT, '.eslintrc.json'), 'utf8')) as {
      overrides: Array<{ files: string[]; rules?: Record<string, unknown> }>;
    };
    const ad = config.overrides.find((o) => o.rules?.[REGOLA] === 'warn');
    expect((ad?.files ?? []).map((f) => f.replace(/\\/g, ''))).toEqual(['app/orders/[id]/return/page.tsx']);
    const eslint = new ESLint({ cwd: ROOT, cache: false });
    const [r] = await eslint.lintText('export const x: any = 1;\n', { filePath: join(ROOT, FILE) });
    expect(r!.messages.find((m) => m.ruleId === REGOLA)?.severity).toBe(2);
  }, 60_000);

  it('la lettura del consenso chiede il client vero, ristretto a from', () => {
    const sorgente = readFileSync(join(ROOT, FILE), 'utf8');
    expect(sorgente).toMatch(/admin: Pick<SupabaseClient, 'from'>/);
  });
});
