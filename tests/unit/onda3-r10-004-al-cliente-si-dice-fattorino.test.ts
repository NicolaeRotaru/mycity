/**
 * R10-004 — Al cliente si dice «fattorino», non «rider».
 *
 * Le campanelle «Ordine pronto» (832) e la pagina dell'ordine dicevano già «fattorino». Il
 * «come si paga» delle pagine pubbliche (/come-funziona, /faq, il giro di benvenuto del cliente:
 * `fraseComeSiPaga` di lib/promesse-pubbliche.ts) scriveva ancora «Paghi in contanti alla
 * consegna: al rider quando arriva». La campanella del ritiro sta nel database: la prova è
 * tests/sql/rls/onda3-r10-il-ritiro-dice-fattorino.test.sql.
 */
import { describe, it, expect } from 'vitest';
import { fraseComeSiPaga } from '@/lib/promesse-pubbliche';

describe('R10-004 · il «come si paga» dice «fattorino»', () => {
  it('coi contanti: «al fattorino quando arriva», e nessun «rider»', () => {
    const frase = fraseComeSiPaga(['contanti-alla-consegna']);
    expect(frase).toBe('Paghi in contanti alla consegna: al fattorino quando arriva.');
    expect(frase).not.toMatch(/\brider\b/i);
  });

  it('coi contanti e la carta: il fattorino resta, la carta resta su Stripe', () => {
    const frase = fraseComeSiPaga(['contanti-alla-consegna', 'carta-adesso']);
    expect(frase).toContain('al fattorino quando arriva, oppure su Stripe prima della conferma');
    expect(frase).not.toMatch(/\brider\b/i);
  });

  it('con la sola carta il fattorino non compare (non si paga a lui)', () => {
    expect(fraseComeSiPaga(['carta-adesso'])).not.toMatch(/fattorino|rider/i);
  });
});
