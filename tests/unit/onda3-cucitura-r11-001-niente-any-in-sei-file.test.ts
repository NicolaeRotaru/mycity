import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createRequire } from 'node:module';

/**
 * 28/11/2026 (onda3, cucitura B) — R11-001: IL TIPO «QUALUNQUE» ESCE DA SEI DEI OTTO FILE RIMASTI.
 *
 * La regola `no-explicit-any` è un errore in tutto il deposito tranne un elenco di file dove è solo un
 * avviso: 22 any in otto file. Qui sei di quegli otto sono tipizzati (i client Supabase passati come
 * `{ from: (t) => any }` diventano la parte del client vero che serve, `Pick<SupabaseClient, …>`; la
 * pulizia degli eventi di Sentry legge ogni pezzo come oggetto solo dopo averlo controllato) e
 * usciti dall'elenco: lì un any nuovo è un errore. Restano la pagina del reso del cliente e
 * lib/analytics/server.ts, che in questo giro sono di un'altra sessione.
 */

type Messaggio = { ruleId: string | null; severity: number; message: string };
type Risultato = { filePath: string; messages: Messaggio[] };
type MotoreEslint = {
  lintFiles(file: string[]): Promise<Risultato[]>;
  lintText(testo: string, opzioni: { filePath: string }): Promise<Risultato[]>;
};
const { ESLint } = createRequire(__filename)('eslint') as {
  ESLint: new (opzioni: { cwd: string; cache: boolean }) => MotoreEslint;
};

const ROOT = join(__dirname, '..', '..');
const REGOLA = '@typescript-eslint/no-explicit-any';
const TIPIZZATI = [
  'app/api/cron/send-emails/route.ts',
  'lib/analytics/riconcilia-consenso.ts',
  'lib/analytics/sentry-config.ts',
  'lib/coupons.ts',
  'lib/email/avviso-messaggio-negozio.ts',
  'lib/ordini/rivendica-il-codice-sconto.ts',
];
// Onda 3, cucitura C (CUC-R11-001): tipizzato anche lib/analytics/server.ts; resta la pagina del reso (giro 3).
const RIMASTI = ['app/orders/[id]/return/page.tsx'];

function elencoAdAvviso(): string[] {
  const config = JSON.parse(readFileSync(join(ROOT, '.eslintrc.json'), 'utf8')) as {
    overrides: Array<{ files: string[]; rules?: Record<string, unknown> }>;
  };
  return (config.overrides.find((x) => x.rules?.[REGOLA] === 'warn')?.files ?? []).map((f) => f.replace(/\\/g, ''));
}

describe('onda3 cucitura R11-001 · niente any nei sei file tipizzati', () => {
  it('i sei file non hanno più nessun any', async () => {
    const eslint = new ESLint({ cwd: ROOT, cache: false });
    const risultati = await eslint.lintFiles(TIPIZZATI.map((f) => join(ROOT, f)));
    const any = risultati.flatMap((r) =>
      r.messages.filter((m) => m.ruleId === REGOLA).map((m) => `${relative(ROOT, r.filePath)}: ${m.message}`),
    );
    expect(any).toEqual([]);
  }, 60_000);

  it('sono usciti dall’elenco ad avviso: un any nuovo lì è un errore', async () => {
    const elenco = elencoAdAvviso();
    expect(elenco.sort()).toEqual([...RIMASTI].sort());
    const eslint = new ESLint({ cwd: ROOT, cache: false });
    for (const f of TIPIZZATI) {
      const [r] = await eslint.lintText('export const x: any = 1;\n', { filePath: join(ROOT, f) });
      expect(r!.messages.find((m) => m.ruleId === REGOLA)?.severity, f).toBe(2);
    }
  }, 60_000);
});
