import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * 28/11/2026 — Il sito del cliente, online al sì del titolare.
 *  - verso le 14:10, Nicola: «non mi è uscito il sito … deve essere già su Vercel il sito del cliente che ha
 *    accettato». Prima usciva l'elenco dei testi con «da confermare».
 *  - verso le 15:30: il primo sito automatico «non è bello … anche la versione base è molto meglio … crea qualcosa che
 *    spiega come deve essere strutturato un sito in base all'abbonamento e segui quella linea». Da qui lo standard
 *    (lib/agenzia/sito-finito/standard.ts) e queste prove: ogni abbonamento ha le sue pagine, ogni sito ha tutto
 *    quello che ha il sito Business del Caffè di Piacenza, nessuna frase da bozza, i dati veri del negozio, la firma
 *    dell'armonia, l'indirizzo che si trova e la rotta che lo serve (e che non mostra chi non deve).
 */

// I testi veri che l'AD ha scritto per Raquel Cafè il 28/11 alle 13:29 (ordine 61b0a947, colonna `sito`).
const PAGINE_RAQUEL = [
  { titolo: 'Home', percorso: '/', sezioni: [
    { titolo: 'Benvenuti da Raquel Cafè', testo: 'Un bar rosa nel cuore di Piacenza, in Piazza Duomo. Qui trovate colazione, pranzo veloce e aperitivo, in un locale curato e facile da riconoscere.', stato: 'da_confermare' as const },
    { titolo: "Dalla colazione all'aperitivo", testo: "La giornata comincia con caffè e brioche. A pranzo c'è qualcosa di veloce. Verso sera arriva l'aperitivo, da gustare guardando la piazza.", stato: 'da_confermare' as const },
    { titolo: 'Passate a trovarci', testo: 'Siete in giro per il centro o in visita a Piacenza? Fermatevi da noi per una pausa. Orari: da confermare col titolare.', stato: 'da_confermare' as const },
  ] },
  { titolo: 'Chi siamo e cosa offriamo', percorso: '/chi-siamo', sezioni: [
    { titolo: 'Il nostro locale', testo: 'Raquel Cafè è una caffetteria dal colore rosa, accogliente e ben tenuta. Ci piace accogliere chi entra con gentilezza.', stato: 'da_confermare' as const },
    { titolo: 'Colazione e brioche', testo: "Al mattino trovate caffè e brioche per iniziare bene la giornata. L'elenco dei prodotti sarà confermato dal titolare prima della pubblicazione.", stato: 'da_confermare' as const },
    { titolo: 'Pranzo veloce', testo: 'Per chi ha poco tempo, proponiamo piatti semplici da gustare con calma o in fretta. Il menu del pranzo sarà inserito dopo la conferma col titolare.', stato: 'da_confermare' as const },
    { titolo: 'Aperitivo in piazza', testo: "A fine giornata l'aperitivo è il momento giusto per trovarsi con gli amici. Le proposte e le eventuali offerte: da confermare col titolare.", stato: 'da_confermare' as const },
  ] },
  { titolo: 'Dove siamo e contatti', percorso: '/dove-siamo', sezioni: [
    { titolo: 'Come raggiungerci', testo: 'Siamo in Piazza Duomo, 23, a Piacenza. Il locale è proprio sulla piazza, a pochi passi dalla cattedrale.', stato: 'da_confermare' as const },
    { titolo: 'Orari e contatti', testo: 'Orari di apertura: da confermare col titolare. Telefono: da confermare col titolare. Email e profili social: da confermare col titolare.', stato: 'da_confermare' as const },
  ] },
];

// Un contenuto nella forma nuova, come lo scrive l'AD col compito del 28/11 pomeriggio.
const CONTENUTO = {
  occhiello: 'colazioni · pranzi veloci · aperitivi',
  titolo: 'Il bar rosa di Piazza Duomo',
  sottotitolo: 'Caffè e brioche al mattino, un pranzo veloce a mezzogiorno e l’aperitivo la sera.',
  momentiTitolo: 'Dalla colazione all’aperitivo',
  momentiIntro: 'Tre momenti della giornata, sempre nello stesso posto.',
  momenti: [
    { titolo: 'Colazione', testo: 'Il caffè e una brioche per cominciare bene.', disegno: 'cornetto' as const },
    { titolo: 'Pranzo veloce', testo: 'Piatti semplici per chi ha poco tempo.', disegno: 'panino' as const },
    { titolo: 'Aperitivo', testo: 'Un aperitivo con gli amici guardando la piazza.', disegno: 'calice' as const },
  ],
  perche: [
    { titolo: 'Proprio sulla piazza', testo: 'Siamo in Piazza Duomo, a pochi passi dalla cattedrale.' },
    { titolo: 'Dalla mattina alla sera', testo: 'Colazione, pranzo e aperitivo in un posto solo.' },
    { titolo: 'Un bar che si riconosce', testo: 'Il rosa del locale lo vedi da lontano.' },
  ],
  locale: { titolo: 'Il nostro locale', paragrafi: ['Una caffetteria rosa, accogliente e ben tenuta, nel cuore di Piacenza.'] },
  offerta: [
    { categoria: 'Colazione', descrizione: 'Caffè, cappuccino e brioche.', voci: [], disegno: 'cornetto' as const },
    { categoria: 'Aperitivo', descrizione: 'Il momento per trovarsi la sera.', voci: [], disegno: 'calice' as const },
  ],
  citta: { titolo: 'In Piazza Duomo', paragrafi: ['Il locale è sulla piazza della cattedrale, nel centro storico.'], vicino: ['Duomo di Piacenza', 'Piazza Cavalli'] },
  comeArrivare: 'Siamo in Piazza Duomo 23, proprio sulla piazza.',
  novita: { titolo: 'Dicembre in centro', paragrafi: ['A dicembre il centro si riempie di luci: il periodo giusto per una cioccolata calda.'] },
  domande: [{ domanda: 'Dove siete?', risposta: 'In Piazza Duomo 23, a Piacenza.' }],
  palette: 'rosa' as const,
};

