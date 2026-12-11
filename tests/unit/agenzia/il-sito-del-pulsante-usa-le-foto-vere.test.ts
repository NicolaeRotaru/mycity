import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nuovoDb, type DbFinto } from './_supabase-finto';

/**
 * IL SITO DEL PULSANTE USA LE FOTO VERE — 11/12/2026.
 *
 * Il sito vivo di Pane Quotidiano (11/12 alle 21:15): 1 foto del negozio, 5 prodotti tutti con la foto. La striscia
 * vuole 4 foto e ne aveva una: 4 riquadri disegnati. In fondo a «Contatti» un riquadro con la borsa disegnata, al
 * posto della terza foto che non c'era. «Il locale» senza galleria (vuole 2 foto).
 *
 * Adesso (lib/agenzia/sito-finito/costruisci.ts `fotoDelSito`, leggi.ts): le foto sono prima quelle del negozio, poi
 * quelle dei suoi prodotti IN VENDITA, solo dal nostro archivio, senza doppioni, al massimo 12. Dove una foto manca
 * nei siti del pulsante, la sezione si impagina senza il riquadro disegnato. I siti degli ordini di SDG restano come
 * erano (controprova in fondo): cambiare la loro faccia da soli, senza che il titolare la veda, non si fa.
 *
 * La prova passa dalla lettura vera (leggiSitoDelCliente) e dal costruttore vero (paginaDelSito), sul database finto.
 */

const ARCHIVIO = 'https://abcdefgh.supabase.co';
const foto = (n: string) => `${ARCHIVIO}/storage/v1/object/public/media/${n}.jpg`;
const NEGOZIO = 'c0b240c0-1111-4111-8111-111111111111';

