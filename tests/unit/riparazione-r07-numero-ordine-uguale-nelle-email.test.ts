import { describe, it, expect } from 'vitest';
import { orderConfirmedBuyerTemplate } from '@/lib/email/templates';
import { resoRichiestoAlNegozioTemplate, resoRifiutatoAlClienteTemplate } from '@/lib/rimborsi/email-dei-resi';
import { resoApprovatoAlClienteTemplate } from '@/lib/rimborsi/email-del-reso-approvato';
import { resoChiusoSenzaRimborsoAlClienteTemplate } from '@/lib/rimborsi/email-del-reso-chiuso';

// Lo stesso ordine si scrive in un modo solo: «#ABCDEF», dalla conferma ai resi.
const ID = 'abcdef12-0000-0000-0000-000000000000';

const conferma = orderConfirmedBuyerTemplate({ name: 'Anna', orderId: ID, total: 1000, storeName: 'Forno Rossi' });
const resi = {
  richiesto: resoRichiestoAlNegozioTemplate({ orderId: ID, motivo: 'DAMAGED' }),
  rifiutato: resoRifiutatoAlClienteTemplate({ orderId: ID, nota: 'fuori tempo' }),
  approvato: resoApprovatoAlClienteTemplate({ orderId: ID, negozio: 'Forno Rossi', indirizzo: 'Via Roma 1', ultimoGiorno: '2026-12-20' }),
  chiuso: resoChiusoSenzaRimborsoAlClienteTemplate({ orderId: ID, merceTornata: true, nota: 'usato' }),
};

describe('il numero d\'ordine è lo stesso nella conferma e nelle quattro email dei resi', () => {
  it('la conferma scrive #ABCDEF', () => {
    expect(conferma.subject).toContain('#ABCDEF');
    expect(conferma.html).toContain('#ABCDEF');
  });
  for (const [nome, e] of Object.entries(resi)) {
    it(`${nome}: #ABCDEF in oggetto e corpo, mai le 8 cifre minuscole`, () => {
      expect(e.subject).toContain('#ABCDEF');
      expect(e.html).toContain('#ABCDEF');
      expect(e.text).toContain('#ABCDEF');
      for (const t of [e.subject, e.html, e.text]) {
        expect(t).not.toContain('#abcdef12');
        expect(t).not.toMatch(/#[0-9a-f]{8}/);
      }
    });
  }
});