const SELLER = 'ffb27af9-ad17-42a5-8215-a7ad3dfe0224';
const ORARI = { mon: [['07:00', '20:00']], tue: [['07:00', '20:00']], wed: [['07:00', '20:00']], thu: [['07:00', '20:00']], fri: [['07:00', '20:00']], sat: [['07:30', '20:00']], sun: [] };
// Sabato 28/11/2026 alle 15:00 di Piacenza: aperto, «oggi» è sabato.
const SABATO_POMERIGGIO = Date.UTC(2026, 10, 28, 14);

const { paginaDelSito, pagineDelSito, testoPubblico, paginePubbliche, fotoDalNegozio } = await import('@/lib/agenzia/sito-finito/costruisci');
const { STANDARD, OGNI_SITO_HA } = await import('@/lib/agenzia/sito-finito/standard');
const { percorsoDelSito, leggiIndirizzo, intervalloDelPrefisso } = await import('@/lib/agenzia/sito-finito/indirizzo');
const { sitoDallaRisposta } = await import('@/lib/agenzia/sito-dell-ordine-ad');

type Dati = Parameters<typeof paginaDelSito>[0];
const dati = (piu: Partial<Dati> = {}): Dati => ({
  nome: 'Raquel 💗 Cafè',
  sottotitolo: 'Caffetteria rosa in Piazza Duomo a Piacenza: colazione, pranzo veloce e aperitivo.',
  fascia: 'business',
  contenuto: null,
  citta: 'Piacenza',
  indirizzo: 'Piazza Duomo, 23, 29121 Piacenza PC',
  telefono: null,
  orari: null,
  social: [],
  logo: null,
  foto: [],
  colore: null,
  vetrina: null,
  nascita: '2026-11-28',
  pagine: PAGINE_RAQUEL,
  eventi: [],
  base: '/sito/raquel-cafe-ffb27af9',
  ...piu,
});

describe('lo standard: ogni abbonamento ha le sue pagine', () => {
  it('Base una pagina, Business cinque, Premium sette, con le facoltative solo se hanno qualcosa di vero', () => {
    const pieno = { contenuto: CONTENUTO, eventi: [{ data: '2026-12-06', testo: 'Mercati di Natale in Piazza Duomo' }] };
    expect(pagineDelSito(dati({ ...pieno, fascia: 'base' })).map((p) => p.titolo)).toEqual(['Home']);
    expect(pagineDelSito(dati({ ...pieno, fascia: 'business' })).map((p) => p.titolo)).toEqual(['Home', 'Il locale', 'Cosa offriamo', 'In città', 'Contatti']);
    expect(pagineDelSito(dati({ ...pieno, fascia: 'premium' })).map((p) => p.titolo)).toEqual(['Home', 'Il locale', 'Cosa offriamo', 'Novità', 'In città', 'Domande', 'Contatti']);
    // Senza città, novità, domande ed eventi le pagine facoltative non nascono vuote.
    const scarno = { ...CONTENUTO, citta: null, novita: null, domande: [] };
    expect(pagineDelSito(dati({ contenuto: scarno, fascia: 'premium' })).map((p) => p.titolo)).toEqual(['Home', 'Il locale', 'Cosa offriamo', 'Contatti']);
    expect(STANDARD.base).toHaveLength(1);
  });

  for (const fascia of ['base', 'business', 'premium'] as const) {
    it(`${fascia}: la home ha tutto il minimo di ogni sito (${OGNI_SITO_HA.length} punti)`, () => {
      const h = paginaDelSito(dati({ fascia, contenuto: CONTENUTO, telefono: '0523 123456', orari: ORARI }), '/', SABATO_POMERIGGIO)!;
      expect(h).toMatch(/<header class="testata">[\s\S]*Raquel 💗 Cafè[\s\S]*href="tel:0523123456">Chiama<\/a>/);
      expect(h).toContain('<p class="occhiello">colazioni · pranzi veloci · aperitivi</p>');
      expect(h).toContain('<h1>Il bar rosa di Piazza Duomo</h1>');
      expect(h).toContain('Guarda cosa offriamo');
      expect(h.match(/<article class="scheda entra"/g)).toHaveLength(3);
      expect(h).toContain('/siti/disegni/cornetto.png');
      expect(h).toMatch(/<section class="striscia"/);
      expect(h).toContain('Indicazioni');
      expect(h).toContain('<p class="stato aperto">');
      expect(h).toContain('Aperto ora · chiude alle 20:00');
      expect(h).toContain('<tr class="oggi"><th scope="row">Sabato <span>(oggi)</span></th><td>07:30–20:00</td></tr>');
      expect(h).toMatch(/<div class="barra-telefono"><a class="pulsante" href="tel:0523123456">Chiama<\/a><a class="pulsante chiaro"[^>]*>Indicazioni<\/a><\/div>/);
      expect(h).toContain('<footer class="piede">');
      expect(h).toMatch(/<title>Raquel 💗 Cafè · Piacenza<\/title>/);
      expect(h).toContain('<meta name="description"');
      expect(h).toContain('<script type="application/ld+json">{"@context":"https://schema.org","@type":"LocalBusiness"');
    });
  }

  it('Business: il menu porta alle cinque pagine, e ognuna risponde', () => {
    const d = dati({ contenuto: CONTENUTO, eventi: [{ data: '2026-12-06', testo: 'Mercati di Natale in Piazza Duomo' }] });
    const casa = paginaDelSito(d, '/')!;
    for (const p of ['/il-locale', '/cosa-offriamo', '/in-citta', '/contatti']) {
      expect(casa).toContain(`href="/sito/raquel-cafe-ffb27af9${p}"`);
      expect(paginaDelSito(d, p)).toBeTruthy();
    }
    expect(paginaDelSito(d, '/in-citta')).toContain('Mercati di Natale in Piazza Duomo');
    expect(paginaDelSito(d, '/novita')).toBeNull();
  });
});

