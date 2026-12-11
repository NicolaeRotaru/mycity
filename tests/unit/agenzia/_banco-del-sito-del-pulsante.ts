/**
 * IL BANCO DEL SITO DEL PULSANTE — dal collaudo 6-B (10/12/2026), portato nel repo al settimo giro.
 *
 * Un database finto (lo stesso delle prove del costruttore, tests/unit/agenzia/_supabase-finto.ts) e il calcolo VERO
 * del preventivo (lib/agenzia/leggi-preventivo.ts): la pagina riceve quello che il server manderebbe davvero per un
 * negozio con o senza il sito del pulsante, gratis o abbonato. Ogni file di prova deve fare
 *   vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => supabaseFinto(db.attuale) }))
 * con `db` hoisted: qui c'è solo il riempimento.
 */
import { nuovoDb, type DbFinto } from '@/tests/unit/agenzia/_supabase-finto';
import type { StatoPerIlNegozio } from '@/lib/agenzia/sito-dal-pulsante-pagina';

export const ID = '0de1905e-7000-4000-8000-0000000000bb';
export const SITO = { origine: 'ad', fascia: 'business', sottotitolo: 'Il forno', pagine: [{ titolo: 'Home', percorso: '/', sezioni: [] }], daConfermare: [], fonti: [], note: [], pubblicata: false };
export const INDIRIZZO = 'https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e';

/** Il sito del pulsante di UN ALTRO negozio (le 8 cifre non sono quelle del negozio di prova): collaudo 8-B. */
export const ALTRO = 'https://www.mycity-marketplace.com/sito/raquel-cafe-ffb27af9';
/** Un sito suo, fatto da altri. */
export const SUO = 'https://www.fornodiprova.it';

/**
 * `misurato` (ottavo collaudo, dal collaudo 7-B): il sito scritto in «I tuoi canali» è stato misurato da Google.
 * `misuratoUrl` (nono collaudo, dal collaudo 8-B): Google ha misurato un indirizzo diverso da quello scritto.
 * `primaCorsa` (nono collaudo): la riga del pulsante c'è, in corsa, ma senza un sito online.
 */
export type Negozio = { sitoDelPulsante?: boolean; primaCorsa?: boolean; abbonato?: boolean; website?: string; misurato?: boolean; misuratoUrl?: string };

export function dbDelNegozio(n: Negozio): DbFinto {
  const db = nuovoDb();
  db.tabelle.profiles = [{
    id: ID, role: 'seller', store_name: 'Forno di Prova', business_type: 'forno',
    store_customization: { socials: { instagram: 'forno', ...(n.website ? { website: n.website } : {}) } },
    store_media: [{ type: 'image', url: 'https://x/1.jpg' }], created_at: '2026-11-01T10:00:00Z',
  }];
  db.tabelle.products = [];
  db.tabelle.site_settings = [];
  db.tabelle.abbonamenti_servizi = n.abbonato
    ? [{ seller_id: ID, fascia: 'business', stato: 'active', rinnovo_il: '2027-01-10', creato_il: '2026-12-01T10:00:00Z', origine: 'stripe' }]
    : [];
  db.tabelle.schede_clienti = [];
  db.tabelle.analisi_negozi = n.misurato || n.misuratoUrl
    ? [{ id_attivita: ID, sito: { url: n.misuratoUrl ?? n.website, fonte: 'Google PageSpeed Insights', velocita: 38, seo: 70, accessibilita: 80, secondiPerVedere: 6.2, daSistemare: [], fatta_il: '2026-12-08T10:00:00Z' }, canali: null }]
    : [];
  db.tabelle.siti_dal_pulsante = n.sitoDelPulsante
    ? [{ seller_id: ID, nome_attivita: 'Forno di Prova', fascia: 'business', sito: SITO, sito_stato: 'pronto' }]
    : n.primaCorsa
      ? [{ seller_id: ID, nome_attivita: 'Forno di Prova', fascia: 'business', sito: null, sito_stato: 'in_corso' }]
      : [];
  return db;
}

/** Il conto di un negozio gratis che non ha ancora premuto: 10 al mese (Nicola, 10/12/2026), 3 al giorno. */
export const CONTO = { usati: 0, tetto: 10, rimasti: 10, oggiCePosto: true, provatiOggi: 0, tettoOggi: 3 };
export const BASE: StatoPerIlNegozio = {
  acceso: true, puoGenerare: true, perche: null, stato: 'nessuno', online: false, indirizzo: null, onlineDal: null,
  motivo: null, abbonato: false, pagine: 5, conto: { ...CONTO },
};
export const ONLINE: StatoPerIlNegozio = {
  ...BASE, stato: 'pronto', online: true, indirizzo: INDIRIZZO, onlineDal: '2026-12-10T09:00:00Z',
  conto: { ...CONTO, usati: 1, rimasti: 9, provatiOggi: 1 },
};

const testoBozza = 'Un forno di quartiere a Piacenza, con il pane fatto ogni mattina e i dolci della tradizione.';
export const BOZZA_AD = {
  tipo: 'bozza-sito', id_attivita: ID, scritta_il: '2026-12-01T10:00:00+01:00',
  sezioni: {
    chi_siamo: { testo: testoBozza, stato: 'da_confermare' },
    cosa_offriamo: { testo: testoBozza, stato: 'da_confermare' },
    dove_siamo: { testo: testoBozza, stato: 'da_confermare' },
    contatti: { testo: testoBozza, stato: 'da_confermare' },
  },
};
