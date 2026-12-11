import { describe, it, expect } from 'vitest';
import { dodiciVoci, eLaVetrinaSuMyCity, haGiaVenduto, nonEUnSitoSuo, VOCI, SOGLIA_LIVELLO_BASE, type SegnaliNegozio } from '@/lib/digitalizzazione/dodici-voci';

/**
 * 4/12/2026 — LE DODICI VOCI EUROPEE NEL PANNELLO DEL NEGOZIO.
 *
 * Il numero lo legge un negoziante, e magari lo allega a una domanda di contributo: queste prove
 * dicono che una voce conta solo quando è vera nei suoi dati, e mai per gentilezza. Il collaudo
 * del 4/12 ha bocciato il primo giro su tre punti, che qui hanno ognuno la sua prova: il punto
 * dei dati regalato a chi non ha venduto, le vendite ai privati contate senza la soglia dell'1%,
 * l'invito a pagare rivolto a chi l'abbonamento lo sta già pagando in ritardo.
 */

const gratis: SegnaliNegozio = { sitoWeb: null, social: [], abbonamento: 'nessuno', haVenduto: false, schedaDallaFotoAccesa: false };
const stato = (s: SegnaliNegozio, voce: (typeof VOCI)[number]) => dodiciVoci(s).righe.find((r) => r.voce === voce)?.stato;