const stato = vi.hoisted(() => ({ db: null as unknown as DbFinto }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/env', () => ({ env: { supabaseUrl: () => 'https://abcdefgh.supabase.co', appUrl: () => 'https://www.mycity-marketplace.com' } }));
vi.mock('@/lib/supabase/server', async () => {
  const { supabaseFinto: finto } = await import('./_supabase-finto');
  // Il finto non ha gte/lte (l'intervallo delle 8 cifre dell'indirizzo): con un negozio solo nel database non servono.
  const conIntervallo = () => {
    const base = finto(stato.db);
    return {
      rpc: async () => ({ data: false, error: null }),
      from: (t: string) => {
        const q = base.from(t) as unknown as Record<string, unknown>;
        q.gte = () => q;
        q.lte = () => q;
        return q;
      },
    };
  };
  return { getAdminSupabase: conIntervallo };
});

const { leggiSitoDelCliente } = await import('@/lib/agenzia/sito-finito/leggi');
const { paginaDelSito } = await import('@/lib/agenzia/sito-finito/costruisci');
const { percorsoDelSito } = await import('@/lib/agenzia/sito-finito/indirizzo');

const CONTENUTO = {
  occhiello: 'pane · dolci · latte', titolo: 'Il forno di quartiere', sottotitolo: 'Pane e prodotti buoni, ogni giorno.',
  momentiTitolo: 'La giornata', momentiIntro: 'Dal mattino alla sera.',
  momenti: [
    { titolo: 'Il mattino', testo: 'Il pane caldo.', disegno: 'pane' },
    { titolo: 'Il pranzo', testo: 'Qualcosa di veloce.', disegno: 'panino' },
    { titolo: 'La spesa', testo: 'I prodotti per la casa.', disegno: 'borsa' },
  ],
  perche: [{ titolo: 'Vicino a casa', testo: 'Sotto casa, in centro.' }],
  locale: { titolo: 'Il negozio', paragrafi: ['Un negozio piccolo e curato.'] },
  offerta: [{ categoria: 'Pane', descrizione: 'Il pane di ogni giorno.', voci: ['Pane'], disegno: 'pane' }],
  citta: null, comeArrivare: 'In centro a Piacenza.', novita: null, domande: [], palette: 'crema',
};
const SITO = { origine: 'ad', fascia: 'business', sottotitolo: 'Il forno di quartiere', pagine: [{ titolo: 'Home', percorso: '/', sezioni: [{ titolo: 'Il forno', testo: 'Pane.', stato: 'da_confermare' }] }], contenuto: CONTENUTO, daConfermare: [], fonti: [], note: [], pubblicata: false };

function preparaDb(media: unknown[], prodotti: Record<string, unknown>[], daOrdine = false) {
  const db = nuovoDb();
  db.tabelle.profiles = [{ id: NEGOZIO, store_name: 'Pane Quotidiano', store_media: media, store_phone: null, store_address: 'Via Roma 1, Piacenza', store_logo: null, store_hours: null, store_customization: null, is_approved: false, approval_status: 'approved', created_at: '2026-11-01T10:00:00Z', city: 'Piacenza' }];
  db.tabelle.products = prodotti.map((p) => ({ seller_id: NEGOZIO, ...p }));
  db.tabelle.siti_dal_pulsante = daOrdine ? [] : [{ seller_id: NEGOZIO, nome_attivita: 'Pane Quotidiano', sito: SITO, sito_stato: 'pronto' }];
  db.tabelle.ordini_sdg = daOrdine ? [{ seller_id: NEGOZIO, nome_attivita: 'Pane Quotidiano', fascia: 'business', dati_attivita: { servizi: ['sito_web'] }, sito: SITO, sito_stato: 'pronto', piano: null, piano_origine: null }] : [];
  return db;
}

async function sitoLetto() {
  const percorso = percorsoDelSito(NEGOZIO, 'Pane Quotidiano')!;
  const r = await leggiSitoDelCliente(percorso.split('/').pop()!);
  expect(r.stato, 'il sito si legge').toBe('online');
  if (r.stato !== 'online') throw new Error('non online');
  const { sellerId: _s, vetrinaAperta: _v, dominio: _d, ...dati } = r.dati;
  return { dati, html: (p: string) => paginaDelSito({ ...dati, vetrina: null }, p) ?? '' };
}

const sezione = (html: string, re: RegExp) => html.match(re)?.[0] ?? '';
const STRISCIA = /<section class="striscia"[\s\S]*?<\/section>/;
const CONTATTI = /<section class="banda contenitore[^"]*" id="contatti"[\s\S]*?<\/section>/;

describe('il sito del pulsante: le foto vere prima dei disegni', () => {
  beforeEach(() => { stato.db = nuovoDb(); });

  it('Pane Quotidiano: 1 foto del negozio + 5 prodotti con la foto → la striscia usa foto vere, «Il locale» ha la galleria, niente riquadro vuoto in «Contatti»', async () => {
    stato.db = preparaDb([{ type: 'image', url: foto('negozio') }], [1, 2, 3, 4, 5].map((i) => ({ name: `Prodotto ${i}`, status: 'available', images: [foto(`prodotto-${i}`)] })));
    const { dati, html } = await sitoLetto();
    expect(dati.foto, 'prima la foto del negozio, poi quelle dei prodotti').toEqual([foto('negozio'), ...[1, 2, 3, 4, 5].map((i) => foto(`prodotto-${i}`))]);
    const striscia = sezione(html('/'), STRISCIA);
    expect(striscia, 'la striscia ha 4 foto vere').toMatch(/aria-label="Foto"/);
    expect(striscia.match(/<img /g)?.length).toBe(4);
    expect(striscia).not.toContain('tessera-s');
    const contatti = sezione(html('/contatti'), CONTATTI);
    expect(contatti, 'la sezione dei contatti c’è').toContain('Ti aspettiamo');
    expect(contatti, 'nessun riquadro disegnato in «Contatti»').not.toContain('riquadro-disegno');
    expect(contatti).toContain('foto-lato');
    expect(html('/il-locale'), '«Il locale» ha la galleria').toContain('class="galleria"');
  });

  it('una foto sola e nessun prodotto: «Contatti» si impagina su una colonna, senza la borsa disegnata in un buco', async () => {
    stato.db = preparaDb([{ type: 'image', url: foto('negozio') }], []);
    const { html } = await sitoLetto();
    const contatti = sezione(html('/contatti'), CONTATTI);
    expect(contatti).toContain('Ti aspettiamo');
    expect(contatti).not.toContain('riquadro-disegno');
    expect(contatti, 'senza riquadro di lato, niente due colonne').not.toContain('due-colonne');
    expect(sezione(html('/il-locale'), /<section class="banda contenitore[^"]*" aria-labelledby="locale"[\s\S]*?<\/section>/)).not.toContain('riquadro-disegno');
  });

  it('niente doppioni, al massimo 12, solo dal nostro archivio, solo i prodotti in vendita', async () => {
    stato.db = preparaDb(
      [{ type: 'image', url: foto('negozio') }, 'https://altrove.example.com/foto.jpg', { type: 'video', url: foto('video').replace('.jpg', '.mp4') }],
      [
        { name: 'Doppione', status: 'available', images: [foto('negozio'), foto('a')] },
        { name: 'Archiviato', status: 'archived', images: [foto('archiviato')] },
        { name: 'Bozza', status: 'draft', images: [foto('bozza')] },
        { name: 'Finito', status: 'out_of_stock', images: [foto('esaurito')] },
        { name: 'Fuori', status: 'available', images: ['https://cdn.example.com/x.jpg', 'http://abcdefgh.supabase.co/y.jpg'] },
        ...Array.from({ length: 14 }, (_, i) => ({ name: `P${i}`, status: 'available', images: [foto(`p${i}`)] })),
      ],
    );
    const { dati } = await sitoLetto();
    expect(dati.foto.length, 'al massimo 12').toBe(12);
    expect(new Set(dati.foto).size, 'nessun doppione').toBe(dati.foto.length);
    expect(dati.foto[0], 'prima la foto del negozio').toBe(foto('negozio'));
    expect(dati.foto.every((u) => u.startsWith(`${ARCHIVIO}/`)), 'solo dal nostro archivio').toBe(true);
    for (const fuori of ['archiviato', 'bozza', 'esaurito']) expect(dati.foto, `il prodotto non in vendita (${fuori}) non entra`).not.toContain(foto(fuori));
    expect(dati.foto.some((u) => /\.mp4/.test(u)), 'niente video').toBe(false);
  });

  it('controprova: il sito di un ordine di SDG resta con le sole foto del negozio e il suo disegno di lato, com’era', async () => {
    stato.db = preparaDb([{ type: 'image', url: foto('negozio') }], [1, 2, 3].map((i) => ({ name: `Prodotto ${i}`, status: 'available', images: [foto(`prodotto-${i}`)] })), true);
    const { dati, html } = await sitoLetto();
    expect(dati.foto).toEqual([foto('negozio')]);
    expect(sezione(html('/contatti'), CONTATTI)).toContain('riquadro-disegno');
  });
});
