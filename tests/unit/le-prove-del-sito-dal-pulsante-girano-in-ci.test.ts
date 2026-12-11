import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

/**
 * LE DUE PROVE DEL BANCO SQL DEL PULSANTE «GENERA IL MIO SITO» GIRANO NELLA CI — settimo collaudo (A-m3), 10/12/2026.
 *
 * Il sesto giro ha scritto due prove che nessuno lanciava:
 *  · la 999zt si riapplica sopra la sua prima versione di prova (la colonna `nome_richiesto` che mancava);
 *  · in CI la prova dei due clic insieme, senza dblink, è rossa invece di dire «SALTATA» ed essere verde.
 * Un controllo che nessuno lancia non è una rete. Qui: il lavoro dei controlli sul database della CI le lancia, dopo
 * la ricostruzione e i controlli dei permessi (run.sh), col Postgres del lavoro, e non si spengono da sole.
 *
 * Ottavo collaudo (A7b, A7c): la versione di prima guardava solo che la riga «contenesse» il comando. Restavano verdi
 * `… || true` (il passo non fallisce mai), `echo bash …` (il comando si stampa e non gira) e un `if:` che salta il
 * passo. Adesso la riga è esattamente il comando, il passo non ha altre chiavi, e né il lavoro né il file intero
 * hanno un modo per saltarlo o per non fallire.
 */

const yaml = createRequire(import.meta.url)('js-yaml') as { load: (testo: string) => unknown };
type Passo = { name?: string; run?: unknown } & Record<string, unknown>;
type Lavoro = { steps?: Passo[] } & Record<string, unknown>;
type Flusso = { on?: unknown; defaults?: unknown; jobs: Record<string, Lavoro> } & Record<string, unknown>;

/** Ogni prova e il suo comando, parola per parola: un database suo, per non pestare mycity_ci degli altri passi. */
const PROVE: Array<[string, string]> = [
  ['tests/sql/harness/999zt-si-riapplica-sopra-la-prima-prova.sh', 'bash tests/sql/harness/999zt-si-riapplica-sopra-la-prima-prova.sh mycity_999zt_ci'],
  ['tests/sql/harness/la-prova-dei-due-clic-non-si-salta-in-ci.sh', 'bash tests/sql/harness/la-prova-dei-due-clic-non-si-salta-in-ci.sh postgres'],
];

/** Le controprove della regola qui sotto: ogni modo di spegnere il passo deve farla fallire. */
function passoGiusto(passo: Passo | undefined, comando: string): string | null {
  if (!passo) return 'nessun passo';
  const chiavi = Object.keys(passo).sort();
  if (chiavi.join(',') !== 'name,run') return `il passo ha chiavi in più: ${chiavi.join(', ')}`;
  if (typeof passo.run !== 'string' || passo.run.trim() !== comando) return `la riga è «${String(passo.run).trim()}», non il comando`;
  return null;
}

/**
 * Nono collaudo (A-6), 10/12/2026: la guardia restava verde con tre modi di non far girare rls-locale, che stanno fuori
 * dal lavoro o dai suoi passi:
 *  · un filtro `paths` (o `paths-ignore`, `branches-ignore`) sugli eventi, che esclude il commit;
 *  · `needs` verso un lavoro con `if: false`: se quello si salta, rls-locale si salta con lui;
 *  · una `strategy.matrix` vuota: zero combinazioni, zero esecuzioni.
 * Adesso gli eventi push e pull_request hanno solo `branches` (con main, e i rami claude/** per il push), e il lavoro
 * ha esattamente le chiavi che gli servono: niente needs, strategy, if, continue-on-error, defaults, container.
 */
const CHIAVI_DEL_LAVORO = ['env', 'name', 'runs-on', 'services', 'steps', 'timeout-minutes'];
/*
 * Decimo collaudo (A D5), 11/12/2026: la guardia restava verde con altri tre modi, dentro il lavoro:
 *  · `continue-on-error: true` sul passo di run.sh: i controlli SQL dei tetti rossi non fermano più la CI;
 *  · un passo prima delle due prove che le svuota (`sed -i '2i exit 0' tests/sql/harness/999zt-*.sh …`);
 *  · `CI: ''` nell'ambiente del lavoro: la prova dei due clic senza dblink dice «SALTATA» ed è verde.
 * Adesso i passi fino alle due prove sono esattamente quelli scritti qui (nome libero, il resto parola per parola),
 * l'ambiente del lavoro è quello scritto qui, il file non ha un ambiente suo, e il Postgres è quello della produzione.
 * Un passo nuovo prima delle prove fa diventare rossa la guardia: se è voluto, si aggiunge a questo elenco.
 * Gli elenchi stanno dentro la funzione: la sonda del collaudatore la estrae da sola, senza il resto del file.
 */
