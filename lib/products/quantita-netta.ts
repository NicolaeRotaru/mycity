/**
 * LA QUANTITÀ NETTA DI UN ALIMENTO E IL SUO PREZZO AL CHILO O AL LITRO.
 *
 * 28/11/2026 (onda 3, R16-005) — Le due funzioni vivevano dentro app/product/[id]/page.tsx (R08-005,
 * R18-010), dove nessun altro le poteva usare: il segnaposto del campo «Peso / Quantità»
 * (lib/category-attributes.ts) suggeriva «6 pezzi», una quantità da cui la scheda non sa ricavare il
 * prezzo al chilo, e niente lo controllava. Qui le usano la scheda e la prova del segnaposto; domani,
 * se Nicola rende obbligatorio il peso netto, anche il controllo del modulo.
 */

/**
 * R08-005 — La quantita' netta scritta dal negozio («190 g», «1kg», «1,5 L», «75cl»), letta in modo
 * tollerante. Torna la quantita' in grammi o in millilitri e la famiglia (peso o volume), oppure
 * null se non e' un numero con un'unita' riconosciuta («6 pezzi», «boh», «0 g»).
 * Il punto con tre cifre dopo e' quello delle migliaia, all'italiana: «1.000 g» sono mille grammi.
 * Fuori da 1 g/ml … 50 kg/l per un pezzo o una confezione il dato e' sbagliato: nessuna riga.
 */
export function leggiQuantitaNetta(v: unknown): { quantita: number; famiglia: 'kg' | 'l' } | null {
  if (typeof v !== 'string') return null;
  const m = /^\s*(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?)\s*(kg|g|gr|grammi|l|lt|litri|litro|ml|cl|dl)\.?\s*$/i.exec(v);
  if (!m) return null;
  const cifre = /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(m[1]) ? m[1].replace(/\./g, '') : m[1];
  const n = Number(cifre.replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0) return null;
  const u = m[2].toLowerCase();
  const per =
    u === 'kg' || u === 'l' || u === 'lt' || u === 'litri' || u === 'litro' ? 1000 : u === 'cl' ? 10 : u === 'dl' ? 100 : 1;
  const quantita = n * per;
  if (quantita < 1 || quantita > 50000) return null;
  const famiglia = u === 'kg' || u === 'g' || u === 'gr' || u === 'grammi' ? 'kg' : 'l';
  return { quantita, famiglia };
}

/**
 * R08-005 — Il prezzo per unita' di misura (Codice del Consumo): € al chilo o al litro, al centesimo.
 * Solo quando il prezzo e' a pezzo o a confezione e la quantita' netta e' leggibile; altrimenti null
 * (nessuna riga, mai un numero inventato).
 */
export function prezzoPerUnitaDiMisura(
  prezzo: unknown,
  unitaDiVendita: string | null | undefined,
  quantitaNetta: unknown,
): { valore: number; unita: 'kg' | 'l' } | null {
  if (unitaDiVendita && unitaDiVendita !== 'pezzo' && unitaDiVendita !== 'confezione') return null;
  const p = typeof prezzo === 'number' ? prezzo : Number(prezzo);
  if (!Number.isFinite(p) || p <= 0) return null;
  const q = leggiQuantitaNetta(quantitaNetta);
  if (!q) return null;
  // Il conto si fa in centesimi interi: 3,15 € per 400 g sono 7,875 → 7,88, come 1,25 € per 400 g → 3,13.
  const centesimi = Math.round((Math.round(p * 100) * 1000) / q.quantita);
  if (centesimi <= 0) return null;
  return { valore: centesimi / 100, unita: q.famiglia };
}
