import { z } from 'zod';
import { senzaPrezzo } from './scheda-cliente';
import type { SezioneSito } from './contenuti-servizi';

/**
 * LA BOZZA DEL SITO SCRITTA DALL'AD — 24/11/2026.
 *
 * Nicola: la bozza del sito fatta con l'IA la scrive «l'AD in un giro» — Claude Code sul suo piano,
 * MAI un'API a pagamento e MAI il sito che chiama da solo il piano. Quindi il sito non scrive niente
 * con l'IA: tiene l'elenco dei negozi che aspettano la bozza (GET /api/agenzia/bozza-sito, e la
 * pagina admin «Bozze del sito»), e riceve la bozza che l'AD manda (POST, stesso indirizzo).
 *
 * La porta è chiusa da un segreto suo, `AD_BOZZA_SITO_SEGRETO`, nell'intestazione
 * `x-mycity-segreto`: solo https, al massimo 32 KB.
 *
 * Regole della bozza (Nicola):
 *  · quattro sezioni: chi siamo, cosa offriamo, dove siamo e orari, contatti;
 *  · mai prezzi: un testo con un prezzo fa rifiutare tutta la bozza (422), e l'AD la riscrive;
 *  · mai dati inventati, e ogni testo è «da confermare dal titolare»: lo dice la bozza stessa
 *    (`stato: "da_confermare"`), e la pagina lo mostra su ogni sezione.
 */

export const SEZIONI_BOZZA = ['chi_siamo', 'cosa_offriamo', 'dove_siamo', 'contatti'] as const;
export type SezioneBozza = (typeof SEZIONI_BOZZA)[number];

export const TITOLI_SEZIONI: Record<SezioneBozza, string> = {
  chi_siamo: 'Chi siamo',
  cosa_offriamo: 'Cosa offriamo',
  dove_siamo: 'Dove siamo e orari',
  contatti: 'Contatti',
};

const SENZA_PREZZI = 'non deve contenere prezzi (li scrive il titolare)';
/** Gli orari («dalle 8.30 alle 19.30») non sono prezzi: si tolgono prima del controllo (collaudo, 24/11). */
export const senzaPrezzoTranneOrari = (t: string) =>
  // Gli orari e le distanze («1,5 km dal centro») non sono prezzi.
  senzaPrezzo(t.replace(/\b\d{1,2}[.:]\d{2}\b/g, ' ').replace(/\d+(?:[.,]\d+)?\s*(?:km|chilometri|metri|m)\b/gi, ' '));
const SENZA_VOTI = 'non deve contenere voti o recensioni di Google o TripAdvisor (non sono un nostro dato)';
/**
 * Un voto o un conto di recensioni ricopiato da Google o TripAdvisor, letto da vicino: il voto sta attaccato al numero
 * («4,6 su 5», «4.5 stelle», «quattro e mezzo su cinque»), non in una frase che nomina Google Maps e poi dice «1,5 km»
 * o «5 giorni su cinque». Quello di `pareDatoDiGoogle` (rapporto.ts) è più largo e scarta anche quelle.
 */
const DECIMALE = String.raw`\d[.,]\d(?!\d)(?!\s*(?:km|m|metri|chilometri|kg|ore|min|%))`;
const UN_VOTO = new RegExp(
  [
    String.raw`\d\s*(?:[.,]\s*\d)?\s*su\s*(?:5|cinque)\b`, // «4,6 su 5»
    String.raw`\d[.,]\d\s*(?:\/\s*5\b|stell[ae])|\b[1-5]\s*stell[ae]\b`, // «4.5 stelle», «5 stelle»
    String.raw`\b(?:uno|due|tre|quattro|cinque)(?:\s+e\s+mezzo)?\s+su\s+(?:5|cinque)\b`, // «quattro e mezzo su cinque»
    String.raw`\d+\s*recension`, // «120 recensioni»
    String.raw`\b[1-5]\s*\/\s*5\b\s*(?:su\s+)?(?:google|maps|tripadvisor|stell|voto)`, // «4/5 su Google» (senza Google, «4/5» può essere una data)
    String.raw`\b(?:una?|uno|due|tre|quattro|cinque)(?:\s+e\s+mezzo)?\s+stell[ae]\b(?!\s+(?:di\s+natale|michelin|filanti|marine))`, // «quattro stelle»
    String.raw`\b(?:due|tre|quattro|cinque|sei|sette|otto|nove|dieci|undici|dodici|tredici|quattordici|quindici|sedici|diciassette|diciotto|diciannove|venti|trenta|quaranta|cinquanta|sessanta|settanta|ottanta|novanta|cento|(?:due|tre|quattro|cinque|sei|sette|otto|nove)cento|mille|mila)\w*\s+recension`, // «cento recensioni», «oltre duecento recensioni»
    '[★⭐]',
    String.raw`(?:google|tripadvisor)[^.]*(?:${DECIMALE}|\bvoto\b|\d\s*stell)`, // «su Google 4,6»
    String.raw`(?:${DECIMALE}|\d\s*stell)[^.]*(?:google|tripadvisor)`, // «4,6 su Google»
    String.raw`\bmaps\b[^.]*(?:\d[.,]\d\s*(?:su|stell)|\bvoto\b)`,
  ].join('|'),
  'i',
);
export const senzaVoti = (t: string) => !UN_VOTO.test(t);
const testoBase = (min: number, max: number) => z.string().trim().min(min).max(max).refine(senzaPrezzoTranneOrari, SENZA_PREZZI);
const testoBozza = (min: number, max: number) => testoBase(min, max).refine(senzaVoti, SENZA_VOTI);