describe('le dodici voci europee', () => {
  it('sono dodici, ognuna una volta sola', () => {
    const { righe } = dodiciVoci(gratis);
    expect(righe).toHaveLength(12);
    expect(new Set(righe.map((r) => r.voce)).size).toBe(12);
  });

  it('un negozio appena iscritto, senza canali e senza ordini, ha 0 punti: nemmeno i dati, che non ci sono', () => {
    const v = dodiciVoci(gratis);
    expect(v.punti).toBe(0);
    expect(stato(gratis, 'analisi')).toBe('a_meta');
    expect(v.livelloBase).toBe(false);
    expect(v.puntiConAbbonamento).toBe(3);
  });

  it('il forno che ha venduto: 2 punti (i dati delle vendite e i clienti); le vendite ai privati dipendono dall’1% dell’incasso', () => {
    const forno = { ...gratis, haVenduto: true };
    expect(dodiciVoci(forno).punti).toBe(2);
    expect(stato(forno, 'clienti')).toBe('si');
    expect(stato(forno, 'analisi')).toBe('si');
    expect(stato(forno, 'vendite_privati')).toBe('dipende_da_te');
    expect(stato(forno, 'vendite_un_percento')).toBe('dipende_da_te');
  });

  it('col Base pagato e sito e Instagram scritti, il forno sale a 5: oltre il livello base, e nessun invito a pagare', () => {
    const v = dodiciVoci({ ...gratis, haVenduto: true, abbonamento: 'pagato', sitoWeb: 'https://www.ilforno.it', social: ['ilforno', null] });
    expect(v.punti).toBe(5);
    expect(v.punti).toBeGreaterThanOrEqual(SOGLIA_LIVELLO_BASE);
    expect(v.livelloBase).toBe(true);
    expect(v.puntiConAbbonamento).toBe(0);
  });

  it('con l’abbonamento ma senza indirizzi scritti, sito e social restano a metà: non si regala il punto', () => {
    const s = { ...gratis, abbonamento: 'pagato' as const, haVenduto: true };
    expect(stato(s, 'sito')).toBe('a_meta');
    expect(stato(s, 'social')).toBe('a_meta');
    expect(stato(s, 'servizio_pagato')).toBe('si');
    expect(dodiciVoci(s).punti).toBe(3);
  });

  it('un abbonamento regalato non vale come servizio pagato, ma chi ce l’ha non viene invitato a sceglierne uno', () => {
    const s = { ...gratis, abbonamento: 'regalato' as const };
    expect(stato(s, 'servizio_pagato')).toBe('a_meta');
    expect(dodiciVoci(s).puntiConAbbonamento).toBe(0);
  });

  it('la vetrina su MyCity non vale come sito, nemmeno se il titolare ne incolla l’indirizzo', () => {
    expect(stato(gratis, 'sito')).toBe('con_abbonamento');
    expect(stato({ ...gratis, sitoWeb: 'https://www.mycity-marketplace.com/store/pane-quotidiano' }, 'sito')).toBe('con_abbonamento');
    expect(stato({ ...gratis, sitoWeb: 'mycity-marketplace.com/negozi/pane' }, 'sito')).toBe('con_abbonamento');
    expect(eLaVetrinaSuMyCity('https://notmycity.it/store/x')).toBe(false);
    expect(eLaVetrinaSuMyCity('https://shop.mycity-marketplace.com/x')).toBe(true);
    // Nono collaudo (A-3): `mycity.it` non è un dominio che il codice sa essere nostro (lib/contatti-pubblici.ts).
    expect(eLaVetrinaSuMyCity('https://shop.mycity.it/x')).toBe(false);
  });

  it('un sito fatto da noi su /sito/ conta solo col sito del pulsante del negozio: l’indirizzo scritto non basta (nono collaudo, G-1)', () => {
    const scritto = { ...gratis, sitoWeb: 'https://www.mycity-marketplace.com/sito/raquel-cafe-ffb27af9' };
    // Può essere il sito di un altro negozio, o quello nato con un ordine: la prova è la riga del pulsante.
    expect(stato(scritto, 'sito')).toBe('con_abbonamento');
    expect(dodiciVoci(scritto).righe.find((x) => x.voce === 'sito')?.spiegazione).toContain('non risulta generato da te');
    expect(stato({ ...scritto, abbonamento: 'pagato' as const }, 'sito')).toBe('a_meta');
    expect(stato({ ...scritto, sitoDelPulsante: true }, 'sito')).toBe('si');
    expect(stato({ ...gratis, sitoDelPulsante: true }, 'sito')).toBe('si');
  });

  it('all’abbonato senza sito la voce non promette che un sito fatto da noi scritto a mano conta (collaudo 8-B, M-1)', () => {
    // La voce diceva «Scrivi… l’indirizzo del tuo sito, anche quello fatto da noi: così conta», e scritto un /sito/…
    // la stessa voce diceva «non conta come sito tuo». Adesso conta solo la riga del pulsante, e la frase non lo promette.
    for (const sitoWeb of [null, 'facebook.com/forno', 'non ho un sito']) {
      const r = dodiciVoci({ ...gratis, abbonamento: 'pagato', sitoWeb }).righe.find((x) => x.voce === 'sito');
      expect(r?.spiegazione, String(sitoWeb)).not.toMatch(/fatto da noi/);
    }
  });

  it('un indirizzo fatto di soli spazi non conta come sito né come social', () => {
    expect(stato({ ...gratis, sitoWeb: '   ' }, 'sito')).toBe('con_abbonamento');
    expect(stato({ ...gratis, social: ['  '] }, 'social')).toBe('con_abbonamento');
  });

  it('vendite non note (solo 30 giorni letti, a zero): la voce non conta e lo dice, invece di scrivere «mai»', () => {
    const r = dodiciVoci({ ...gratis, haVenduto: null }).righe.find((x) => x.voce === 'vendite_privati');
    expect(r?.stato).toBe('a_meta');
    expect(r?.spiegazione).toMatch(/ultimi 30 giorni/i);
  });

  it('«ha già venduto?» legge il conteggio di sempre; senza, uno zero dei trenta giorni vuol dire «non so»', () => {
    expect(haGiaVenduto(3, 0)).toBe(true);
    expect(haGiaVenduto(0, 0)).toBe(false);
    expect(haGiaVenduto(undefined, 2)).toBe(true);
    expect(haGiaVenduto(undefined, 0)).toBeNull();
    expect(haGiaVenduto('7', 0)).toBeNull();
  });

  it('le voci a metà, quelle che MyCity non ha ancora e quelle del negozio non contano mai, nemmeno nel negozio più completo', () => {
    const tutto: SegnaliNegozio = { sitoWeb: 'https://x.it', social: ['x'], abbonamento: 'pagato', haVenduto: true, schedaDallaFotoAccesa: true };
    const v = dodiciVoci(tutto);
    // Senza fondamenta (i numeri del negozio e quello che fa su MyCity), queste non contano mai.
    for (const voce of ['vendite_privati', 'vendite_un_percento', 'gestionale', 'scheda_dalla_foto', 'servizio_pagato_avanzato', 'collaboratori', 'linea'] as const) {
      expect(v.righe.find((r) => r.voce === voce)?.stato).not.toBe('si');
    }
    expect(v.punti).toBe(5);
  });

  it('accesa o spenta, la scheda dalla foto non dà il punto da sola: conta quando la si usa', () => {
    expect(stato(gratis, 'scheda_dalla_foto')).toBe('non_ancora');
    expect(stato({ ...gratis, schedaDallaFotoAccesa: true }, 'scheda_dalla_foto')).toBe('a_meta');
  });

  it('col negoziante non si parla di tecnologia né di intelligenza artificiale (CONTESTO_BUSINESS.md §2.1)', () => {
    const tutto: SegnaliNegozio = { sitoWeb: 'https://x.it', social: ['x'], abbonamento: 'pagato', haVenduto: true, schedaDallaFotoAccesa: true };
    const testi = [gratis, tutto, { ...gratis, abbonamento: 'regalato' as const, haVenduto: null }]
      .flatMap((s) => dodiciVoci(s).righe)
      .flatMap((r) => [r.titolo, r.spiegazione])
      .join(' \n ');
    expect(testi).not.toMatch(/tecnologi|intelligenza artificiale/i);
    // Maiuscole e senza /i: «ai cittadini» e «hai» sono italiano, non la sigla.
    expect(testi).not.toMatch(/\b(IA|AI)\b/);
  });
});