describe('i siti scritti la mattina, coi soli testi a pagine (Raquel Cafè oggi)', () => {
  const d = dati();
  it('diventano un sito Business vero: momenti dalla colazione all’aperitivo, il locale, l’offerta, i contatti', () => {
    expect(pagineDelSito(d).map((p) => p.titolo)).toEqual(['Home', 'Il locale', 'Cosa offriamo', 'Contatti']);
    const casa = paginaDelSito(d, '/')!;
    expect(casa).toContain('<h2 id="momenti">Dalla colazione all&#39;aperitivo</h2>');
    expect(casa.match(/<article class="scheda entra"/g)).toHaveLength(3);
    expect(casa).toContain('colazioni · pranzi · aperitivi');
    // «un bar rosa»: la tavolozza rosa.
    expect(casa).toContain('--marchio:#A63D57');
  });
  it('nessuna pagina dice «da confermare», «titolare» o «pubblicazione»', () => {
    for (const p of pagineDelSito(d)) expect(paginaDelSito(d, p.percorso)).not.toMatch(/confermar|titolare|pubblicazion|metteremo/i);
  });
});

describe('collaudo del 28/11 pomeriggio: i buchi dello standard', () => {
  const sez = (titolo: string, testo: string) => ({ titolo, testo, stato: 'da_confermare' as const });
  it('i testi vecchi di un’attività senza parole da bar non perdono sezioni (il parrucchiere)', () => {
    const pagine = [
      { titolo: 'Home', percorso: '/', sezioni: [sez('Benvenuti', 'Un salone nel centro di Piacenza, curato e accogliente.')] },
      { titolo: 'Servizi', percorso: '/servizi', sezioni: [sez('Taglio e piega', 'Taglio su misura e piega per ogni occasione.'), sez('Colore', 'Colore e riflessi con prodotti delicati.'), sez('Barba', 'Rasatura e cura della barba.')] },
    ];
    const d = dati({ nome: 'Salone Prova', pagine, fascia: 'business' });
    const casa = paginaDelSito(d, '/')!;
    expect(casa.match(/<article class="scheda entra"/g)).toHaveLength(3);
    for (const t of ['Taglio e piega', 'Colore', 'Barba']) expect(casa).toContain(t);
    expect(casa).toMatch(/<p class="occhiello">[^<]+<\/p>/);
    expect(paginaDelSito(d, '/il-locale')).toContain('Un salone nel centro di Piacenza');
  });
  it('«scaffali» non fa un bar; «floreali» è un fiore; le birre hanno il calice', async () => {
    const { disegnoPer } = await import('@/lib/agenzia/sito-finito/disegni');
    expect(disegnoPer('Scaffali pieni di attrezzi')).toBe('stella');
    expect(disegnoPer('Matrimoni ed eventi floreali')).toBe('fiore');
    expect(disegnoPer('Birre artigianali da bere con la pizza')).toBe('calice');
  });
  it('niente da offrire: niente pagina «Cosa offriamo» e nessun pulsante verso un’ancora che non c’è', () => {
    const vuoto = { ...CONTENUTO, momenti: [], offerta: [] };
    expect(pagineDelSito(dati({ contenuto: vuoto })).map((p) => p.titolo)).not.toContain('Cosa offriamo');
    const base = paginaDelSito(dati({ contenuto: vuoto, fascia: 'base' }), '/')!;
    expect(base).not.toContain('href="#offerta"');
    expect(base).not.toContain('Guarda cosa offriamo');
  });
  it('il carattere del testo è 16, non 17 (numero vietato dall’armonia)', () => {
    const h = paginaDelSito(dati({ contenuto: CONTENUTO }), '/')!;
    expect(h).toContain('font:400 16px/1.618 "Inter"');
    expect(h).not.toMatch(/\b17px/);
  });
});

describe('niente frasi da bozza', () => {
  it('toglie solo le frasi da bozza e tiene le altre', () => {
    expect(testoPubblico('Fermatevi da noi per una pausa. Orari: da confermare col titolare.')).toBe('Fermatevi da noi per una pausa.');
    for (const buona of ['Il titolare vi accoglie ogni mattina.', 'Prenotazione confermata in pochi minuti.', 'La pubblicazione dei nostri libri preferiti.']) expect(testoPubblico(buona)).toBe(buona);
    for (const bozza of ['Il menu verrà aggiunto a breve.', 'Prezzi: [da inserire].', 'Il menu è in arrivo.', 'Presto potrete prenotare online.', 'Orari da definire.', 'Le foto arriveranno dopo la visita.']) expect(testoPubblico(bozza)).toBe('');
  });
  it('una sezione fatta solo di «da confermare» sparisce', () => {
    expect(paginePubbliche(PAGINE_RAQUEL)[2].sezioni.map((s) => s.titolo)).toEqual(['Come raggiungerci']);
  });
  it('anche i contenuti nella forma nuova passano dal filtro', () => {
    const h = paginaDelSito(dati({ contenuto: { ...CONTENUTO, sottotitolo: 'Testi da confermare col titolare.' } }), '/')!;
    expect(h).not.toMatch(/confermar/i);
  });
});

