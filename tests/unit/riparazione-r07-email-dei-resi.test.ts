import { describe, it, expect } from 'vitest';
import { resoRichiestoAlNegozioTemplate, resoRifiutatoAlClienteTemplate } from '@/lib/rimborsi/email-dei-resi';
import { resoApprovatoAlClienteTemplate } from '@/lib/rimborsi/email-del-reso-approvato';
import { resoChiusoSenzaRimborsoAlClienteTemplate } from '@/lib/rimborsi/email-del-reso-chiuso';

const ID = 'abcdef12-0000-0000-0000-000000000000';

const email = {
  richiesto: resoRichiestoAlNegozioTemplate({ orderId: ID, motivo: 'DAMAGED' }),
  rifiutato: resoRifiutatoAlClienteTemplate({ orderId: ID, nota: 'fuori tempo' }),
  approvato: resoApprovatoAlClienteTemplate({ orderId: ID, negozio: 'Forno Rossi', indirizzo: 'Via Roma 1', ultimoGiorno: '2026-12-20' }),
  chiuso: resoChiusoSenzaRimborsoAlClienteTemplate({ orderId: ID, merceTornata: true, nota: 'usato' }),
};

describe('le email dei resi hanno testata e piede come le altre email', () => {
  for (const [nome, e] of Object.entries(email)) {
    it(`${nome}: testata MyCity e piede con privacy e preferenze`, () => {
      expect(e.html).toContain('<!doctype html>');
      expect(e.html).toContain('>MyCity</div>');
      expect(e.html).toContain('/privacy');
      expect(e.html).toContain('/profile/settings');
      expect(e.html).toContain(`/${nome === 'richiesto' ? 'seller/orders' : 'orders'}/${ID}`);
      expect(e.html).toContain("Apri l'ordine");
    });
  }
  it('il contenuto di prima c\'e\' ancora', () => {
    expect(email.richiesto.subject).toBe(`Nuova richiesta di reso per l'ordine #abcdef12`);
    expect(email.richiesto.html).toContain('prodotto danneggiato');
    expect(email.rifiutato.html).toContain('fuori tempo');
    expect(email.approvato.html).toContain('Via Roma 1');
    expect(email.approvato.html).toContain('20 dicembre 2026');
    expect(email.chiuso.html).toContain('con la merce già tornata in negozio');
    expect(email.chiuso.text).toContain('usato');
  });
});
