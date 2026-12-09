import { z } from 'zod';
import { MAX_DESCRIZIONE_PRODOTTO, MAX_NOME_PRODOTTO, REGOLA_CAMPI_DICHIARATIVI, BANDA_PREZZO_AI } from '@/lib/products/aiPatch';
import { PRODUCT_UNITS, SELLER_STATUSES } from '@/lib/products/schema';
import { VARIABILE_SEGRETO_SCHEDE } from '@/lib/products/schede-dalle-foto';

/**
 * LE RICHIESTE DEI NEGOZI ALL'AD — 9/12/2026.
 *
 * Nicola, 9/12/2026: «l'ai deve essere quella di AD», poi: «Inseriscilo nella pagina dell'admin, ma non voglio
 * inviarlo io tramite whatsapp: una volta che approvo il lavoro, il lavoro viene applicato direttamente nella
 * vetrina del venditore».
 *
 * Il giro, in quattro passi (lo stesso stampo delle schede dalle foto, lib/products/schede-dalle-foto.ts):
 *  1. il negozio scrive cosa gli serve da «Scrivi all'AD» (/seller/scrivi-all-ad): nasce una riga
 *     `richieste_negozi` «da_fare». Il sito non risponde da solo e non usa nessuna AI;
 *  2. al suo giro l'AD legge le richieste «da_fare» dalla sua porta (/api/agenzia/richieste-negozi), con i
 *     prodotti del negozio, e prepara il LAVORO: le modifiche ai prodotti e alla descrizione del negozio, più
 *     due righe per il negoziante. La porta controlla la proposta con le stesse regole che userà l'approvazione:
 *     una proposta che non entrerebbe torna all'AD, non a Nicola. La riga passa «in_attesa»;
 *  3. Nicola apre Admin → Richieste dei negozi: vede cosa ha chiesto il negozio e cosa cambia, prima → dopo.
 *     «Approva» scrive le modifiche nella vetrina; «Scarta» non cambia niente; «Rimanda all'AD» la rimette
 *     «da_fare» con la nota di Nicola;
 *  4. il negozio riceve un avviso nella campanella e vede l'esito nella sua pagina.
 *
 * Cosa l'AD non tocca mai, qualunque cosa chieda il negozio: allergeni, ingredienti e le altre dichiarazioni (le
 * firma il negozio, `CAMPI_DICHIARATIVI`), il prezzo pieno barrato (lo sconto è una scelta del negozio), un prezzo
 * che si sposta più del 30% (`BANDA_PREZZO_AI`), i prodotti nuovi (passano da «Manda le foto») e le cancellazioni.
 */

export const STATI_RICHIESTA = ['da_fare', 'in_attesa', 'approvata', 'scartata'] as const;
export type StatoRichiesta = (typeof STATI_RICHIESTA)[number];

export const PERCORSO_ADMIN_RICHIESTE = '/admin/richieste-negozi';

/**
 * La porta dell'AD è chiusa dalla stessa chiave della porta delle schede dalle foto: l'AD che bussa è uno solo, e la
 * sessione cloud ha già quella chiave nel suo modulo dei segreti (intestazione x-mycity-secret). Una chiave in più da
 * creare e copiare in due posti sarebbe solo un passo in più per Nicola, senza una porta più sicura.
 */
export const VARIABILE_SEGRETO_RICHIESTE = VARIABILE_SEGRETO_SCHEDE;

export const TESTO_MIN = 3;
export const TESTO_MAX = 2000;
/** Le richieste aperte (da fare o in attesa) che un negozio può avere insieme: chi ne ha cinque aspetta l'esito. */
export const APERTE_MAX = 5;
/** Quante richieste legge l'AD per giro. */
export const RICHIESTE_PER_GIRO = 20;
/** Quanti prodotti del negozio arrivano all'AD con ogni richiesta, per sapere di cosa parla. */
export const PRODOTTI_PER_NEGOZIO = 200;
/** Quanti prodotti può cambiare una proposta sola. */
export const PRODOTTI_PER_PROPOSTA = 30;
export const RIASSUNTO_MAX = 500;
export const MESSAGGIO_MAX = 1500;
export const NOTA_MAX = 500;
export const DESCRIZIONE_NEGOZIO_MAX = 1500;
export const TAG_MASSIMI = 12;