describe('sicurezza e dati veri', () => {
  it('un nome o un testo con codice dentro si scrive come testo, anche nei dati per Google', () => {
    const h = paginaDelSito(dati({ nome: 'Bar </script><script>alert(1)</script>', contenuto: CONTENUTO }), '/')!;
    expect(h).not.toContain('<script>alert(1)');
    expect(h.match(/<script/g)).toHaveLength(1);
    expect(h).toContain('\\u003c/script>');
  });
  it('logo e foto solo https; con le foto vere la copertina le usa', () => {
    const foto = fotoDalNegozio(['http://a.it/x.jpg', { url: 'https://a.it/y.jpg' }, 'https://a.it/v.mp4']);
    expect(foto).toEqual(['https://a.it/y.jpg']);
    const h = paginaDelSito(dati({ logo: 'javascript:alert(1)', foto, contenuto: CONTENUTO }), '/')!;
    expect(h).not.toContain('javascript:');
    expect(h).toContain('<div class="vista con-foto"><img class="grande" src="https://a.it/y.jpg"');
  });
  it('senza telefono: niente «Chiama», in alto «Come arrivare»; senza orari niente «Aperto ora»', () => {
    const h = paginaDelSito(dati({ contenuto: CONTENUTO }), '/')!;
    expect(h).not.toContain('>Chiama<');
    expect(h).toMatch(/<header class="testata">[\s\S]*>Come arrivare<\/a>/);
    expect(h).not.toContain('class="stato');
  });
  it('l’armonia c’è: i token della firma, la trama muta al 6% solo sui bordi, la luna, ferma per chi chiede meno movimento', () => {
    const h = paginaDelSito(dati({ contenuto: CONTENUTO }), '/')!;
    expect(h).toMatch(/--armonia-tono:hsl\(/);
    expect(h).toMatch(/<svg class="trama" aria-hidden="true"/);
    expect(h).toMatch(/\.trama\{[^}]*opacity:\.06/);
    expect(h).toMatch(/mask-image:linear-gradient\(90deg,#000,transparent 8%,transparent 92%,#000\)/);
    expect(h).toMatch(/<svg class="luna" aria-hidden="true"/);
    expect(h).toContain('@media (prefers-reduced-motion:reduce){.entra{animation:none}');
  });
  it('il colore del marchio scelto dal negozio comanda sulla tavolozza', () => {
    expect(paginaDelSito(dati({ contenuto: CONTENUTO, colore: '#456236' }), '/')).toContain('--marchio:#456236');
  });
});

describe('la risposta dell’AD nella forma nuova', () => {
  const risposta = (contenuto: Record<string, unknown>) => ({
    sottotitolo: 'Bar rosa in Piazza Duomo',
    contenuto: {
      occhiello: CONTENUTO.occhiello, titolo: CONTENUTO.titolo, sottotitolo: CONTENUTO.sottotitolo, momenti_titolo: CONTENUTO.momentiTitolo, momenti_intro: CONTENUTO.momentiIntro,
      momenti: CONTENUTO.momenti, perche: CONTENUTO.perche, locale: CONTENUTO.locale, offerta: CONTENUTO.offerta, citta: CONTENUTO.citta,
      come_arrivare: CONTENUTO.comeArrivare, novita: CONTENUTO.novita, domande: CONTENUTO.domande, palette: 'rosa', ...contenuto,
    },
    da_confermare: [{ voce: 'Orari', perche: 'non li abbiamo' }], fonti: [], note: [],
  });
  it('passa, si salva col contenuto e con le pagine dello standard; novità e domande solo nel Premium', () => {
    const e = sitoDallaRisposta(risposta({}), 'business', 'Raquel 💗 Cafè');
    if (!e.ok) throw new Error(e.motivo);
    expect(e.sito.contenuto?.titolo).toBe('Il bar rosa di Piazza Duomo');
    expect(e.sito.contenuto?.novita).toBeNull();
    expect(e.sito.contenuto?.domande).toEqual([]);
    expect(e.sito.pagine.map((p) => p.percorso)).toEqual(['/', '/il-locale', '/cosa-offriamo', '/in-citta', '/contatti']);
    const p = sitoDallaRisposta(risposta({}), 'premium', 'Raquel 💗 Cafè');
    if (!p.ok) throw new Error(p.motivo);
    expect(p.sito.contenuto?.domande).toHaveLength(1);
  });
  it('un prezzo, un orario o un nome di persona nel contenuto: scartata intera', () => {
    expect(sitoDallaRisposta(risposta({ perche: [{ titolo: 'Prezzi bassi', testo: 'Il cappuccino costa 1,50 €.' }] }), 'business', 'Raquel').ok).toBe(false);
    expect(sitoDallaRisposta(risposta({ come_arrivare: 'Aperti dalle 7:00 alle 20:00 in Piazza Duomo.' }), 'business', 'Raquel').ok).toBe(false);
  });
  it('una frase corta o un elenco troppo lungo non buttano la risposta: si tiene, e si taglia', () => {
    const e = sitoDallaRisposta(risposta({ perche: [{ titolo: 'Comodo', testo: 'Comodo.' }], momenti: [...CONTENUTO.momenti, { titolo: 'Quarta', testo: 'Una scheda in più.', disegno: 'stella' }] }), 'business', 'Raquel');
    if (!e.ok) throw new Error(e.motivo);
    expect(e.sito.contenuto?.momenti).toHaveLength(3);
    expect(e.sito.contenuto?.perche[0].testo).toBe('Comodo.');
  });
  it('gli orari scritti in altro modo e il gioco con altri nomi: scartata', () => {
    for (const t of ['Siamo aperti 7-20 in Piazza Duomo.', 'Lun-sab 7/19, domenica chiuso.', 'Vi aspettiamo dalle sette di mattina.', 'Qui trovi anche la Snai.']) {
      expect(sitoDallaRisposta(risposta({ come_arrivare: t }), 'business', 'Raquel').ok, t).toBe(false);
    }
  });
  it('un disegno fuori lista diventa quello che va col titolo; una tavolozza sconosciuta diventa crema', () => {
    const e = sitoDallaRisposta(risposta({ momenti: [{ titolo: 'Colazione', testo: 'Caffè e brioche per cominciare.', disegno: 'astronave' }], palette: 'fucsia' }), 'base', 'Raquel');
    if (!e.ok) throw new Error(e.motivo);
    expect(e.sito.contenuto?.momenti[0].disegno).toBe('cornetto');
    expect(e.sito.contenuto?.palette).toBe('crema');
  });
});

describe('l’indirizzo del sito', () => {
  it('nome leggibile + le prime 8 cifre del negozio, emoji e accenti tolti', () => {
    expect(percorsoDelSito(SELLER, 'Raquel 💗 Cafè')).toBe('/sito/raquel-cafe-ffb27af9');
    expect(percorsoDelSito('non-un-uuid', 'Bar')).toBeNull();
    expect(leggiIndirizzo('raquel-cafe-ffb27af9')).toEqual({ nome: 'raquel-cafe', prefisso: 'ffb27af9' });
    expect(leggiIndirizzo('ffb27af9')).toEqual({ nome: '', prefisso: 'ffb27af9' });
    expect(leggiIndirizzo('raquel-cafe')).toBeNull();
    expect(leggiIndirizzo("x';drop")).toBeNull();
  });
  it('l’intervallo del prefisso contiene il negozio e solo i suoi vicini di prefisso', () => {
    const { da, a } = intervalloDelPrefisso('ffb27af9');
    expect(da <= SELLER && SELLER <= a).toBe(true);
    expect('ffb27afa-0000-0000-0000-000000000000' > a).toBe(true);
  });
});

// ———————————————————————————————— chi ha un sito online: la lettura dal database

type Risposta = { data: unknown; error: null | { message: string } };
// 9/12/2026 — `pulsante`: la tabella del sito dal pulsante del negozio (999zt), che leggi.ts guarda dopo l'ordine.
const db: { ordini: Risposta; profilo: Risposta; pulsante: Risposta; filtri: string[]; archiviata: Risposta | 'lancia' } = { ordini: { data: [], error: null }, profilo: { data: null, error: null }, pulsante: { data: [], error: null }, filtri: [], archiviata: { data: false, error: null } };
const catena = (tabella: string) => {
  const c: Record<string, unknown> = {};
  const fine = () => (tabella === 'ordini_sdg' ? db.ordini : tabella === 'siti_dal_pulsante' ? db.pulsante : db.profilo);
  for (const m of ['select', 'gte', 'lte', 'eq', 'limit']) c[m] = (...a: unknown[]) => { db.filtri.push(`${tabella}.${m}(${a.join(',')})`); return c; };
  c.maybeSingle = async () => fine();
  c.then = (ok: (r: Risposta) => unknown) => Promise.resolve(fine()).then(ok);
  return c;
};
// 29/11/2026 — `attivita_archiviata` (migrazione 999zi): la domanda «è archiviata?» la decide la prova.
const rpc = async (nome: string) => {
  if (nome !== 'attivita_archiviata') return { data: null, error: { message: `funzione ${nome} non prevista` } };
  if (db.archiviata === 'lancia') throw new Error('rete caduta');
  return db.archiviata;
};
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => ({ from: (t: string) => catena(t), rpc }) }));
const { leggiSitoDelCliente, leggiSitoPerDominio, eventiDelPiano } = await import('@/lib/agenzia/sito-finito/leggi');

