/**
 * Onda 3 · R01-001 — «Il rilascio non applica le migrazioni: il codice nuovo arriva su un database vecchio».
 *
 * La strada che applica le migrazioni PRIMA di pubblicare c'e' (deploy-dopo-ci.yml, passo «Applica le
 * migrazioni al database, prima di pubblicare»), ma oggi non gira: la produzione la pubblica Vercel da
 * solo a ogni unione, e su quella strada il database non lo tocca nessuno. Il cartello che il lavoro
 * scrive in cima al riepilogo lo taceva: diceva chi pubblica, non che le migrazioni restano indietro,
 * e nei passi per accenderlo mancavano la riga del database e il tetto delle 20 migrazioni.
 *
 * Qui:
 *  ① si ESEGUE il passo delle chiavi come gira oggi (nessuna chiave) e si legge il cartello vero;
 *  ② si PERCORRONO i passi del lavoro con le condizioni di GitHub: con il rilascio acceso, se le
 *    migrazioni non si applicano o il database resta diverso dal codice, la pubblicazione non parte.
 */
import { describe, it, expect } from 'vitest';
import { eventoDopoLaCi, lavoroDiRilascio, percorso, type EsitoFinto } from './_condizioni-github';
import { eseguiPasso, SENZA_CHIAVI } from './onda3-r01-attrezzi-rilascio';

const CHIAVI = 'Verifica di avere le chiavi';
const CONTROLLO = "Il commit scaricato e' l'ultimo di main";
const MIGRAZIONI = 'Applica le migrazioni al database, prima di pubblicare';
const CONFRONTO = "Il database e' allineato al codice (confronto)";
const RILASCIO = 'Rilascia in produzione';

describe('R01-001 · il cartello del rilascio spento dice chi applica le migrazioni', () => {
  const esito = eseguiPasso(CHIAVI, { github: eventoDopoLaCi(), secrets: SENZA_CHIAVI, vars: {} });

  it('il passo non e’ rosso e dice che da qui non si rilascia', () => {
    expect(esito.uscita, esito.log).toBe(0);
    expect(esito.output.pronto).toBe('false');
    expect(esito.riepilogo).toContain("Il cancello del rilascio e' SPENTO");
  });

  it('dice che sulla strada di Vercel le migrazioni non le applica nessuno, e come si applicano intanto', () => {
    expect(esito.riepilogo).toMatch(/migrazioni, su quella strada, non le applica nessuno/i);
    expect(esito.riepilogo).toMatch(/codice nuovo arriva su un database vecchio/);
    expect(esito.riepilogo).toContain('Migrazioni a mano (produzione)');
    expect(esito.riepilogo).toMatch(/PRIMA di unire il codice che la usa/);
    expect(esito.riepilogo).toContain('Deriva migrazioni (produzione)');
  });

  it('nei passi per accenderlo ci sono la riga del database e il tetto delle 20 migrazioni', () => {
    expect(esito.riepilogo).toMatch(/SUPABASE_DB_URL.*Session pooler/);
    expect(esito.riepilogo).toMatch(/piu' di 20 migrazioni.*docs\/migrazioni-baseline-produzione\.md/);
  });

  it('i nomi dei lavori citati esistono davvero (un cartello che manda a un lavoro che non c’e’ e’ una trappola)', async () => {
    const { readFileSync } = await import('node:fs');
    expect(readFileSync('.github/workflows/migrazioni-a-mano.yml', 'utf8')).toMatch(/^name: Migrazioni a mano \(produzione\)$/m);
    expect(readFileSync('.github/workflows/deriva-migrazioni-produzione.yml', 'utf8')).toMatch(/^name: Deriva migrazioni \(produzione\)$/m);
  });
});

describe('R01-001 · col rilascio acceso, niente pubblicazione se il database non e’ pronto', () => {
  const passi = () => lavoroDiRilascio().steps ?? [];
  const nomi = () => passi().map((p) => p.name ?? '');

  it('l’ordine nel file: migrazioni, poi il confronto col codice, poi la pubblicazione', () => {
    const n = nomi();
    expect(n.indexOf(MIGRAZIONI)).toBeGreaterThan(-1);
    expect(n.indexOf(MIGRAZIONI)).toBeLessThan(n.indexOf(CONFRONTO));
    expect(n.indexOf(CONFRONTO)).toBeLessThan(n.indexOf(RILASCIO));
  });

  function girati(esiti: Record<string, EsitoFinto>): string[] {
    return percorso(passi(), eventoDopoLaCi(), {
      [CHIAVI]: { esito: 'success', output: { pronto: 'true' } },
      [CONTROLLO]: { esito: 'success', output: { fidato: 'true' } },
      ...esiti,
    });
  }

  it('migrazioni applicate e database allineato: si pubblica', () => {
    const g = girati({ [MIGRAZIONI]: { esito: 'success', output: { applicate: 'true', quante: '1' } } });
    expect(g).toContain(RILASCIO);
  });

  it('migrazioni cadute (o la riga del database che manca): la pubblicazione non parte', () => {
    const g = girati({ [MIGRAZIONI]: { esito: 'failure', output: { applicate: 'false' } } });
    expect(g).not.toContain(RILASCIO);
  });

  it('migrazioni applicate ma database diverso dal codice: la pubblicazione non parte', () => {
    const g = girati({
      [MIGRAZIONI]: { esito: 'success', output: { applicate: 'true', quante: '1' } },
      [CONFRONTO]: { esito: 'failure' },
    });
    expect(g).toContain(CONFRONTO);
    expect(g).not.toContain(RILASCIO);
  });
});
