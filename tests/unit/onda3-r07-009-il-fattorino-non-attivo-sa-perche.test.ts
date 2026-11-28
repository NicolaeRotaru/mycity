import { describe, it, expect } from 'vitest';

/**
 * 28/11/2026 (onda3 R07-009) — IL FATTORINO NON ANCORA ATTIVO SA PERCHÉ RESTA FUORI.
 *
 * Il fattorino nuovo non poteva finire l'iscrizione: il portiere lo teneva fuori da tutta l'area
 * /rider, documenti compresi, e lo rimandava alla home senza una parola. Tenerlo fuori è voluto
 * (decisione 1 del 26/10: reclutamento pubblico chiuso, nessun documento dal sito, i fattorini li
 * cerchiamo di persona). Ora va sulla pagina che lo spiega e dice cosa fare con l'account già creato
 * (app/fattorini), e nessuna porta del sito lo manda più a iscriversi (R07-008).
 */
describe('onda3 R07-009 · il portiere', () => {
  it('il fattorino non approvato non entra, e va sulla pagina dei fattorini invece che sulla home', async () => {
    const { decidiAccessoArea } = await import('@/lib/auth/decisione-portiere');
    for (const pathname of ['/rider', '/rider/onboarding', '/rider/profile']) {
      expect(decidiAccessoArea({ role: 'rider', approved: false, allowed: ['rider', 'admin'], pathname }))
        .toEqual({ azione: 'rimanda', verso: '/fattorini' });
    }
  });

  it('il fattorino approvato entra, e un fattorino sul pannello dei negozi torna alla home come prima', async () => {
    const { decidiAccessoArea } = await import('@/lib/auth/decisione-portiere');
    expect(decidiAccessoArea({ role: 'rider', approved: true, allowed: ['rider', 'admin'], pathname: '/rider' }))
      .toEqual({ azione: 'entra' });
    expect(decidiAccessoArea({ role: 'rider', approved: true, allowed: ['seller', 'admin'], pathname: '/seller/dashboard' }))
      .toEqual({ azione: 'rimanda', verso: '/' });
  });
});

