/**
 * «ANALIZZA» DALLA MAPPA DEI CLIENTI — 1/12/2026.
 *
 * Nicola: «vorrei che potesse far partire analisi fin da subito, quindi c'è anche il pulsante analizza che ti porta poi
 * nella pagina analizza con tutti». Dalla scheda di un'attività nella mappa (o nella lista) il pulsante apre la pagina
 * «Scheda del cliente» con le caselle già riempite (il nome, il link di Google Maps, il sito se c'è) e l'analisi parte
 * da sola. Il link porta solo dati pubblici della mappa, mai dati del titolare.
 */

export type CaselleAnalisi = { nome: string; maps: string; social: string; sito: string };

/** Quanto può essere lunga una casella che arriva da un link (il server rifà i suoi controlli). */
export const LUNGHEZZA_MASSIMA = 600;
const PERCORSO = '/agente';

export function linkAnalizza(c: { nome: string; mappa?: string | null; sito?: string | null }): string {
  const q = new URLSearchParams();
  q.set('nome', c.nome);
  if (c.mappa) q.set('maps', c.mappa);
  if (c.sito) q.set('sito', c.sito);
  q.set('analizza', '1');
  return `${PERCORSO}?${q.toString()}`;
}

/** Le caselle da un indirizzo della pagina, solo se chiede di analizzare. Altrimenti `null`. */
export function caselleDalLink(search: string): CaselleAnalisi | null {
  const q = new URLSearchParams(search);
  if (q.get('analizza') !== '1') return null;
  const casella = (k: string) => (q.get(k) ?? '').trim().slice(0, LUNGHEZZA_MASSIMA);
  const c: CaselleAnalisi = { nome: casella('nome'), maps: casella('maps'), social: casella('social'), sito: casella('sito') };
  return Object.values(c).some(Boolean) ? c : null;
}