/**
 * 4/12/2026, sera — LE FONDAMENTA. Nicola: «di tutte e undici… le fondamenta in verità». Il conto
 * legge anche i numeri che il negozio scrive e quello che fa su MyCity. Ogni prova qui dice due cose:
 * col dato giusto la voce conta, e senza il dato (o col dato sotto soglia) resta com'era.
 */
const vuote = { incassoAnnuoEuro: null, lineaMbps: null, personeCheLavorano: null, venditeOnlineAnnoCents: null, collaboratoriAttivi: null, gestionaleConCassa: null, schedaDallaFotoUsata: null };
const forno: SegnaliNegozio = { ...gratis, haVenduto: true };

describe('le fondamenta delle undici voci', () => {
  it('senza fondamenta il conto è quello di prima: il forno che ha venduto ha 2 punti (dati e clienti)', () => {
    expect(dodiciVoci(forno).punti).toBe(2);
    expect(stato(forno, 'clienti')).toBe('si');
    expect(stato(forno, 'collaboratori')).toBe('non_ancora');
  });

  it('vendite online: contano quando SUPERANO l’1% dell’incasso scritto, e per tutte e due le voci', () => {
    // 150.000 euro di incasso: l'1% è 1.500 euro = 150.000 centesimi.
    const sopra = { ...forno, fondamenta: { ...vuote, incassoAnnuoEuro: 150_000, venditeOnlineAnnoCents: 150_001 } };
    const pari = { ...forno, fondamenta: { ...vuote, incassoAnnuoEuro: 150_000, venditeOnlineAnnoCents: 150_000 } };
    expect(stato(sopra, 'vendite_privati')).toBe('si');
    expect(stato(sopra, 'vendite_un_percento')).toBe('si');
    expect(stato(pari, 'vendite_privati')).toBe('a_meta');
    expect(stato(pari, 'vendite_un_percento')).toBe('a_meta');
    expect(dodiciVoci(pari).righe.find((r) => r.voce === 'vendite_un_percento')?.spiegazione).toMatch(/1\.?500 euro/);
  });

  it('senza l’incasso, o senza il conto delle vendite, le vendite online restano «dipende da te»', () => {
    expect(stato({ ...forno, fondamenta: { ...vuote, venditeOnlineAnnoCents: 999_999 } }, 'vendite_un_percento')).toBe('dipende_da_te');
    expect(stato({ ...forno, fondamenta: { ...vuote, incassoAnnuoEuro: 100 } }, 'vendite_un_percento')).toBe('dipende_da_te');
  });

  it('chi non ha venduto non prende le vendite ai privati, nemmeno con i numeri scritti', () => {
    const s = { ...gratis, haVenduto: false, fondamenta: { ...vuote, incassoAnnuoEuro: 1, venditeOnlineAnnoCents: 1000 } };
    expect(stato(s, 'vendite_privati')).toBe('a_meta');
  });

  it('la linea conta da 30 megabit; sotto resta a metà; non scritta dipende dal negozio', () => {
    expect(stato({ ...forno, fondamenta: { ...vuote, lineaMbps: 30 } }, 'linea')).toBe('si');
    expect(stato({ ...forno, fondamenta: { ...vuote, lineaMbps: 29 } }, 'linea')).toBe('a_meta');
    expect(stato({ ...forno, fondamenta: vuote }, 'linea')).toBe('dipende_da_te');
  });

  it('più di metà di chi lavora: da solo conta; in due col solo titolare no (metà non è più di metà); in tre con un collaboratore sì', () => {
    expect(stato({ ...forno, fondamenta: { ...vuote, personeCheLavorano: 1 } }, 'collaboratori')).toBe('si');
    expect(stato({ ...forno, fondamenta: { ...vuote, personeCheLavorano: 2 } }, 'collaboratori')).toBe('non_ancora');
    expect(stato({ ...forno, fondamenta: { ...vuote, personeCheLavorano: 3, collaboratoriAttivi: 1 } }, 'collaboratori')).toBe('si');
    expect(stato({ ...forno, fondamenta: { ...vuote, personeCheLavorano: 3, collaboratoriAttivi: 0 } }, 'collaboratori')).toBe('non_ancora');
    expect(stato({ ...forno, fondamenta: vuote }, 'collaboratori')).toBe('dipende_da_te');
  });

  it('la scheda dalla foto conta se usata nell’ultimo anno, anche a strumenti spenti oggi', () => {
    expect(stato({ ...forno, fondamenta: { ...vuote, schedaDallaFotoUsata: true } }, 'scheda_dalla_foto')).toBe('si');
    expect(stato({ ...forno, fondamenta: { ...vuote, schedaDallaFotoUsata: false } }, 'scheda_dalla_foto')).toBe('non_ancora');
  });

  it('il gestionale conta solo con la cassa collegata; il servizio completo vuole pagato, clienti e gestionale', () => {
    const conCassa = { ...forno, abbonamento: 'pagato' as const, fondamenta: { ...vuote, gestionaleConCassa: true } };
    expect(stato(conCassa, 'gestionale')).toBe('si');
    expect(stato(conCassa, 'servizio_pagato_avanzato')).toBe('si');
    expect(stato({ ...conCassa, fondamenta: vuote }, 'servizio_pagato_avanzato')).toBe('a_meta');
    expect(stato({ ...conCassa, abbonamento: 'regalato' as const }, 'servizio_pagato_avanzato')).toBe('non_ancora');
    expect(stato({ ...conCassa, haVenduto: false }, 'servizio_pagato_avanzato')).toBe('a_meta');
  });

  it('il sito fatto da noi, già online, vale come sito; la vetrina passata di lì no', () => {
    expect(stato({ ...gratis, sitoFattoDaNoi: 'https://www.mycity-marketplace.com/sito/raquel-cafe-ffb27af9' }, 'sito')).toBe('si');
    expect(stato({ ...gratis, sitoFattoDaNoi: 'https://www.mycity-marketplace.com/store/raquel' }, 'sito')).toBe('con_abbonamento');
    expect(stato({ ...gratis, sitoFattoDaNoi: '  ' }, 'sito')).toBe('con_abbonamento');
  });

  it('il negozio completo arriva a 12 su 12 solo con ogni dato vero', () => {
    const tutto: SegnaliNegozio = {
      sitoWeb: 'https://x.it', social: ['x'], abbonamento: 'pagato', haVenduto: true, schedaDallaFotoAccesa: true,
      fondamenta: { incassoAnnuoEuro: 100_000, venditeOnlineAnnoCents: 200_000, lineaMbps: 100, personeCheLavorano: 2, collaboratoriAttivi: 1, gestionaleConCassa: true, schedaDallaFotoUsata: true },
    };
    expect(dodiciVoci(tutto).punti).toBe(12);
    expect(dodiciVoci({ ...tutto, fondamenta: { ...tutto.fondamenta!, lineaMbps: null } }).punti).toBe(11);
  });

  // Collaudo del 4/12, sera — tre punti regalati e un invito a un modulo che non c'era.
  it('un profilo social, Amazon, eBay, un Linktree, le mappe o WhatsApp scritti come sito non valgono il sito', () => {
    for (const indirizzo of [
      'https://www.facebook.com/panequotidianopc', 'instagram.com/panequotidiano', 'https://www.amazon.it/s?me=A1B2C3',
      'https://www.ebay.it/str/pane', 'https://linktr.ee/panequotidiano', 'https://maps.app.goo.gl/abc',
      'https://www.google.com/maps/place/Pane', 'https://wa.me/39333', 'https://glovoapp.com/it/it/piacenza/pane',
    ]) {
      expect(nonEUnSitoSuo(indirizzo), indirizzo).toBe(true);
      expect(stato({ ...gratis, sitoWeb: indirizzo }, 'sito'), indirizzo).toBe('con_abbonamento');
      expect(stato({ ...gratis, abbonamento: 'pagato', sitoWeb: indirizzo }, 'sito'), indirizzo).toBe('a_meta');
    }
    // Un sito vero, anche fatto con un costruttore di siti o su un dominio che somiglia, vale.
    for (const indirizzo of ['https://www.panequotidiano.it', 'panequotidiano.wixsite.com/pane', 'https://www.amazonia-fiori.it', 'https://facebookmania.it']) {
      expect(nonEUnSitoSuo(indirizzo), indirizzo).toBe(false);
      expect(stato({ ...gratis, sitoWeb: indirizzo }, 'sito'), indirizzo).toBe('si');
    }
  });

  // Secondo collaudo, 4/12 notte: i link che si copiano dal telefono passavano ancora come «sito tuo».
  it('i link di mappe (Google e Apple) e i link corti di Amazon, WhatsApp e simili non valgono il sito', () => {
    for (const indirizzo of [
      'https://share.google/AbCdEf123', 'https://maps.apple/p/AbCdEf', 'https://maps.apple.com/place?q=Forno',
      'https://amzn.eu/d/abc123', 'https://amzn.to/3xYz', 'https://a.co/d/abc123', 'https://wa.link/abc', 'https://m.me/pane',
      'https://forno-rossi.business.site', 'http://maps.google.it/?cid=123', 'https://g.co/kgs/AbC',
    ]) {
      expect(nonEUnSitoSuo(indirizzo), indirizzo).toBe(true);
      expect(stato({ ...gratis, abbonamento: 'pagato', sitoWeb: indirizzo }, 'sito'), indirizzo).toBe('a_meta');
    }
  });

  it('un testo che non è un indirizzo non vale il sito, e la spiegazione lo dice', () => {
    for (const scritto of ['Non ho un sito', 'nessuno', '-', 'www', 'forno..it', '-forno.it']) {
      expect(nonEUnSitoSuo(scritto), scritto).toBe(true);
      const riga = dodiciVoci({ ...gratis, abbonamento: 'pagato', sitoWeb: scritto }).righe.find((r) => r.voce === 'sito')!;
      expect(riga.stato, scritto).toBe('a_meta');
      expect(riga.spiegazione, scritto).toMatch(/non è un indirizzo web/);
    }
    // I siti veri restano siti, anche coi trattini, coi sottodomini e con le lettere accentate.
    for (const indirizzo of ['forno-rossi.it', 'https://shop.forno-rossi.it/pane', 'https://caffè.it', 'www.a1.it']) {
      expect(nonEUnSitoSuo(indirizzo), indirizzo).toBe(false);
      expect(stato({ ...gratis, sitoWeb: indirizzo }, 'sito'), indirizzo).toBe('si');
    }
  });

  // Terzo collaudo, 4/12 notte: le pagine di Google e i valori vecchi salvati prima delle regole di oggi.
  it('le pagine di Google, un’email e un numero di telefono non valgono il sito; Google Sites sì', () => {
    for (const scritto of [
      'https://www.google.com/search?q=forno+mario+piacenza', 'https://search.google.com/local/writereview?placeid=AbC',
      'https://business.google.com/n/123/profile', 'https://www.google.it/', 'fornomario@gmail.com', '3331234567', '0523123456',
      'https://utente:segreto@forno.it',
    ]) {
      expect(nonEUnSitoSuo(scritto), scritto).toBe(true);
      expect(stato({ ...gratis, abbonamento: 'pagato', sitoWeb: scritto }, 'sito'), scritto).toBe('a_meta');
    }
    for (const indirizzo of [
      'https://sites.google.com/view/fornomario', 'FORNO-ROSSI.IT', 'forno.it.', 'http://www.forno-rossi.it', 'https://forno.co.uk',
      // Un nome di Google, Amazon o eBay DENTRO il dominio di qualcun altro resta il suo sito.
      'https://www.google.com.forno.it', 'https://google.forno.it', 'https://ebay.forno.it', 'https://amazon.com.forno.it',
    ]) {
      expect(nonEUnSitoSuo(indirizzo), indirizzo).toBe(false);
      expect(stato({ ...gratis, sitoWeb: indirizzo }, 'sito'), indirizzo).toBe('si');
    }
  });

  it('un incasso più basso delle vendite online già misurate è sbagliato: nessun punto, e la spiegazione lo dice', () => {
    // «150» scritto per 150 mila, con 200 euro venduti su MyCity: prima facevano «sì» tutte e due le voci.
    const s = { ...gratis, haVenduto: true, fondamenta: { ...vuote, incassoAnnuoEuro: 150, venditeOnlineAnnoCents: 20_000 } };
    expect(stato(s, 'vendite_un_percento')).toBe('a_meta');
    expect(stato(s, 'vendite_privati')).toBe('a_meta');
    expect(dodiciVoci(s).righe.find((r) => r.voce === 'vendite_un_percento')!.spiegazione).toMatch(/controlla il numero/);
    // Uguale all'incasso si può (ha venduto solo online); sopra l'1% e sotto l'incasso vale.
    expect(stato({ ...s, fondamenta: { ...vuote, incassoAnnuoEuro: 200, venditeOnlineAnnoCents: 20_000 } }, 'vendite_un_percento')).toBe('si');
    expect(stato({ ...s, fondamenta: { ...vuote, incassoAnnuoEuro: 150_000, venditeOnlineAnnoCents: 200_000 } }, 'vendite_un_percento')).toBe('si');
  });

  // Quarto collaudo, 4/12 notte: lo stesso errore con poche vendite online, il caso dei negozi appena partiti.
  it('«150» scritto per 150 mila con 100 euro venduti: nessun punto; chi vende solo online sì, anche coi centesimi', () => {
    const nuovo = { ...gratis, haVenduto: true, fondamenta: { ...vuote, incassoAnnuoEuro: 150, venditeOnlineAnnoCents: 10_000 } };
    expect(stato(nuovo, 'vendite_un_percento')).toBe('a_meta');
    expect(stato(nuovo, 'vendite_privati')).toBe('a_meta');
    expect(dodiciVoci(nuovo).righe.find((r) => r.voce === 'vendite_un_percento')!.spiegazione).toMatch(/le migliaia si scrivono col punto/);
    // Vende solo online: 15.000,50 euro venduti, «15.000» scritto (il modulo toglie i centesimi).
    expect(stato({ ...nuovo, fondamenta: { ...vuote, incassoAnnuoEuro: 15_000, venditeOnlineAnnoCents: 1_500_050 } }, 'vendite_un_percento')).toBe('si');
    // Sotto i mille euro, ma tutto venduto online: vale.
    expect(stato({ ...nuovo, fondamenta: { ...vuote, incassoAnnuoEuro: 800, venditeOnlineAnnoCents: 79_500 } }, 'vendite_un_percento')).toBe('si');
  });

  it('vendite pagate nell’anno valgono «ha venduto», anche se il conto degli ordini non è arrivato', () => {
    const conVendite = dodiciVoci({ ...gratis, haVenduto: null, fondamenta: { venditeOnlineAnnoCents: 30_000 } as never });
    const riga = conVendite.righe.find((r) => r.voce === 'vendite_privati')!;
    expect(riga.spiegazione).not.toMatch(/non risultano vendite/);
    expect(stato({ ...gratis, haVenduto: null, fondamenta: { venditeOnlineAnnoCents: 30_000 } as never }, 'clienti')).toBe('si');
    expect(stato({ ...gratis, haVenduto: null, fondamenta: { venditeOnlineAnnoCents: 0 } as never }, 'clienti')).toBe('a_meta');
  });

  it('un profilo social scritto al posto del sito vale comunque come social', () => {
    expect(stato({ ...gratis, sitoWeb: 'https://www.facebook.com/panequotidianopc' }, 'social')).toBe('si');
    expect(stato({ ...gratis, sitoWeb: 'https://www.amazon.it/s?me=A1' }, 'social')).toBe('con_abbonamento');
  });

  it('«scrivi qui sotto» solo quando il modulo qui sotto c’è', () => {
    const testi = (s: SegnaliNegozio) => dodiciVoci(s).righe.map((r) => r.spiegazione).join(' \n ');
    expect(testi({ ...forno, fondamenta: vuote })).not.toMatch(/qui sotto/);
    expect(testi({ ...forno, fondamenta: vuote, moduloNumeri: true })).toMatch(/qui sotto/);
    // Senza modulo le voci restano le stesse: cambia solo la frase.
    expect(stato({ ...forno, fondamenta: vuote }, 'collaboratori')).toBe('dipende_da_te');
    expect(stato({ ...forno, fondamenta: vuote }, 'linea')).toBe('dipende_da_te');
  });

  it('con l’incasso scritto ma le vendite non lette, non chiede di riscrivere l’incasso', () => {
    const s = { ...forno, moduloNumeri: true, fondamenta: { ...vuote, incassoAnnuoEuro: 150_000 } };
    const spiegazione = dodiciVoci(s).righe.find((r) => r.voce === 'vendite_un_percento')!.spiegazione;
    expect(spiegazione).not.toMatch(/quanto incassi/);
    expect(spiegazione).toMatch(/non sono riuscito a leggerle/);
  });

  it('il servizio completo dice cosa manca davvero', () => {
    const spiega = (s: SegnaliNegozio) => dodiciVoci(s).righe.find((r) => r.voce === 'servizio_pagato_avanzato')!.spiegazione;
    const pagato = { ...forno, abbonamento: 'pagato' as const };
    expect(spiega({ ...pagato, haVenduto: false, fondamenta: { ...vuote, gestionaleConCassa: true } })).toMatch(/manca la gestione dei clienti\./);
    expect(spiega({ ...pagato, fondamenta: vuote })).toMatch(/manca il gestionale collegato alla cassa\./);
    expect(spiega({ ...pagato, haVenduto: false, fondamenta: vuote })).toMatch(/manca la gestione dei clienti e il gestionale/);
  });

  it('«non so» se ha venduto non vale come clienti né come servizio completo', () => {
    const nonSo = { ...forno, haVenduto: null, abbonamento: 'pagato' as const, fondamenta: { ...vuote, gestionaleConCassa: true } };
    expect(stato(nonSo, 'clienti')).toBe('a_meta');
    expect(stato(nonSo, 'servizio_pagato_avanzato')).toBe('a_meta');
  });

  it('con due collaboratori entrati su sei persone non dice «entra solo il titolare»', () => {
    const s = { ...forno, fondamenta: { ...vuote, personeCheLavorano: 6, collaboratoriAttivi: 2 } };
    expect(dodiciVoci(s).righe.find((r) => r.voce === 'collaboratori')!.spiegazione).toMatch(/entrate in 3/);
  });

  it('nemmeno i testi nuovi parlano di tecnologia o di intelligenza artificiale', () => {
    const testi = [
      { ...forno, fondamenta: vuote },
      { ...forno, fondamenta: vuote, moduloNumeri: true, sitoWeb: 'https://www.facebook.com/x' },
      { ...forno, abbonamento: 'pagato' as const, fondamenta: { incassoAnnuoEuro: 10, venditeOnlineAnnoCents: 5, lineaMbps: 10, personeCheLavorano: 4, collaboratoriAttivi: 0, gestionaleConCassa: false, schedaDallaFotoUsata: false } },
    ].flatMap((s) => dodiciVoci(s).righe).flatMap((r) => [r.titolo, r.spiegazione]).join(' \n ');
    expect(testi).not.toMatch(/tecnologi|intelligenza artificiale/i);
    expect(testi).not.toMatch(/\b(IA|AI)\b/);
  });
});
