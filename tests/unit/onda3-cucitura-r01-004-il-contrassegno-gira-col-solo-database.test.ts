import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * CUC-R01-004 — IL CONTRASSEGNO SI SALTAVA INSIEME ALLE PROVE CON LA CARTA.
 *
 * In tests/e2e/12-la-cassa-dal-carrello-al-pagamento.spec.ts «contrassegno: l'ordine nasce e il
 * negozio lo vede» semina negozio, prodotto e cliente nel database LOCALE di prova, chiama
 * /api/orders/cod e legge ordine e campanella: Stripe non lo usa. Ma stava sotto il salto unico
 * dell'acquisto vero, che pretende anche la chiave sk_test_ e il conto acct_ di prova: con la
 * variabile E2E_DATI_DI_PROVA accesa e senza le chiavi di Stripe nessun ordine nasceva davvero.
 *
 * Qui lo si fa girare con Playwright vero (CI=1: nessun server avviato, la prova usa solo
 * `request`), con l'interruttore acceso, il database dichiarato LOCALE ma irraggiungibile e nessuna
 * chiave Stripe di prova:
 *  - il contrassegno deve partire e cadere provando a raggiungere il database (prima era «skipped»);
 *  - rimborso e bonifico restano saltati dicendo che manca la chiave di prova.
 * Nessun valore vero arriva a Playwright: ogni variabile letta dallo spec è sovrascritta qui.
 */

type TestJson = {
  status?: string;
  annotations?: { type?: string; description?: string }[];
  results?: { error?: { message?: string }; errors?: { message?: string }[] }[];
};
type SpecJson = { title?: string; tests?: TestJson[] };
type SuiteJson = { specs?: SpecJson[]; suites?: SuiteJson[] };

const CONTRASSEGNO = "contrassegno: l'ordine nasce e il negozio lo vede";
const CON_LA_CARTA = [
  'consegna completata: il bonifico al negozio parte',
  'rifiuto del negozio su un ordine pagato: il rimborso esiste',
];

/** Database dichiarato locale (127.0.0.1) ma dove niente risponde; Stripe di prova assente. */
const SOLO_DATABASE_FINTO: Record<string, string | undefined> = {
  E2E_DATI_DI_PROVA: '1',
  E2E_BASE_URL: 'http://127.0.0.1:9',
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:9',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'chiave-anonima-finta',
  SUPABASE_SERVICE_ROLE_KEY: 'chiave-di-servizio-finta',
  STRIPE_SECRET_KEY: undefined,
  STRIPE_WEBHOOK_SECRET: undefined,
  E2E_STRIPE_CONTO_NEGOZIO: undefined,
  CRON_SECRET: undefined,
};

function tutteLeSpec(suite: SuiteJson, fuori: SpecJson[] = []): SpecJson[] {
  for (const s of suite.specs ?? []) fuori.push(s);
  for (const figlia of suite.suites ?? []) tutteLeSpec(figlia, fuori);
  return fuori;
}

function gira(): SpecJson[] {
  const env: Record<string, string | undefined> = { ...process.env, CI: '1' };
  for (const k of Object.keys(SOLO_DATABASE_FINTO)) delete env[k];
  for (const [k, v] of Object.entries(SOLO_DATABASE_FINTO)) if (v !== undefined) env[k] = v;
  const esecuzione = spawnSync(
    join(process.cwd(), 'node_modules/.bin/playwright'),
    [
      'test',
      'tests/e2e/12-la-cassa-dal-carrello-al-pagamento.spec.ts',
      '--project=chromium',
      '--retries=0',
      '--reporter=json',
      '-g',
      'nasce e il negozio|il rimborso esiste|il bonifico al negozio',
    ],
    { cwd: process.cwd(), encoding: 'utf8', timeout: 55_000, env: env as NodeJS.ProcessEnv },
  );
  const uscita = esecuzione.stdout ?? '';
  const inizio = uscita.indexOf('{');
  expect(inizio, `Playwright non ha scritto il JSON:\n${esecuzione.stderr}`).toBeGreaterThanOrEqual(0);
  const rapporto = JSON.parse(uscita.slice(inizio)) as { suites?: SuiteJson[] };
  const spec = (rapporto.suites ?? []).flatMap((s) => tutteLeSpec(s));
  expect(spec.map((s) => s.title).sort(), 'il filtro deve prendere le tre prove').toEqual([...CON_LA_CARTA, CONTRASSEGNO].sort());
  return spec;
}

const erroreDi = (t: TestJson | undefined) =>
  (t?.results ?? []).flatMap((r) => [r.error?.message ?? '', ...(r.errors ?? []).map((e) => e.message ?? '')]).join('\n');
const motivoDelSalto = (t: TestJson | undefined) => (t?.annotations ?? []).find((a) => a.type === 'skip')?.description ?? '';

describe('CUC-R01-004 — col solo database di prova il contrassegno fa nascere l’ordine', () => {
  it('senza Stripe di prova: il contrassegno parte e guarda il database, carta e bonifico si saltano dicendolo', () => {
    const spec = gira();
    const contrassegno = spec.find((s) => s.title === CONTRASSEGNO)?.tests?.[0];
    expect(
      contrassegno?.status,
      `il contrassegno non usa Stripe: col database pronto deve girare, non saltarsi (${motivoDelSalto(contrassegno)})`,
    ).toBe('unexpected');
    expect(erroreDi(contrassegno), 'è caduto, ma non provando a raggiungere il database di prova').toMatch(/fetch failed|ECONNREFUSED/i);

    for (const titolo of CON_LA_CARTA) {
      const prova = spec.find((s) => s.title === titolo)?.tests?.[0];
      expect(prova?.status, `«${titolo}» senza la chiave Stripe di prova non deve girare`).toBe('skipped');
      expect(motivoDelSalto(prova), `«${titolo}» saltata senza dire che manca la chiave di prova`).toMatch(/STRIPE_SECRET_KEY sk_test_/);
    }
  }, 60_000);
});
