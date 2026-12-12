import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Il commento in testa a lib/agenzia/solo-mycity.ts descriveva la vetrina come «quel segno O un abbonamento attivo»:
 * era la regola dell'1/12. Oggi `negozio_in_vetrina` (999zm) guarda anche la scelta su MyCity (`su_mycity`: vero la
 * apre, falso la chiude anche con l'abbonamento) e l'archivio (999zi).
 * Casi: la frase superata non c'è più; il commento nomina le parti della regola di oggi, e la regola di oggi, nella
 * migrazione, le ha davvero.
 */

const RADICE = process.cwd();
const COMMENTO = readFileSync(join(RADICE, 'lib', 'agenzia', 'solo-mycity.ts'), 'utf8');
const REGOLA = readFileSync(join(RADICE, 'migrations', '999zm_su_mycity_e_i_servizi_non_si_escludono.sql'), 'utf8');

describe('il commento della vetrina dice la regola di oggi, non «abbonamento o segno»', () => {
  it('la frase superata non c\'è più', () => {
    expect(COMMENTO).not.toContain('se ha quel segno O un abbonamento attivo');
  });

  it('nomina la scelta su MyCity e l\'archivio, che la regola di oggi guarda davvero', () => {
    const testa = COMMENTO.slice(0, COMMENTO.indexOf('export const SOLO_MYCITY'));
    expect(testa).toContain('(migrazione 999zm) mostra un negozio approvato da Nicola, non archiviato (999zi)');
    expect(testa).toContain('se è su MyCity per scelta (`su_mycity` vero), o ha quel segno, o ha un abbonamento ai');
    // La regola nella migrazione: archivio, «solo i servizi», scelta su MyCity, segno, abbonamento in corso.
    for (const pezzo of [
      'NOT public.attivita_archiviata(p.id)',
      'p.su_mycity IS DISTINCT FROM false',
      'p.visibile_senza_abbonamento',
      'OR p.su_mycity IS TRUE',
      "a.stato IN ('active', 'past_due')",
    ]) {
      expect(REGOLA).toContain(pezzo);
    }
  });
});