function lavoroCheGiraSempre(ci: Flusso): string[] {
  const PASSI_FINO_ALLE_PROVE = [
    { uses: 'actions/checkout@v4' },
    { run: 'sudo apt-get update && sudo apt-get install -y --no-install-recommends postgresql-client' },
    { run: 'bash tests/sql/harness/apply.sh mycity_ci' },
    { run: 'bash tests/sql/harness/run.sh mycity_ci' },
    { run: 'bash tests/sql/harness/onda3-r07-su-un-progetto-nuovo-il-catalogo-si-legge.sh r07_nuovo_ci' },
    { run: 'bash tests/sql/harness/migrazione-su-database-pieno.sh mycity_pieno_ci' },
    { run: 'bash tests/sql/harness/999zt-si-riapplica-sopra-la-prima-prova.sh mycity_999zt_ci' },
    { run: 'bash tests/sql/harness/la-prova-dei-due-clic-non-si-salta-in-ci.sh postgres' },
  ];
  const AMBIENTE_DEL_LAVORO = { PGHOST: 'localhost', PGPORT: '5432', PGUSER: 'postgres', PGPASSWORD: 'postgres' };
  const motivi: string[] = [];
  const on = (ci.on ?? ci[true as unknown as string]) as Record<string, unknown> | undefined;
  for (const [evento, rami] of [['push', ['main', 'claude/**']], ['pull_request', ['main']]] as const) {
    const e = on?.[evento] as Record<string, unknown> | null | undefined;
    if (e === undefined) { motivi.push(`manca l’evento ${evento}`); continue; }
    if (e === null) continue;
    const chiavi = Object.keys(e).sort();
    if (chiavi.join(',') !== 'branches') motivi.push(`l’evento ${evento} ha filtri in più: ${chiavi.join(', ')}`);
    const branches = Array.isArray(e.branches) ? e.branches : [];
    for (const r of rami) if (!branches.includes(r)) motivi.push(`l’evento ${evento} non parte su ${r}`);
  }
  const lavoro = ci.jobs['rls-locale'];
  if (!lavoro) return [...motivi, 'il lavoro rls-locale non c’è più'];
  const chiavi = Object.keys(lavoro).sort();
  if (chiavi.join(',') !== CHIAVI_DEL_LAVORO.join(',')) motivi.push(`il lavoro rls-locale ha le chiavi ${chiavi.join(', ')}, non ${CHIAVI_DEL_LAVORO.join(', ')}`);
  if (ci.defaults !== undefined) motivi.push('una shell cambiata per tutto il file');
  // Decimo collaudo (A D5): ogni passo fino alle due prove, parola per parola. Un passo in più, uno che fallisce senza
  // fermare il lavoro (`continue-on-error`), uno con un `if` o una riga cambiata: rosso.
  const passi = Array.isArray(lavoro.steps) ? lavoro.steps : [];
  PASSI_FINO_ALLE_PROVE.forEach((atteso, i) => {
    const passo = passi[i] as Record<string, unknown> | undefined;
    const [chiave, valore] = Object.entries(atteso)[0];
    const chiavi = passo ? Object.keys(passo).filter((k) => k !== 'name').sort() : [];
    const scritto = passo && typeof passo[chiave] === 'string' ? (passo[chiave] as string).trim() : null;
    if (chiavi.join(',') !== chiave || scritto !== valore) {
      motivi.push(`il passo ${i + 1} del lavoro è ${passo ? JSON.stringify(passo) : 'assente'}, non «${valore}»`);
    }
  });
  // L'ambiente: niente `CI` cambiato (la prova dei due clic si salterebbe), niente Postgres diverso.
  if (JSON.stringify(lavoro.env) !== JSON.stringify(AMBIENTE_DEL_LAVORO)) motivi.push(`l’ambiente del lavoro è ${JSON.stringify(lavoro.env)}`);
  if (ci.env !== undefined) motivi.push('un ambiente per tutto il file');
  const postgres = (lavoro.services as { postgres?: { image?: unknown } } | undefined)?.postgres;
  if (postgres?.image !== 'postgres:17') motivi.push(`il Postgres del lavoro è ${String(postgres?.image)}, non postgres:17`);
  return motivi;
}