const PIANO = { origine: 'ad', contenuti: [
  { data: '2026-12-13', inCitta: 'Manufatto in Piazza Duomo', fonteEvento: 'https://www.comune.piacenza.it/natale' },
  { data: '2026-12-06', inCitta: 'Mercati di Natale in Piazza Duomo', fonteEvento: 'https://www.comune.piacenza.it/natale' },
  { data: '2026-12-08', inCitta: 'Un evento senza fonte', fonteEvento: null },
] };
const ordine = (piu: Record<string, unknown> = {}) => ({ seller_id: SELLER, nome_attivita: 'Raquel 💗 Cafè', fascia: 'business', dati_attivita: { servizi: ['sito_web', 'social'], citta: 'Piacenza' }, sito: { fascia: 'business', sottotitolo: 'Caffetteria rosa', pagine: PAGINE_RAQUEL }, piano: PIANO, piano_origine: 'ad', ...piu });
const profilo = (piu: Record<string, unknown> = {}) => ({ id: SELLER, store_phone: null, store_address: 'Piazza Duomo, 23, 29121 Piacenza PC', store_logo: null, store_media: [], store_hours: null, store_customization: {}, is_approved: true, approval_status: 'approved', created_at: '2026-11-28T09:19:08Z', ...piu });

describe('leggiSitoDelCliente', () => {
  beforeEach(() => { db.ordini = { data: [ordine()], error: null }; db.profilo = { data: profilo(), error: null }; db.pulsante = { data: [], error: null }; db.filtri = []; db.archiviata = { data: false, error: null }; });
  it('l’attività archiviata → nessun sito; riaperta → di nuovo online (Nicola, 29/11: si archivia, non si cancella)', async () => {
    db.archiviata = { data: true, error: null };
    expect((await leggiSitoDelCliente('raquel-cafe-ffb27af9')).stato).toBe('nessuno');
    db.archiviata = { data: false, error: null };
    expect((await leggiSitoDelCliente('raquel-cafe-ffb27af9')).stato).toBe('online');
  });
  it('se non si sa se è archiviata (funzione assente, rete caduta) il sito resta servito: un guasto non spegne i siti di tutti', async () => {
    db.archiviata = { data: null, error: { message: 'Could not find the function public.attivita_archiviata' } };
    expect((await leggiSitoDelCliente('raquel-cafe-ffb27af9')).stato).toBe('online');
    db.archiviata = 'lancia';
    expect((await leggiSitoDelCliente('raquel-cafe-ffb27af9')).stato).toBe('online');
  });
  it('ordine col sito pronto e il sito fra i servizi → online, con fascia, appuntamenti con la fonte e nessun colore imposto', async () => {
    const r = await leggiSitoDelCliente('raquel-cafe-ffb27af9');
    expect(r.stato).toBe('online');
    if (r.stato !== 'online') return;
    expect(r.dati.indirizzo).toBe('Piazza Duomo, 23, 29121 Piacenza PC');
    expect(r.dati.nascita).toBe('2026-11-28');
    expect(r.dati.base).toBe('/sito/raquel-cafe-ffb27af9');
    expect(r.dati.fascia).toBe('business');
    expect(r.dati.colore).toBeNull();
    expect(r.dati.eventi).toEqual([{ data: '2026-12-06', testo: 'Mercati di Natale in Piazza Duomo' }, { data: '2026-12-13', testo: 'Manufatto in Piazza Duomo' }]);
    expect(db.filtri).toContain('ordini_sdg.eq(sito_stato,pronto)');
  });
  // 2/12/2026 (collaudo) — Chi ha scelto solo i servizi non è sul marketplace: niente «Ordina su MyCity» nel suo sito.
  it('solo i servizi (su_mycity falso) → online, ma senza il link alla vetrina; su MyCity o niente detto → col link', async () => {
    db.profilo = { data: profilo({ su_mycity: false }), error: null };
    const fuori = await leggiSitoDelCliente('raquel-cafe-ffb27af9');
    expect(fuori.stato === 'online' && fuori.dati.vetrinaAperta).toBe(false);
    for (const su of [true, null, undefined]) {
      db.profilo = { data: profilo({ su_mycity: su }), error: null };
      const r = await leggiSitoDelCliente('raquel-cafe-ffb27af9');
      expect(r.stato === 'online' && r.dati.vetrinaAperta, String(su)).toBe(true);
    }
  });
  it('il piano fatto dal sito (non dall’AD) non porta appuntamenti', () => {
    expect(eventiDelPiano(PIANO as never, 'sito')).toEqual([]);
  });
  it('il sito non è fra i servizi scelti → nessun sito', async () => {
    db.ordini = { data: [ordine({ dati_attivita: { servizi: ['social'] } })], error: null };
    expect((await leggiSitoDelCliente('raquel-cafe-ffb27af9')).stato).toBe('nessuno');
  });
  it('il negozio è sospeso o respinto → nessun sito (collaudo 28/11: il respinto restava online)', async () => {
    db.profilo = { data: profilo({ approval_status: 'suspended' }), error: null };
    expect((await leggiSitoDelCliente('raquel-cafe-ffb27af9')).stato).toBe('nessuno');
    db.profilo = { data: profilo({ approval_status: 'rejected' }), error: null };
    expect((await leggiSitoDelCliente('raquel-cafe-ffb27af9')).stato).toBe('nessuno');
  });
  it('logo e foto entrano solo dal nostro archivio Supabase, gli unici che la sicurezza del sito lascia vedere', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abc.supabase.co');
    db.profilo = { data: profilo({ store_logo: 'https://altro.it/logo.png', store_media: ['https://abc.supabase.co/storage/v1/object/public/a.jpg', 'https://altro.it/b.jpg'] }), error: null };
    const r = await leggiSitoDelCliente('raquel-cafe-ffb27af9');
    vi.unstubAllEnvs();
    if (r.stato !== 'online') throw new Error(r.stato);
    expect(r.dati.logo).toBeNull();
    expect(r.dati.foto).toEqual(['https://abc.supabase.co/storage/v1/object/public/a.jpg']);
  });
  it('nome vecchio nell’indirizzo → rimanda a quello giusto', async () => {
    expect(await leggiSitoDelCliente('caffe-rosa-ffb27af9')).toEqual({ stato: 'altrove', percorso: '/sito/raquel-cafe-ffb27af9' });
  });
  it('nessun ordine pronto, o il database che non risponde → nessun sito, mai un errore', async () => {
    db.ordini = { data: [], error: null };
    expect((await leggiSitoDelCliente('raquel-cafe-ffb27af9')).stato).toBe('nessuno');
    db.ordini = { data: null, error: { message: 'guasto' } };
    expect((await leggiSitoDelCliente('raquel-cafe-ffb27af9')).stato).toBe('nessuno');
  });
});

