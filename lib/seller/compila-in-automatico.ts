import { z } from 'zod';

/**
 * COMPILA IN AUTOMATICO — 11/12/2026.
 *
 * Nicola, 11/12/2026 10:20: «aggiungi veloce nella dashboard del negozio dentro "Completa il tuo negozio" una
 * finestra "Compila in automatico" che richiede di inserire nome del negozio e posizione Google obbligatoria e sito
 * web e social facoltativi».
 *
 * Il negozio scrive quattro cose invece di riempire sei schermate. La finestra NON scrive nel negozio: manda una
 * richiesta all'AD dalla stessa porta di «Scrivi all'AD» (/api/seller/scrivi-all-ad, lib/ad/richieste-dei-negozi.ts).
 * L'AD legge la scheda Google, il sito e i social al suo giro e prepara il lavoro; Nicola lo approva in Admin; solo
 * dopo entra in vetrina. È il paletto «l'anteprima da approvare»: niente arriva in vetrina senza un sì.
 *
 * Oggi l'approvazione può scrivere solo la descrizione del negozio (`store_description`) e i prodotti già caricati:
 * orari, indirizzo, logo e IBAN li completa ancora il negozio, e l'AD glielo scrive nel messaggio. La finestra lo dice
 * prima dell'invio, per non promettere di più.
 */

export const NOME_MIN = 3;
export const NOME_MAX = 120;
/** Un link di Google Maps copiato dal computer arriva a 400-600 caratteri (coordinate e codici dopo il nome). */
export const GOOGLE_MAX = 700;
export const LINK_MAX = 250;

/**
 * Gli indirizzi da cui arriva un link di Google Maps o della scheda Google di un'attività:
 * - google.it/maps, google.com/maps (dal computer);
 * - maps.google.* (link vecchi);
 * - maps.app.goo.gl e goo.gl/maps (il tasto «Condividi» dell'app);
 * - g.page (il link breve della scheda dell'attività);
 * - share.google e g.co/kgs (il «Condividi» della scheda che esce cercando il negozio su Google).
 */
export function eUnLinkDiGoogle(valore: string): boolean {
  let u: URL;
  try {
    u = new URL(conProtocollo(valore));
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const percorso = u.pathname.toLowerCase();
  if (/^google\.[a-z.]{2,6}$/.test(host) && percorso.startsWith('/maps')) return true;
  if (/^maps\.google\.[a-z.]{2,6}$/.test(host)) return true;
  if (host === 'maps.app.goo.gl' || host === 'g.page' || host === 'share.google') return true;
  if (host === 'goo.gl' && percorso.startsWith('/maps')) return true;
  if (host === 'g.co' && percorso.startsWith('/kgs')) return true;
  return false;
}

/** «www.forno.it» e «instagram.com/forno» si scrivono senza https: lo mettiamo noi. */
function conProtocollo(valore: string): string {
  const v = valore.trim();
  return /^https?:\/\//i.test(v) ? v : `https://${v}`;
}

function eUnSito(valore: string): boolean {
  try {
    const u = new URL(conProtocollo(valore));
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.') && !/\s/.test(valore.trim());
  } catch {
    return false;
  }
}

/** Facoltativo: vuoto passa; pieno deve essere un indirizzo. */
const linkFacoltativo = (cosa: string) =>
  z
    .string()
    .trim()
    .max(LINK_MAX, `Il link ${cosa} è troppo lungo.`)
    .refine((v) => v === '' || eUnSito(v), `Il link ${cosa} non sembra un indirizzo: copialo dalla barra in alto.`)
    .optional()
    .default('');

/** Instagram si scrive spesso «@nome»: lo trasformiamo nel link del profilo. */
const instagram = z
  .string()
  .trim()
  .max(LINK_MAX, 'Il link di Instagram è troppo lungo.')
  .transform((v) => (/^@[\w.]{1,30}$/.test(v) ? `https://instagram.com/${v.slice(1)}` : v))
  .refine((v) => v === '' || eUnSito(v), 'Scrivi il tuo nome su Instagram con la @ davanti, o incolla il link del profilo.')
  .optional()
  .default('');

export const DatiCompilaInAutomatico = z
  .object({
    nome: z
      .string({ message: 'Scrivi il nome del negozio.' })
      .trim()
      .min(NOME_MIN, 'Scrivi il nome del negozio.')
      .max(NOME_MAX, `Il nome è troppo lungo: al massimo ${NOME_MAX} caratteri.`),
    google: z
      .string({ message: 'Incolla il link del negozio su Google Maps.' })
      .trim()
      .min(1, 'Incolla il link del negozio su Google Maps.')
      .max(GOOGLE_MAX, 'Il link di Google è troppo lungo: usa il tasto «Condividi» di Google Maps, dà un link corto.')
      .refine(eUnLinkDiGoogle, 'Questo non è un link di Google Maps. Apri Google Maps, cerca il negozio, premi «Condividi» e copia il link.'),
    sito: linkFacoltativo('del sito'),
    instagram,
    facebook: linkFacoltativo('di Facebook'),
  })
  .strict();

export type DatiCompilaInAutomatico = z.input<typeof DatiCompilaInAutomatico>;

/**
 * Il testo della richiesta. Lo leggono in due: l'AD al suo giro e il negozio nella pagina «Scrivi all'AD», dove la
 * richiesta resta con il suo stato. Per questo è scritto come lo scriverebbe il negoziante.
 */
export function testoDellaRichiesta(dati: z.output<typeof DatiCompilaInAutomatico>): string {
  const facoltativo = (v: string) => (v ? conProtocollo(v) : 'non ce l\'ho');
  const righe = [
    'Compila in automatico il mio negozio.',
    `Nome del negozio: ${dati.nome}`,
    `Posizione su Google: ${conProtocollo(dati.google)}`,
    `Sito web: ${facoltativo(dati.sito)}`,
    `Instagram: ${facoltativo(dati.instagram)}`,
    `Facebook: ${facoltativo(dati.facebook)}`,
    'Prendi da qui la descrizione del negozio e dimmi cosa devo completare io.',
  ];
  // Coi tetti di sopra, il caso peggiore sta sotto il tetto della porta (TESTO_MAX): la prova lo misura, così se
  // un tetto sale il negozio non si sente dire «Al massimo 2000 caratteri» per una finestra che non ha scritto lui.
  return righe.join('\n');
}