/** Il passo del lavoro rls-locale la cui riga contiene `pezzo` (per le controprove). */
const passo = (ci: Flusso, pezzo: string) => ci.jobs['rls-locale'].steps!.find((p) => typeof p.run === 'string' && p.run.includes(pezzo)) as Passo;

describe('nono collaudo (A-6): niente fuori dal lavoro può impedire a rls-locale di girare', () => {
  const testo = readFileSync('.github/workflows/ci.yml', 'utf8');
  const leggi = () => yaml.load(testo) as Flusso;

  it('il file vero: gli eventi senza filtri, il lavoro con le sue chiavi e basta', () => {
    expect(lavoroCheGiraSempre(leggi())).toEqual([]);
  });

  it.each([
    ['un filtro paths sul push', (ci: Flusso) => { (ci.on as Record<string, Record<string, unknown>>).push.paths = ['docs/**']; }],
    ['un filtro paths sulla richiesta di unione', (ci: Flusso) => { (ci.on as Record<string, Record<string, unknown>>).pull_request.paths = ['docs/**']; }],
    ['un paths-ignore', (ci: Flusso) => { (ci.on as Record<string, Record<string, unknown>>).push['paths-ignore'] = ['tests/**']; }],
    ['un branches-ignore', (ci: Flusso) => { (ci.on as Record<string, Record<string, unknown>>).push['branches-ignore'] = ['claude/**']; }],
    ['il push solo su main', (ci: Flusso) => { (ci.on as Record<string, Record<string, unknown>>).push.branches = ['main']; }],
    ['needs verso un lavoro con if: false', (ci: Flusso) => { ci.jobs.mai = { if: false, 'runs-on': 'ubuntu-latest', steps: [{ run: 'true' }] }; ci.jobs['rls-locale'].needs = ['mai']; }],
    ['una strategy.matrix vuota', (ci: Flusso) => { ci.jobs['rls-locale'].strategy = { matrix: { x: [] } }; }],
    ['un if sul lavoro', (ci: Flusso) => { ci.jobs['rls-locale'].if = 'false'; }],
    ['continue-on-error sul lavoro', (ci: Flusso) => { ci.jobs['rls-locale']['continue-on-error'] = true; }],
    ['un container che cambia dove gira', (ci: Flusso) => { ci.jobs['rls-locale'].container = 'busybox'; }],
    ['una shell cambiata per tutto il file', (ci: Flusso) => { ci.defaults = { run: { shell: 'true {0}' } }; }],
    // Decimo collaudo (A D5): i tre casi della sonda ci-guardia9.mjs, più i loro vicini.
    ['continue-on-error sul passo di run.sh', (ci: Flusso) => { passo(ci, 'run.sh')['continue-on-error'] = true; }],
    ['un if sul passo di run.sh', (ci: Flusso) => { passo(ci, 'run.sh').if = 'false'; }],
    ['run.sh con «|| true»', (ci: Flusso) => { passo(ci, 'run.sh').run = 'bash tests/sql/harness/run.sh mycity_ci || true'; }],
    ['un passo prima che svuota i due script con un glob', (ci: Flusso) => { ci.jobs['rls-locale'].steps!.splice(2, 0, { name: 'prepara', run: "sed -i '2i exit 0' tests/sql/harness/999zt-*.sh tests/sql/harness/la-prova-dei-due-*.sh" }); }],
    ['un passo prima delle prove, alla fine dell’elenco', (ci: Flusso) => { ci.jobs['rls-locale'].steps!.splice(7, 0, { name: 'pulizia', run: 'true' }); }],
    ['CI vuota per il lavoro', (ci: Flusso) => { (ci.jobs['rls-locale'].env as Record<string, string>).CI = ''; }],
    ['CI vuota per tutto il file', (ci: Flusso) => { ci.env = { CI: '' }; }],
    ['un Postgres senza dblink', (ci: Flusso) => { (ci.jobs['rls-locale'].services as { postgres: { image: string } }).postgres.image = 'postgres:17-senza-dblink'; }],
  ] as const)('controprova: %s si vede', (_c, cambia) => {
    const ci = leggi();
    cambia(ci);
    expect(lavoroCheGiraSempre(ci).length).toBeGreaterThan(0);
  });
});