// ———————————————————————————————— il sito dal pulsante del negozio (9/12/2026, migrazione 999zt)

/**
 * Nicola, 9/12 verso le 23:10: il negozio preme «Genera il mio sito», l'AD lo scrive e il sito va online subito, allo
 * stesso indirizzo `/sito/<nome>-<8 cifre>`. Se il negozio ha anche il sito dell'ordine di SDG, vince quello.
 */
const SITO_DEL_PULSANTE = { origine: 'ad', fascia: 'premium', sottotitolo: 'Il sito del pulsante', pagine: [{ titolo: 'Home', percorso: '/', sezioni: [{ titolo: 'Benvenuti', testo: 'Un bar in centro.', stato: 'da_confermare' }] }], daConfermare: [], fonti: [], note: [], pubblicata: false };
const rigaPulsante = (piu: Record<string, unknown> = {}) => ({ seller_id: SELLER, nome_attivita: 'Raquel 💗 Cafè', sito: SITO_DEL_PULSANTE, ...piu });
// Il resto del sito del pulsante, senza le pagine: le pagine le mette ogni caso, o non le mette.
const { pagine: _pagine, ...SENZA_PAGINE } = SITO_DEL_PULSANTE;
const CASI_ONLINE = JSON.parse(readFileSync(new URL('../../fixtures/sito-online-casi.json', import.meta.url), 'utf8')) as Array<{ caso: string; sito: unknown; online: boolean }>;

