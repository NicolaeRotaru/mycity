/**
 * Onda 3 · R01-002 — «Ogni unione su main pubblica in produzione senza aspettare la CI».
 *
 * La strada giusta esiste gia': «Rilascio dopo CI verde» (deploy-dopo-ci.yml) parte solo dopo la CI
 * verde di `main`, applica le migrazioni e solo dopo pubblica. Non e' l'unica perche' vercel.json ha
 * "main": true, e non si puo' spegnere adesso: quella strada ha bisogno di VERCEL_TOKEN, VERCEL_ORG_ID e
 * VERCEL_PROJECT_ID, che nessun lavoro ha mai dimostrato di avere (l'ultima corsa letta diceva
 * PRONTO: false). Con "main": false oggi il sito smetterebbe di aggiornarsi.
 *
 * Quindi la strada nuova sta dietro un interruttore SPENTO di serie, la variabile del repository
 * RILASCIO_DOPO_CI: coi soli segreti non parte niente da solo, e finche' Nicola non la accende in
 * produzione non cambia niente. Queste prove:
 *  ① leggono il file vero con un lettore YAML: il lavoro aspetta la CI di main, le migrazioni stanno
 *    prima della pubblicazione;
 *  ② ESEGUONO il passo delle chiavi: spento di serie, acceso solo con «1», il pulsante a mano vale da
 *    solo, e con l'interruttore spento non girano ne' le migrazioni ne' la pubblicazione;
 *  ③ ESEGUONO il verdetto con un vercel.json che ha "main": false: se da qui non si rilascia, il lavoro
 *    grida che la produzione non la pubblica nessuno;
 *  ④ legano vercel.json al cartello: il giorno del "main": false il cartello non puo' piu' dire che
 *    Vercel pubblica da solo.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { condizioneVera, eventoDopoLaCi, lavoroDiRilascio, percorso } from './_condizioni-github';
import { CHIAVI_DI_VERCEL, eseguiPasso, SENZA_CHIAVI } from './onda3-r01-attrezzi-rilascio';

const yaml = createRequire(import.meta.url)('js-yaml') as { load: (t: string) => unknown };

const CHIAVI = 'Verifica di avere le chiavi';
const CONTROLLO = "Il commit scaricato e' l'ultimo di main";
const MIGRAZIONI = 'Applica le migrazioni al database, prima di pubblicare';
const CONFRONTO = "Il database e' allineato al codice (confronto)";
const RILASCIO = 'Rilascia in produzione';
const VERDETTO = 'Il verdetto — cosa ho provato davvero';

const cartelle: string[] = [];
afterAll(() => {
  for (const c of cartelle) rmSync(c, { recursive: true, force: true });
});

type Flusso = { name?: string; on?: Record<string, unknown> };
const rilascio = () => yaml.load(readFileSync('.github/workflows/deploy-dopo-ci.yml', 'utf8')) as Flusso;
const ci = () => yaml.load(readFileSync('.github/workflows/ci.yml', 'utf8')) as Flusso;
const automaticoInVercel = () => (JSON.parse(readFileSync('vercel.json', 'utf8')) as { git?: { deploymentEnabled?: { main?: unknown } } }).git?.deploymentEnabled?.main;

describe('R01-002 · ① il rilascio aspetta la CI di main e applica prima le migrazioni', () => {
  it('parte quando finisce il lavoro «CI» su main, e «CI» e’ davvero il nome di ci.yml', () => {
    const quando = rilascio().on?.workflow_run as { workflows?: string[]; types?: string[]; branches?: string[] };
    expect(quando?.workflows).toEqual(['CI']);
    expect(quando?.types).toEqual(['completed']);
    expect(quando?.branches).toEqual(['main']);
    expect(ci().name).toBe('CI');
  });

  it('con la CI di main rossa il lavoro non parte; con la CI verde si', () => {
    const se = lavoroDiRilascio().if;
    expect(condizioneVera(se, { github: eventoDopoLaCi({ conclusion: 'failure' }) })).toBe(false);
    expect(condizioneVera(se, { github: eventoDopoLaCi({ conclusion: 'cancelled' }) })).toBe(false);
    expect(condizioneVera(se, { github: eventoDopoLaCi() })).toBe(true);
  });

  it('le migrazioni e il confronto col codice vengono prima della pubblicazione, e tutti chiedono il via del passo delle chiavi', () => {
    const passi = lavoroDiRilascio().steps ?? [];
    const dove = (n: string) => passi.findIndex((p) => p.name === n);
    expect(dove(CHIAVI)).toBe(0);
    expect(dove(MIGRAZIONI)).toBeGreaterThan(dove(CHIAVI));
    expect(dove(MIGRAZIONI)).toBeLessThan(dove(CONFRONTO));
    expect(dove(CONFRONTO)).toBeLessThan(dove(RILASCIO));
    expect(String(passi[dove(MIGRAZIONI)].if)).toMatch(/steps\.chiavi\.outputs\.pronto == 'true'/);
    expect(String(passi[dove(RILASCIO)].if)).toMatch(/steps\.chiavi\.outputs\.pronto == 'true'/);
  });
});

describe('R01-002 · ② l’interruttore RILASCIO_DOPO_CI e’ spento di serie', () => {
  const dopoLaCi = eventoDopoLaCi();
  const aMano = { ...eventoDopoLaCi(), event_name: 'workflow_dispatch', event: {} };

  it('con le chiavi di Vercel ma senza la variabile: non si rilascia, e il cartello lo dice', () => {
    const r = eseguiPasso(CHIAVI, { github: dopoLaCi, secrets: CHIAVI_DI_VERCEL, vars: {} });
    expect(r.uscita, r.log).toBe(0);
    expect(r.output).toMatchObject({ pronto: 'false', spento: 'interruttore', chiavi: 'si' });
    expect(r.riepilogo).toContain("Il cancello del rilascio e' SPENTO");
    expect(r.riepilogo).toMatch(/Le chiavi di Vercel ci sono, ma la variabile del repository `RILASCIO_DOPO_CI` non vale `1`/);
    expect(r.log).toMatch(/::warning::.*RILASCIO_DOPO_CI/);
  });

  it('solo «1» accende: true, si, on, 0 lasciano spento', () => {
    for (const valore of ['true', 'si', 'on', '0', 'yes', '']) {
      const r = eseguiPasso(CHIAVI, { github: dopoLaCi, secrets: CHIAVI_DI_VERCEL, vars: { RILASCIO_DOPO_CI: valore } });
      expect(r.output.pronto, `con RILASCIO_DOPO_CI=«${valore}»`).toBe('false');
    }
  });

  it('con la variabile a 1 e le chiavi: si rilascia', () => {
    const r = eseguiPasso(CHIAVI, { github: dopoLaCi, secrets: CHIAVI_DI_VERCEL, vars: { RILASCIO_DOPO_CI: '1' } });
    expect(r.uscita, r.log).toBe(0);
    expect(r.output.pronto).toBe('true');
    expect(r.output.spento ?? '').toBe('');
    expect(r.riepilogo).toBe('');
  });

  it('con la variabile a 1 ma senza chiavi: non si rilascia, e il cartello e’ rosso e lo dice', () => {
    const r = eseguiPasso(CHIAVI, { github: dopoLaCi, secrets: SENZA_CHIAVI, vars: { RILASCIO_DOPO_CI: '1' } });
    expect(r.uscita, r.log).toBe(0);
    expect(r.output).toMatchObject({ pronto: 'false', spento: 'chiavi', chiavi: 'no' });
    expect(r.riepilogo).toMatch(/⛔ Il cancello del rilascio e' SPENTO: e' stato chiesto, ma mancano le chiavi/);
    expect(r.log).toMatch(/::error::/);
  });

  it('il pulsante a mano su main e’ la prova da fare prima dell’interruttore: con le chiavi parte anche senza variabile', () => {
    const r = eseguiPasso(CHIAVI, { github: aMano, secrets: CHIAVI_DI_VERCEL, vars: {} });
    expect(r.output.pronto).toBe('true');
  });

  it('con l’interruttore spento, dopo il passo delle chiavi non girano ne’ le migrazioni ne’ la pubblicazione', () => {
    const chiavi = eseguiPasso(CHIAVI, { github: dopoLaCi, secrets: CHIAVI_DI_VERCEL, vars: {} });
    const girati = percorso(lavoroDiRilascio().steps ?? [], dopoLaCi, {
      [CHIAVI]: { esito: 'success', output: chiavi.output },
      [CONTROLLO]: { esito: 'success', output: { fidato: 'true' } },
    });
    expect(girati).not.toContain(MIGRAZIONI);
    expect(girati).not.toContain(CONFRONTO);
    expect(girati).not.toContain(RILASCIO);
    expect(girati).toContain(VERDETTO);
  });

  it('i passi per accenderlo mettono la prova a mano e l’interruttore PRIMA di "main": false', () => {
    const r = eseguiPasso(CHIAVI, { github: dopoLaCi, secrets: SENZA_CHIAVI, vars: {} });
    const t = r.riepilogo;
    const segreti = t.indexOf('1. i segreti');
    const prova = t.indexOf('3. una prova a mano');
    const interruttore = t.indexOf('4. l\'interruttore');
    const vercel = t.indexOf('5. solo dopo, in vercel.json');
    expect(segreti).toBeGreaterThan(-1);
    expect(prova).toBeGreaterThan(segreti);
    expect(interruttore).toBeGreaterThan(prova);
    expect(vercel).toBeGreaterThan(interruttore);
    expect(t).toMatch(/`RILASCIO_DOPO_CI` = `1`/);
  });
});

describe('R01-002 · ③ la produzione non smette di uscire in silenzio', () => {
  function cartellaCon(automatico: boolean): string {
    const c = mkdtempSync(join(tmpdir(), 'onda3-r01-vercel-'));
    cartelle.push(c);
    writeFileSync(join(c, 'vercel.json'), JSON.stringify({ git: { deploymentEnabled: { main: automatico } } }));
    symlinkSync(join(process.cwd(), 'scripts'), join(c, 'scripts'));
    return c;
  }
  const steps = (chiavi: Record<string, string>) => ({
    chiavi: { outputs: chiavi },
    provenienza: { outputs: { fidato: 'true' } },
    migrazioni: { outputs: {}, outcome: 'skipped' },
    rilascio: { outputs: {}, outcome: 'skipped' },
    fumo: { outputs: {} },
    ritorno: { outputs: {} },
  });

  it('"main": false e interruttore spento: rosso, «la produzione non la pubblica nessuno», con le due strade', () => {
    const r = eseguiPasso(VERDETTO, { github: eventoDopoLaCi(), steps: steps({ pronto: 'false', spento: 'interruttore', chiavi: 'si' }) }, { cwd: cartellaCon(false) });
    expect(r.uscita).not.toBe(0);
    expect(r.riepilogo).toContain('La produzione non la pubblica nessuno');
    expect(r.riepilogo).toMatch(/RILASCIO_DOPO_CI.*non vale/);
    expect(r.riepilogo).toMatch(/"main": true` in vercel\.json/);
    expect(r.log).toMatch(/::error::NESSUNO PUBBLICA LA PRODUZIONE/);
  });

  it('"main": false e chiavi mancanti: lo stesso grido, col motivo delle chiavi, e poi il verdetto dello script', () => {
    const r = eseguiPasso(VERDETTO, { github: eventoDopoLaCi(), steps: steps({ pronto: 'false', spento: 'chiavi', chiavi: 'no' }) }, { cwd: cartellaCon(false) });
    expect(r.uscita).not.toBe(0);
    expect(r.riepilogo).toContain('La produzione non la pubblica nessuno');
    expect(r.riepilogo).toMatch(/mancano le chiavi di Vercel/);
    expect(r.riepilogo).toMatch(/Non ho provato niente/);
  });

  it('"main": true (oggi) e interruttore spento: niente grido, ma dice che pubblica Vercel da solo, e resta rosso', () => {
    const r = eseguiPasso(VERDETTO, { github: eventoDopoLaCi(), steps: steps({ pronto: 'false', spento: 'interruttore', chiavi: 'no' }) }, { cwd: cartellaCon(true) });
    expect(r.uscita).not.toBe(0);
    expect(r.riepilogo).not.toContain('La produzione non la pubblica nessuno');
    expect(r.riepilogo).toMatch(/Non ho provato niente/);
    expect(r.riepilogo).toMatch(/la produzione la pubblica Vercel da solo/);
    expect(r.riepilogo).not.toMatch(/Mancano le chiavi di Vercel, quindi/);
  });

  it('rilascio riuscito: nessun grido anche con "main": false (e’ questo lavoro a pubblicare)', () => {
    const r = eseguiPasso(
      VERDETTO,
      { github: eventoDopoLaCi(), steps: { ...steps({ pronto: 'true' }), rilascio: { outputs: { indirizzo: 'https://mycity-nuovo.vercel.app' }, outcome: 'success' }, fumo: { outputs: { codice: '0' } } } },
      { cwd: cartellaCon(false) },
    );
    expect(r.uscita, r.log).toBe(0);
    expect(r.riepilogo).not.toContain('La produzione non la pubblica nessuno');
  });
});

describe('R01-002 · ④ vercel.json e il cartello dicono la stessa cosa', () => {
  it('finche’ vercel.json pubblica main da solo, il cartello lo dice; il giorno del "main": false non puo’ piu’ dirlo', () => {
    const r = eseguiPasso(CHIAVI, { github: eventoDopoLaCi(), secrets: SENZA_CHIAVI, vars: {} });
    const dice = /Vercel pubblica in produzione da solo/.test(r.riepilogo);
    if (automaticoInVercel() === false) {
      expect(dice, 'vercel.json ha "main": false: il cartello del rilascio spento va riscritto (oggi nessuno pubblica, non Vercel)').toBe(false);
    } else {
      expect(automaticoInVercel()).toBe(true);
      expect(dice).toBe(true);
    }
  });
});
