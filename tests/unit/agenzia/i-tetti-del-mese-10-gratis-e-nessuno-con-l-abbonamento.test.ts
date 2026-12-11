import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { TETTO_DEL_MESE, fraseDelConto, pulsanteFermo, tettoDelMese } from '@/lib/agenzia/sito-dal-pulsante-pagina';

/**
 * I TETTI DEL MESE DEL PULSANTE «GENERA IL MIO SITO» — nono collaudo, 10/12/2026.
 *
 * Nicola, 10/12/2026: «tieni 10 modifiche al mese gratis e nell'abbonamento invece sono illimitate». Quindi: 10 siti
 * al mese per i negozi gratis, come prima; con l'abbonamento (anche col pagamento in ritardo) nessun tetto del mese
 * (prima erano 20). Restano uguali, anche per gli abbonati, le 3 pressioni al giorno per negozio e i 10 siti al
 * giorno sommando tutti i negozi.
 *
 * Il tetto lo tiene il database (`sito_dal_pulsante_tetti` nella migrazione 999zt): lo prova il banco SQL
 * (tests/sql/rls/il-sito-dal-pulsante-tiene-il-conto.test.sql: ① la 10ª gratis passa e l'11ª no; ② l'abbonato passa
 * oltre 30 e oltre 100 nel mese, ma la 4ª del giorno no). Il codice ne tiene una copia solo per la frase quando il
 * conto non si legge: qui si prova che le due copie dicono la stessa cosa, e che la frase al confine è quella vera.
 */

const MIGRAZIONE = readFileSync('migrations/999zt_il_sito_dal_pulsante_del_negozio.sql', 'utf8');

/** I tetti scritti nella funzione `sito_dal_pulsante_tetti` della migrazione: [abbonato, gratis, giorno, negozio]. */
function tettiDellaMigrazione(): (number | null)[] {
  const corpo = MIGRAZIONE.split('CREATE FUNCTION public.sito_dal_pulsante_tetti(')[1]?.split('$fn$;')[0] ?? '';
  const m = corpo.match(/SELECT\s+CASE\s+WHEN\s+p_abbonato\s+THEN\s+(\d+|NULL)\s+ELSE\s+(\d+|NULL)\s+END\s*,\s*(\d+)\s*,\s*(\d+)\s*;/i);
  return m ? m.slice(1).map((x) => (/^null$/i.test(x) ? null : Number(x))) : [];
}

describe('i tetti del mese: 10 con la versione gratis, nessuno con l’abbonamento (Nicola, 10/12/2026)', () => {
  it('nel codice', () => {
    expect(TETTO_DEL_MESE).toEqual({ gratis: 10, abbonato: null });
    expect(tettoDelMese(false)).toBe(10);
    expect(tettoDelMese(true)).toBeNull();
  });

  it('nella migrazione 999zt, la stessa cosa del codice; il giorno di tutti resta 10, quello del negozio 3', () => {
    expect(tettiDellaMigrazione()).toEqual([TETTO_DEL_MESE.abbonato, TETTO_DEL_MESE.gratis, 10, 3]);
  });

  it('nella migrazione, il controllo del mese salta quando il tetto è vuoto, e non altrove', () => {
    // Senza `IS NOT NULL` il confronto con null darebbe null e passerebbe lo stesso: scritto, non lasciato al caso.
    expect(MIGRAZIONE).toMatch(/IF \(v_conto->>'tetto'\) IS NOT NULL AND \(v_conto->>'usati'\)::int >= \(v_conto->>'tetto'\)::int THEN\s+RETURN v_conto \|\| jsonb_build_object\('esito', 'tetto_mese'\);/);
  });

  it('la migrazione si può rilanciare su un database che ha i tetti di prima: la funzione si ricrea', () => {
    expect(MIGRAZIONE).toMatch(/DROP FUNCTION IF EXISTS public\.sito_dal_pulsante_tetti\(boolean\);\s*CREATE FUNCTION public\.sito_dal_pulsante_tetti\(/);
    // Nessun altro posto della migrazione scrive un tetto del mese a mano.
    expect(MIGRAZIONE.match(/THEN\s+(\d+|NULL)\s+ELSE\s+\d+\s+END/gi)).toHaveLength(1);
  });

  it('al confine gratis (9, 10, 11): la 10ª volta è l’ultima, e la frase dice le volte vere', () => {
    const riga = (usati: number) =>
      fraseDelConto({ conto: { usati, tetto: 10, rimasti: Math.max(0, 10 - usati), oggiCePosto: true, provatiOggi: 0, tettoOggi: 3 }, online: true, abbonato: false });
    expect(riga(9)).toBe('Puoi rifarlo ancora 1 volta su 10 questo mese.');
    expect(riga(10)).toBe('Questo mese hai già fatto il sito 10 volte: il massimo della versione gratis è 10. Dal primo del mese prossimo puoi rifarlo.');
    expect(riga(11)).toBe('Questo mese hai già fatto il sito 11 volte: il massimo della versione gratis è 10. Dal primo del mese prossimo puoi rifarlo.');
  });

  it('l’abbonato a 30, a 100 e oltre nel mese: nessun blocco e nessun numero del mese; fermo solo alla 4ª del giorno', () => {
    const conto = (usati: number, provatiOggi: number) => ({ usati, tetto: null, rimasti: null, oggiCePosto: true, provatiOggi, tettoOggi: 3 });
    for (const usati of [30, 31, 100, 101, 500]) {
      for (const provatiOggi of [0, 1, 2]) {
        expect(fraseDelConto({ conto: conto(usati, provatiOggi), online: true, abbonato: true }), `${usati}/${provatiOggi}`).toBe('Con l’abbonamento puoi rifarlo quando vuoi, fino a 3 volte al giorno.');
        expect(pulsanteFermo(conto(usati, provatiOggi)), `${usati}/${provatiOggi}`).toBe(false);
      }
      expect(fraseDelConto({ conto: conto(usati, 3), online: true, abbonato: true })).toBe('Oggi hai già provato 3 volte: riprova domani.');
      expect(pulsanteFermo(conto(usati, 3))).toBe(true);
    }
    expect(fraseDelConto({ conto: conto(0, 0), online: false, abbonato: true })).toBe('Con l’abbonamento puoi generarlo quando vuoi, fino a 3 volte al giorno.');
  });

  it('gratis, mese e giorno pieni insieme (10 e 3): una frase sola, quella del mese; il giorno da solo dice il giorno', () => {
    const conto = (usati: number, provatiOggi: number) => ({ usati, tetto: 10, rimasti: 10 - usati, oggiCePosto: true, provatiOggi, tettoOggi: 3 });
    const mese = 'Questo mese hai già fatto il sito 10 volte: il massimo della versione gratis è 10. Dal primo del mese prossimo puoi rifarlo.';
    expect(fraseDelConto({ conto: conto(10, 3), online: true, abbonato: false })).toBe(mese);
    expect(fraseDelConto({ conto: conto(9, 3), online: true, abbonato: false })).toBe('Oggi hai già provato 3 volte: riprova domani.');
    expect(fraseDelConto({ conto: { ...conto(10, 3), oggiCePosto: false }, online: false, abbonato: false })).toBe(mese);
  });
});