export const MessaggioDelNegozio = z
  .object({
    testo: z
      .string({ message: 'Scrivi cosa ti serve.' })
      .trim()
      .min(TESTO_MIN, 'Scrivi cosa ti serve, in una frase.')
      .max(TESTO_MAX, `Al massimo ${TESTO_MAX} caratteri.`),
  })
  .strict();

/**
 * Quello che l'AD può cambiare in un prodotto: un pezzo del patch dell'assistente (`AiProductPatch`). Fuori, apposta:
 * le caratteristiche (dentro ci sono le dichiarazioni), il prezzo pieno barrato e la condizione.
 */
export const CambioDelProdotto = z
  .object({
    name: z.string().trim().min(3).max(MAX_NOME_PRODOTTO).optional(),
    description: z.string().trim().min(10).max(MAX_DESCRIZIONE_PRODOTTO).optional(),
    price: z
      .number()
      .positive()
      .max(100_000)
      .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'il prezzo ha al massimo due decimali')
      // 1.1 * 3 fa 3.3000000000000003: si tiene il centesimo, così «3,30 → 3,30» non sembra un lavoro.
      .transform((v) => Math.round(v * 100) / 100)
      .optional(),
    unit: z.enum(PRODUCT_UNITS).optional(),
    stock: z.number().int().min(0).max(100_000).optional(),
    unlimited_stock: z.literal(true).optional(),
    category_slug: z.string().trim().min(1).max(80).optional(),
    subcategory_name: z.string().trim().min(1).max(80).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(TAG_MASSIMI).optional(),
    status: z.enum(SELLER_STATUSES).optional(),
  })
  .strict()
  .refine((p) => Object.keys(p).length > 0, 'Una modifica senza campi non cambia niente.')
  .refine((p) => !(p.stock !== undefined && p.unlimited_stock), 'O una quantità o «disponibilità illimitata», non tutte e due.');
export type CambioDelProdotto = z.infer<typeof CambioDelProdotto>;

export const PropostaDellAd = z
  .object({
    richiesta_id: z.string().uuid(),
    /** Per Nicola: cosa fa questo lavoro, in una o due frasi. */
    riassunto: z.string().trim().min(3).max(RIASSUNTO_MAX),
    /** Per il negozio: arriva nella sua campanella quando Nicola approva. */
    messaggio: z.string().trim().min(3).max(MESSAGGIO_MAX),
    prodotti: z
      .array(z.object({ product_id: z.string().uuid(), cambia: CambioDelProdotto }).strict())
      .max(PRODOTTI_PER_PROPOSTA)
      .default([]),
    negozio: z
      .object({ store_description: z.string().trim().min(20).max(DESCRIZIONE_NEGOZIO_MAX) })
      .strict()
      .optional(),
    /** Il dubbio dell'AD, solo per Nicola. */
    nota: z.string().trim().max(NOTA_MAX).optional(),
  })
  .strict()
  .refine(
    (p) => new Set(p.prodotti.map((x) => x.product_id)).size === p.prodotti.length,
    'Un prodotto compare due volte: metti tutte le sue modifiche in una voce sola.',
  );
export type PropostaDellAd = z.infer<typeof PropostaDellAd>;

/** La proposta come resta salvata sulla riga (senza l'id, che è la riga stessa). */
export const PropostaSalvata = z
  .object({
    riassunto: z.string(),
    messaggio: z.string(),
    prodotti: z.array(z.object({ product_id: z.string(), cambia: CambioDelProdotto })),
    negozio: z.object({ store_description: z.string() }).optional(),
  })
  .strict();
export type PropostaSalvata = z.infer<typeof PropostaSalvata>;

export const DecisioneDiNicola = z
  .object({
    id: z.string().uuid(),
    azione: z.enum(['approva', 'scarta', 'rimanda']),
    nota: z.string().trim().max(NOTA_MAX).optional(),
  })
  .strict()
  .refine((d) => d.azione !== 'rimanda' || (d.nota ?? '').length >= 3, {
    message: 'Scrivi all\'AD cosa deve cambiare.',
    path: ['nota'],
  });