describe('il sito dal pulsante del negozio', () => {
  beforeEach(() => { db.ordini = { data: [], error: null }; db.profilo = { data: profilo({ city: 'Piacenza' }), error: null }; db.pulsante = { data: [rigaPulsante()], error: null }; db.filtri = []; db.archiviata = { data: false, error: null }; });

  it('senza ordine, il sito pubblico serve il sito del pulsante, con la fascia del sito online e la città del negozio', async () => {
    const r = await leggiSitoDelCliente('raquel-cafe-ffb27af9');
    if (r.stato !== 'online') throw new Error(r.stato);
    expect(r.dati.sottotitolo).toBe('Il sito del pulsante');
    expect(r.dati.fascia).toBe('premium');
    expect(r.dati.citta).toBe('Piacenza');
    expect(r.dati.base).toBe('/sito/raquel-cafe-ffb27af9');
    expect(r.dati.eventi).toEqual([]);
  });
  it('se il negozio ha tutti e due, vince il sito dell’ordine', async () => {
    db.ordini = { data: [ordine()], error: null };
    const r = await leggiSitoDelCliente('raquel-cafe-ffb27af9');
    if (r.stato !== 'online') throw new Error(r.stato);
    expect(r.dati.sottotitolo).toBe('Caffetteria rosa');
    expect(r.dati.fascia).toBe('business');
  });
  it('un ordine che il sito non lo porta (sito fuori dai servizi scelti) lascia il posto al sito del pulsante', async () => {
    db.ordini = { data: [ordine({ dati_attivita: { servizi: ['social'] } })], error: null };
    const r = await leggiSitoDelCliente('raquel-cafe-ffb27af9');
    expect(r.stato === 'online' && r.dati.sottotitolo).toBe('Il sito del pulsante');
  });
  it('gli stessi controlli: sospeso, respinto o archiviato → nessun sito', async () => {
    for (const approval_status of ['suspended', 'rejected']) {
      db.profilo = { data: profilo({ approval_status }), error: null };
      expect((await leggiSitoDelCliente('raquel-cafe-ffb27af9')).stato, approval_status).toBe('nessuno');
    }
    db.profilo = { data: profilo(), error: null };
    db.archiviata = { data: true, error: null };
    expect((await leggiSitoDelCliente('raquel-cafe-ffb27af9')).stato).toBe('nessuno');
  });
  it('una riga senza sito (la prima richiesta è ancora in corso, o è andata storta) non è online', async () => {
    db.pulsante = { data: [rigaPulsante({ sito: null })], error: null };
    expect((await leggiSitoDelCliente('raquel-cafe-ffb27af9')).stato).toBe('nessuno');
  });
  // Ottavo collaudo (A2): l'indirizzo pubblico usa la stessa definizione di «online» del riquadro, del preventivo e
  // del filtro sul database: i 12 casi di tests/fixtures/sito-online-casi.json, gli stessi della prova SQL.
  it.each(CASI_ONLINE.map((c) => [c.caso, c.sito, c.online] as const))('A2, «%s»: /sito lo serve solo se è online per il riquadro', async (_c, sito, online) => {
    db.pulsante = { data: [rigaPulsante({ sito: sito === null ? null : { ...SENZA_PAGINE, ...(sito as object) } })], error: null };
    expect((await leggiSitoDelCliente('raquel-cafe-ffb27af9')).stato).toBe(online ? 'online' : 'nessuno');
  });
  it('nome vecchio nell’indirizzo → rimanda a quello giusto; tabella che non c’è ancora → nessun sito', async () => {
    expect(await leggiSitoDelCliente('caffe-rosa-ffb27af9')).toEqual({ stato: 'altrove', percorso: '/sito/raquel-cafe-ffb27af9' });
    db.pulsante = { data: null, error: { message: 'relation "public.siti_dal_pulsante" does not exist' } };
    expect((await leggiSitoDelCliente('raquel-cafe-ffb27af9')).stato).toBe('nessuno');
  });
});