/**
 * Il filtro dei voti vale su ciò che ARRIVA, non sulla rilettura: una bozza già salvata con un voto (scritta prima
 * del filtro) si deve poter rileggere, o il negozio la perde in silenzio. `forma(testo)` dà lo schema dei testi.
 */
const schemaBozza = (testo: (min: number, max: number) => z.ZodType<string, z.ZodTypeDef, string>) => {
  const Sezione = z.object({
    testo: testo(20, 1200),
    stato: z.literal('da_confermare'),
  }).strict();
  return z.object({
    tipo: z.literal('bozza-sito'),
    id_attivita: z.string().uuid('id_attivita non è un id valido'),
    scritta_il: z.string().datetime({ offset: true }),
    origine: z.string().trim().max(40).optional(),
    sottotitolo: testo(3, 140).optional(),
    sezioni: z.object(Object.fromEntries(SEZIONI_BOZZA.map((s) => [s, Sezione])) as Record<SezioneBozza, typeof Sezione>).strict(),
    fonti: z.array(z.string().trim().max(500).regex(/^https:\/\//i, 'una fonte è un indirizzo https')).max(10).optional(),
  }).strict();
};
/** Quello che la rotta riceve dall'AD: col filtro dei voti. */
export const BozzaSitoInArrivo = schemaBozza(testoBozza);
/** Quello che si rilegge dal database: come prima del filtro dei voti. */
const BozzaSitoSalvata = schemaBozza(testoBase);
export type BozzaSitoAd = z.infer<typeof BozzaSitoInArrivo>;

export function leggiBozzaSalvata(grezza: unknown): BozzaSitoAd | null {
  const e = BozzaSitoSalvata.safeParse(grezza);
  return e.success ? e.data : null;
}

/** Le sezioni della bozza dell'AD nella forma della pagina «Sito web»: tutte da confermare. */
export function sezioniDellaBozza(b: BozzaSitoAd): SezioneSito[] {
  return SEZIONI_BOZZA.map((s) => ({ titolo: TITOLI_SEZIONI[s], testo: b.sezioni[s].testo, daConfermare: true, dalLocale: true }));
}

/* ─────────────────────── chi aspetta la bozza ─────────────────────── */

/** I negozi di sistema (MyCity, SDG) non hanno un sito da fare. */
export const PREFISSO_DI_SISTEMA = '11111111-1111-1111-1111-';

export type NegozioPerLaBozza = {
  id: string;
  ruolo: string | null;
  /** `store_customization.socials.website`: chi ha già un sito non aspetta la bozza. */
  sito: string | null;
  bozzaIl: string | null;
  schedaIl: string | null;
  /**
   * 25/11/2026 — Quando la scheda si è aperta (il primo abbonamento pagato: lib/agenzia/scheda-dopo-abbonamento.ts).
   * Una bozza scritta prima era senza i dati della scheda: va rifatta. `null` = non si sa o non c'entra.
   */
  schedaApertaIl?: string | null;
  /**
   * 25/11/2026 — Il sito che ha già, almeno un abbonamento lo rifà (Nicola, «ok sito»:
   * `sitoDaRifareInQualcheFascia` in lib/agenzia/offerta-su-misura.ts). Assente o falso: chi ha un sito non aspetta.
   */
  sitoDaRifare?: boolean;
};

export type InAttesa = { aspetta: true; perche: 'nessuna_bozza' | 'scheda_nuova' | 'scheda_aperta' | 'sito_da_rifare' } | { aspetta: false };

/**
 * Un negozio aspetta la bozza se è un venditore vero, non ha ancora un sito suo (o ce l'ha ma almeno un
 * abbonamento lo rifà, 25/11/2026) e: non ha una bozza,
 * oppure n8n gli ha mandato una scheda nuova dopo l'ultima bozza (i dati sono cambiati).
 */
export function aspettaLaBozza(n: NegozioPerLaBozza): InAttesa {
  if (n.ruolo !== 'seller' || n.id.toLowerCase().startsWith(PREFISSO_DI_SISTEMA)) return { aspetta: false };
  const haSito = !!(n.sito ?? '').trim();
  if (haSito && !n.sitoDaRifare) return { aspetta: false };
  if (!n.bozzaIl) return { aspetta: true, perche: haSito ? 'sito_da_rifare' : 'nessuna_bozza' };
  if (n.schedaIl && new Date(n.schedaIl).getTime() > new Date(n.bozzaIl).getTime()) return { aspetta: true, perche: 'scheda_nuova' };
  // La scheda c'era ma era chiusa (negozio in demo): al primo pagamento la bozza si rifà coi suoi dati.
  if (n.schedaIl && n.schedaApertaIl && new Date(n.schedaApertaIl).getTime() > new Date(n.bozzaIl).getTime()) return { aspetta: true, perche: 'scheda_aperta' };
  return { aspetta: false };
}
