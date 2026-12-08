import { describe, it, expect } from 'vitest';
import { cosaMancaAlNegozioPerLApprovazione, motivoPerNonApprovare, inUnaFrase } from '@/lib/admin/regole-approvazione';
import { cosaMancaAllaVetrina } from '@/lib/seller/cosa-manca-alla-vetrina';
import { decidiAccessoArea } from '@/lib/auth/decisione-portiere';

/**
 * 2/12/2026 — Nicola: «occupati di tutto il filone», dall'agente che inserisce il negozio al cliente che compra.
 *
 * Nel database vero, letto in sola lettura il 2/12: quattro attività aggiunte dagli agenti, due titolari hanno
 * confermato dal link, e nessuno ha poi scritto partita IVA, dati di chi firma, orari, telefono o posizione.
 * «Te La Do Io La Merenda» è entrato il 30/11 alle 14:35 e non è più tornato. Tre difetti sulla stessa porta:
 *  ① la pagina d'attesa diceva «Ultimo passo: i dati di chi firma», ma l'approvazione pretende prima la
 *    partita IVA, che lì non si chiedeva;
 *  ② la pagina con orari, telefono e mappa era chiusa al negozio in verifica: la vetrina andava online vuota;
 *  ③ nessuno gli diceva cosa manca perché un cliente possa ordinare.
 */

const VALIDA = '01234567897';
const CHI_FIRMA = { legal_first_name: 'Anna', legal_last_name: 'Rossi', legal_fiscal_code: 'RSSNNA80A41G535X', legal_birth_date: '1980-01-01' };
const POSIZIONE = { store_address: 'Via Roma 1, 29121 Piacenza', store_lat: 45.0526, store_lng: 9.693 };

describe('cosa manca per approvarlo, detto al negozio', () => {
  it('il titolare entrato dal link: partita IVA e dati di chi firma, in una frase', () => {
    // 07/12/2026 — Più nome e posizione, che l'approvazione pretende da quando ci si iscrive con le sole spunte.
    const manca = cosaMancaAlNegozioPerLApprovazione({ store_name: 'Bar Roma', ...POSIZIONE });
    expect(manca).toEqual(['la partita IVA', 'i dati di chi firma (nome, cognome, codice fiscale, data di nascita)']);
    expect(inUnaFrase(manca)).toBe('la partita IVA e i dati di chi firma (nome, cognome, codice fiscale, data di nascita)');
    expect(cosaMancaAlNegozioPerLApprovazione({})).toEqual([
      'la partita IVA', 'i dati di chi firma (nome, cognome, codice fiscale, data di nascita)',
      'il nome del negozio', 'la posizione del negozio (indirizzo e punto sulla mappa)',
    ]);
  });

  it('una partita IVA che non torna si chiede di nuovo', () => {
    expect(cosaMancaAlNegozioPerLApprovazione({ ...CHI_FIRMA, business_vat_number: '12345678901' })[0]).toContain('partita IVA valida');
  });

  it('dice «niente» esattamente quando chi approva può approvare (le due regole non si separano)', () => {
    const casi = [
      {},
      { business_vat_number: VALIDA },
      { ...CHI_FIRMA },
      { ...CHI_FIRMA, business_vat_number: '12345678901' },
      { ...CHI_FIRMA, business_vat_number: VALIDA },
      { ...CHI_FIRMA, legal_birth_date: '  ', business_vat_number: VALIDA },
      { ...CHI_FIRMA, legal_fiscal_code: null, business_vat_number: `IT ${VALIDA}` },
      // 07/12/2026 — Nome e posizione: tutto scritto si approva, e basta che ne manchi uno.
      { ...CHI_FIRMA, ...POSIZIONE, store_name: 'Bar Roma', business_vat_number: VALIDA },
      { ...CHI_FIRMA, ...POSIZIONE, store_name: '  ', business_vat_number: VALIDA },
      { ...CHI_FIRMA, ...POSIZIONE, store_name: 'Bar Roma', store_lat: null, business_vat_number: VALIDA },
    ];
    for (const c of casi) {
      const perIlNegozio = cosaMancaAlNegozioPerLApprovazione(c).length === 0;
      const perChiApprova = motivoPerNonApprovare({ role: 'seller', approval_status: 'pending', ...c }) === null;
      expect(perIlNegozio, JSON.stringify(c)).toBe(perChiApprova);
    }
  });
});

describe('cosa manca alla vetrina perché un cliente possa ordinare', () => {
  it('il negozio iscritto dall agente (solo nome e indirizzo): orari, telefono e posizione', () => {
    expect(cosaMancaAllaVetrina({ store_hours: null, store_phone: null, store_lat: null, store_lng: null }))
      .toEqual(['gli orari di apertura', 'il telefono', 'la posizione sulla mappa']);
  });

  it('Pane Quotidiano, con tutto scritto: niente', () => {
    expect(cosaMancaAllaVetrina({
      store_hours: { mon: [{ open: '08:00', close: '13:00' }] },
      store_phone: '0523 000000',
      store_lat: 45.05,
      store_lng: 9.69,
    })).toEqual([]);
  });

  it('un oggetto orari vuoto non conta come orari', () => {
    expect(cosaMancaAllaVetrina({ store_hours: {}, store_phone: '1', store_lat: 45, store_lng: 9 })).toEqual(['gli orari di apertura']);
  });
});

describe('il portiere apre «Dati del negozio» al negozio in verifica', () => {
  const negozioInVerifica = (pathname: string) =>
    decidiAccessoArea({ role: 'seller', approved: false, allowed: ['seller', 'admin'], pathname });

  it('entra in /seller/profile (prima era rimandato alla pagina d attesa)', () => {
    expect(negozioInVerifica('/seller/profile')).toEqual({ azione: 'entra' });
    expect(negozioInVerifica('/seller/profile/')).toEqual({ azione: 'entra' });
  });

  it('il resto del pannello resta chiuso: ordini, guadagni, costruttore della vetrina', () => {
    for (const p of ['/seller/orders', '/seller/earnings', '/seller/site', '/seller/profiles-altro']) {
      expect(negozioInVerifica(p).azione, p).toBe('rimanda');
    }
  });
});