/** Come la legge il negozio nella sua pagina. */
export const COME_STA: Record<StatoRichiesta, { testo: string; classe: string }> = {
  da_fare: { testo: 'L\'AD ci sta lavorando', classe: 'bg-sky-50 text-sky-900' },
  in_attesa: { testo: 'Pronta, all\'ultimo controllo', classe: 'bg-amber-50 text-amber-900' },
  approvata: { testo: 'Fatto', classe: 'bg-emerald-50 text-emerald-900' },
  scartata: { testo: 'Non fatta', classe: 'bg-cream-100 text-ink-700' },
};

export function comeSta(stato: unknown): { testo: string; classe: string } {
  return (STATI_RICHIESTA as readonly unknown[]).includes(stato) ? COME_STA[stato as StatoRichiesta] : COME_STA.da_fare;
}

/** Le regole che la porta consegna all'AD a ogni giro, insieme alle richieste. */
export const REGOLE_PER_L_AD: readonly string[] = Object.freeze([
  'Ogni richiesta è di un negozio vero: prepara il LAVORO, non una risposta generica. Nicola lo legge e, se lo approva, va subito in vetrina.',
  'Cambi solo i prodotti elencati per quel negozio, con il loro product_id. Un prodotto nuovo non si crea da qui: scrivi al negozio di usare «Manda le foto».',
  'Campi che puoi cambiare in un prodotto: name, description, price, unit, stock (o unlimited_stock: true), category_slug con subcategory_name, tags, status («available» in vetrina, «draft» nascosto, «sold» esaurito).',
  'Un prodotto con «disponibilita: a varianti» non cambia la disponibilità da qui: si cambia variante per variante, e lo scrivi al negozio. subcategory_name va sempre insieme a category_slug, ed è il nome esatto di una sottocategoria dell\'elenco; negli Alimentari la sottocategoria è obbligatoria. Il prezzo ha al massimo due decimali. Ogni campo che mandi deve entrare: se uno non entrerebbe, la porta rifiuta tutto il lavoro.',
  `Il prezzo non si sposta di più del ${Math.round(BANDA_PREZZO_AI * 100)}% dal prezzo di adesso: un cambio più grande lo fa il negozio a mano. Diglielo nel messaggio.`,
  'Il prezzo pieno barrato (sconti) non lo scrivi: lo sconto è una scelta del negozio.',
  REGOLA_CAMPI_DICHIARATIVI,
  'Della descrizione del negozio puoi riscrivere solo store_description. Orari, indirizzo, telefono e foto li cambia il negozio dal suo profilo.',
  'Niente si cancella: per togliere un prodotto dalla vetrina si mette status «draft».',
  'messaggio: due o tre frasi al negoziante, col tu, in italiano semplice: cosa hai fatto e cosa resta a lui. Arriva quando Nicola approva.',
  'riassunto: per Nicola, in una o due frasi, cosa cambia. nota: solo se hai un dubbio che Nicola deve sapere.',
  'Una richiesta che non chiede modifiche (una domanda sui suoi numeri, un consiglio) si fa con prodotti vuoti e la risposta nel messaggio.',
  'Se Nicola ha rimandato la richiesta, la sua nota è in «nota_di_nicola»: rifai il lavoro seguendo quella.',
  'Un prodotto con «stato: tolto dallo staff dopo una segnalazione» non torna in vetrina da qui: lo decide lo staff in Admin, e lo scrivi al negozio. Un prodotto con «disponibilita: servizio» non ha disponibilità.',
  'Se dopo due tentativi un lavoro non entra, non lasciare la richiesta ferma: mandala con prodotti vuoti, scrivi al negozio cosa non si può fare da qui e come farlo lui, e metti il motivo nella nota per Nicola.',
]);

export function nomeDelNegozio(p: { store_name?: string | null; full_name?: string | null } | null | undefined): string {
  return p?.store_name?.trim() || p?.full_name?.trim() || 'Negozio senza nome';
}

/** Un testo lungo accorciato per una campanella o una riga di elenco. */
export function corto(testo: string, massimo: number): string {
  const t = testo.trim();
  return t.length > massimo ? `${t.slice(0, massimo - 1).trimEnd()}…` : t;
}