describe('settimo collaudo (A-m3): le prove del pulsante nel lavoro dei controlli sul database', () => {
  const ci = yaml.load(readFileSync('.github/workflows/ci.yml', 'utf8')) as Flusso;
  const lavoro = ci.jobs['rls-locale'];
  const passi = lavoro?.steps ?? [];
  const dopoRun = passi.findIndex((p) => typeof p.run === 'string' && p.run.trim() === 'bash tests/sql/harness/run.sh mycity_ci');

  it('il lavoro rls-locale gira sempre: nessun if, nessun continue-on-error, nessuna shell cambiata', () => {
    expect(lavoro, 'il lavoro rls-locale non c’è più').toBeDefined();
    expect(lavoro.if, 'un if sul lavoro può saltarlo').toBeUndefined();
    expect(lavoro['continue-on-error'], 'continue-on-error sul lavoro lo lascia verde anche rosso').toBeUndefined();
    expect(lavoro.defaults, 'una shell cambiata per il lavoro può non lanciare niente').toBeUndefined();
    expect(ci.defaults, 'una shell cambiata per tutto il file può non lanciare niente').toBeUndefined();
    // Il lavoro parte a ogni push e a ogni richiesta di unione.
    expect(Object.keys((ci.on ?? ci[true as unknown as string]) as Record<string, unknown>)).toEqual(expect.arrayContaining(['push', 'pull_request']));
    expect(dopoRun, 'controprova: run.sh è nel lavoro').toBeGreaterThanOrEqual(0);
  });

  it.each(PROVE)('%s esiste e gira dopo run.sh, col comando esatto, senza modi di saltarlo o di non fallire', (script, comando) => {
    expect(existsSync(script)).toBe(true);
    const tutti = passi.map((p, i) => [p, i] as const).filter(([p]) => typeof p.run === 'string' && p.run.includes(script));
    expect(tutti.length, `${script} compare in ${tutti.length} passi`).toBe(1);
    const [passo, i] = tutti[0];
    expect(i, 'gira dopo run.sh').toBeGreaterThan(dopoRun);
    expect(passoGiusto(passo, comando)).toBeNull();
    // In nessun altro lavoro: una copia altrove potrebbe far credere che giri qui.
    const altrove = Object.entries(ci.jobs).filter(([nome, l]) => nome !== 'rls-locale' && (l.steps ?? []).some((p) => typeof p.run === 'string' && p.run.includes(script)));
    expect(altrove.map(([nome]) => nome)).toEqual([]);
  });

  it('controprova: la regola boccia ogni modo di spegnere il passo', () => {
    const [, comando] = PROVE[1];
    const giusto = { name: 'La prova', run: comando };
    expect(passoGiusto(giusto, comando)).toBeNull();
    expect(passoGiusto({ ...giusto, run: `${comando} || true` }, comando)).not.toBeNull();
    expect(passoGiusto({ ...giusto, run: `echo ${comando}` }, comando)).not.toBeNull();
    expect(passoGiusto({ ...giusto, run: `${comando}; exit 0` }, comando)).not.toBeNull();
    expect(passoGiusto({ ...giusto, if: 'false' }, comando)).not.toBeNull();
    expect(passoGiusto({ ...giusto, 'continue-on-error': true }, comando)).not.toBeNull();
    expect(passoGiusto({ ...giusto, env: { PGHOST: 'altrove' } }, comando)).not.toBeNull();
    expect(passoGiusto({ ...giusto, shell: 'true {0}' }, comando)).not.toBeNull();
    expect(passoGiusto({ ...giusto, 'working-directory': 'altrove' }, comando)).not.toBeNull();
  });
});