// Nono collaudo (A-7), 10/12/2026: il sito sul dominio tutto suo del negozio (`nome.vercel.app`) usa la stessa
// definizione di «online» degli altri. Nessuna prova chiamava `leggiSitoPerDominio`: il collaudatore 8-A ha cambiato
// `if (!haPagine(o.sito))` in `if (!o.sito)` e le prove restavano verdi. Qui i 12 casi della tabella comune.
describe('il sito sul dominio tutto suo del negozio', () => {
  const DOMINIO = 'raquel-cafe.vercel.app';
  const { pagine: _p, ...SITO_SENZA_PAGINE } = ordine().sito as Record<string, unknown>;
  beforeEach(() => { db.ordini = { data: [ordine()], error: null }; db.profilo = { data: profilo(), error: null }; db.pulsante = { data: [], error: null }; db.filtri = []; db.archiviata = { data: false, error: null }; });

  it('controprova: l’ordine col sito pronto e con quel dominio è online, alla radice del dominio', async () => {
    const r = await leggiSitoPerDominio(DOMINIO);
    if (r.stato !== 'online') throw new Error(r.stato);
    expect(r.dati.base).toBe('');
    expect(db.filtri).toContain(`ordini_sdg.eq(sito_dominio,${DOMINIO})`);
    expect(db.filtri).toContain('ordini_sdg.eq(sito_stato,pronto)');
  });
  it.each(CASI_ONLINE.map((c) => [c.caso, c.sito, c.online] as const))('A-7, «%s»: il dominio lo serve solo se è online per il riquadro', async (_c, sito, online) => {
    db.ordini = { data: [ordine({ sito: sito === null ? null : { ...SITO_SENZA_PAGINE, ...(sito as object) } })], error: null };
    expect((await leggiSitoPerDominio(DOMINIO)).stato).toBe(online ? 'online' : 'nessuno');
  });
  it('un indirizzo del marketplace non è il dominio di un negozio, e non legge niente', async () => {
    for (const host of ['mycity.vercel.app', 'mycity-git-main-nicolaerotarus-projects.vercel.app', 'www.mycity-marketplace.com']) {
      db.filtri = [];
      expect((await leggiSitoPerDominio(host)).stato, host).toBe('nessuno');
      expect(db.filtri, host).toEqual([]);
    }
  });
});

const { GET } = await import('@/app/sito/[indirizzo]/[[...pagina]]/route');
describe('la rotta /sito', () => {
  const chiedi = (indirizzo: string, pagina?: string[]) => GET(new Request(`https://www.mycity-marketplace.com/sito/${indirizzo}${pagina ? `/${pagina.join('/')}` : ''}`), { params: Promise.resolve({ indirizzo, pagina }) });
  beforeEach(() => { db.ordini = { data: [ordine()], error: null }; db.profilo = { data: profilo(), error: null }; });
  it('la home: 200, HTML, noindex', async () => {
    const r = await chiedi('raquel-cafe-ffb27af9');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/html');
    expect(r.headers.get('x-robots-tag')).toBe('noindex');
    expect(await r.text()).toContain('Raquel 💗 Cafè');
  });
  it('le pagine dello standard: 200; una pagina che non c’è o due livelli: 404', async () => {
    expect((await chiedi('raquel-cafe-ffb27af9', ['il-locale'])).status).toBe(200);
    expect((await chiedi('raquel-cafe-ffb27af9', ['contatti'])).status).toBe(200);
    expect((await chiedi('raquel-cafe-ffb27af9', ['menu'])).status).toBe(404);
    expect((await chiedi('raquel-cafe-ffb27af9', ['a', 'b'])).status).toBe(404);
  });
  it('le pagine del primo sito portano (308) a quelle nuove; il nome vecchio anche', async () => {
    const r = await chiedi('raquel-cafe-ffb27af9', ['chi-siamo']);
    expect(r.status).toBe(308);
    expect(r.headers.get('location')).toBe('https://www.mycity-marketplace.com/sito/raquel-cafe-ffb27af9/il-locale');
    // Nome vecchio e pagina vecchia: due passi, prima il nome giusto, poi la pagina nuova.
    const v = await chiedi('caffe-rosa-ffb27af9', ['dove-siamo']);
    expect(v.headers.get('location')).toBe('https://www.mycity-marketplace.com/sito/raquel-cafe-ffb27af9/dove-siamo');
    const v2 = await chiedi('raquel-cafe-ffb27af9', ['dove-siamo']);
    expect(v2.headers.get('location')).toBe('https://www.mycity-marketplace.com/sito/raquel-cafe-ffb27af9/contatti');
    const n = await chiedi('caffe-rosa-ffb27af9', ['cosa-offriamo']);
    expect(n.headers.get('location')).toBe('https://www.mycity-marketplace.com/sito/raquel-cafe-ffb27af9/cosa-offriamo');
  });
  it('sul Base (una pagina sola) i vecchi percorsi portano alla home e ai contatti, mai a una pagina che non c’è', async () => {
    db.ordini = { data: [ordine({ fascia: 'base', sito: { fascia: 'base', sottotitolo: 'Caffetteria rosa', pagine: [PAGINE_RAQUEL[0]] } })], error: null };
    const a = await chiedi('raquel-cafe-ffb27af9', ['chi-siamo']);
    expect(a.headers.get('location')).toBe('https://www.mycity-marketplace.com/sito/raquel-cafe-ffb27af9');
    const b = await chiedi('raquel-cafe-ffb27af9', ['dove-siamo']);
    expect(b.headers.get('location')).toBe('https://www.mycity-marketplace.com/sito/raquel-cafe-ffb27af9#contatti');
  });
  it('senza sito: 404 che non resta in cache', async () => {
    db.ordini = { data: [], error: null };
    const r = await chiedi('raquel-cafe-ffb27af9');
    expect(r.status).toBe(404);
    expect(r.headers.get('cache-control')).toBe('no-store');
  });
});
