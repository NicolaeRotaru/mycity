import { DOMINIO_MYCITY } from '@/lib/contatti-pubblici';

/**
 * GLI INDIRIZZI DI MYCITY SCRITTI COME «SITO» — nono collaudo del pulsante «Genera il mio sito», 10/12/2026.
 *
 * Nella casella «Sito web» di «I tuoi canali» il negozio può scrivere un indirizzo che è nostro:
 *  · la sua vetrina sul marketplace, `https://www.mycity-marketplace.com/store/<id>`;
 *  · un sito fatto da noi, `/sito/<nome>-<8 cifre>`: il suo, quello di un altro negozio, o quello nato con un ordine.
 * Nessuno dei due è un sito suo, fatto da altri. Prima ogni schermata se lo chiedeva a modo suo: le 12 voci
 * riconoscevano la vetrina, il preventivo, l'offerta, l'Analisi e la misura di Google no. Così a chi aveva scritto la
 * vetrina si proponeva «Rifacciamo il tuo sito», e Google l'avrebbe misurata come se fosse il sito suo.
 *
 * Qui c'è la domanda sola, `cheIndirizzoNostro`, e la usano tutti. È pura: niente rete, niente database, niente
 * variabili lette per nome; la leggono anche le pagine che girano nel browser.
 *
 * Una cosa questa funzione NON dice: se il negozio ha il sito del pulsante. Quello lo dice solo la sua riga nel
 * database (`haIlSitoDelPulsante`, in lib/agenzia/sito-del-pulsante-conta.ts). Un indirizzo `/sito/…` scritto a mano
 * può essere di un altro negozio, o di un sito che non c'è più (nono collaudo, G-1).
 */

/**
 * Il nome del progetto del marketplace su Vercel. Gli indirizzi che Vercel gli dà cominciano tutti così: quello
 * vecchio `mycity-phi.vercel.app` (`INDIRIZZI_VECCHI` in lib/dominio-unico.ts) e le anteprime
 * `mycity-<codice>-….vercel.app` e `mycity-git-<ramo>-….vercel.app`. Un sito di altri su Vercel
 * (`forno-rossi.vercel.app`) non comincia così.
 */
export const PROGETTO_SU_VERCEL = 'mycity';

/** Il nome della squadra su Vercel: sta negli indirizzi delle singole pubblicazioni (`mycity-<codice>-<squadra>.vercel.app`). */
const SQUADRA_SU_VERCEL = 'nicolaerotarus-projects';

/**
 * Il nome davanti a `.vercel.app` è di un indirizzo che il marketplace usa per sé? `mycity`, `mycity-…` e tutto ciò che
 * contiene il nome della squadra. È la regola che c'era già per non dare mai uno di questi nomi a un cliente
 * (lib/agenzia/sito-finito/dominio.ts, l'indirizzo nome.vercel.app del 29/11): adesso vive qui e la usano tutti e
 * due, così «nostro» vuol dire la stessa cosa per chi dà gli indirizzi e per chi li riconosce (nono collaudo, A-3).
 */
export function eUnNomeDelMarketplaceSuVercel(nome: string): boolean {
  return nome === PROGETTO_SU_VERCEL || nome.startsWith(`${PROGETTO_SU_VERCEL}-`) || nome.includes(SQUADRA_SU_VERCEL);
}

/** Che indirizzo nostro è: un sito fatto da noi (sotto `/sito`) o una pagina del marketplace, cioè la vetrina. */
export type IndirizzoNostro = 'sito' | 'vetrina';

function comeIndirizzo(valore: unknown): URL | null {
  if (typeof valore !== 'string') return null;
  const t = valore.trim();
  if (!t) return null;
  try {
    return new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
  } catch {
    return null;
  }
}

const VERCEL = '.vercel.app';

/** Il nome del computer, pulito: minuscolo, senza il punto finale («www.mycity-marketplace.com.»). */
const pulito = (host: string) => host.toLowerCase().replace(/\.$/, '');

/**
 * È un indirizzo del marketplace? Il dominio vero (`DOMINIO_MYCITY`, lib/contatti-pubblici.ts, «l'unico dominio che
 * il codice sa essere nostro») con i suoi sottodomini, e gli indirizzi del progetto su Vercel. `mycity.it` no: non
 * sappiamo se è nostro (lo dice lo stesso file).
 */
export function eUnHostNostro(host: string): boolean {
  const h = pulito(host);
  if (h === DOMINIO_MYCITY || h.endsWith(`.${DOMINIO_MYCITY}`)) return true;
  if (!h.endsWith(VERCEL)) return false;
  // Vercel dà un nome solo, senza punti: `mycity-x.forno.vercel.app` non è un indirizzo del progetto.
  const nome = h.slice(0, -VERCEL.length);
  return nome !== '' && !nome.includes('.') && eUnNomeDelMarketplaceSuVercel(nome);
}

/**
 * L'indirizzo è nostro? `'sito'` se sta sotto `/sito` (qualunque cosa ci sia dopo: un sito che non c'è è comunque un
 * indirizzo nostro), `'vetrina'` per ogni altra pagina del marketplace, `null` se non è nostro o non è un indirizzo.
 */
export function cheIndirizzoNostro(valore: unknown): IndirizzoNostro | null {
  const url = comeIndirizzo(valore);
  if (!url || !eUnHostNostro(url.hostname)) return null;
  // `new URL` ha già tolto i «..» e i «.» del percorso; le barre doppie («//sito/…») le salta il filtro.
  const primo = url.pathname.split('/').filter(Boolean)[0] ?? '';
  return primo.toLowerCase() === 'sito' ? 'sito' : 'vetrina';
}

/** L'indirizzo è nostro (la vetrina o un sito fatto da noi), quindi non è un sito suo. */
export const eUnIndirizzoNostro = (valore: unknown): boolean => cheIndirizzoNostro(valore) !== null;

/** È l'indirizzo di un sito fatto da noi (`/sito/…` su un indirizzo nostro)? */
export const eUnIndirizzoDeiNostriSiti = (valore: unknown): boolean => cheIndirizzoNostro(valore) === 'sito';

/** È la vetrina del negozio su MyCity (una pagina del marketplace che non sta sotto `/sito`)? */
export const eLaVetrinaSuMyCity = (valore: unknown): boolean => cheIndirizzoNostro(valore) === 'vetrina';

/** Il sito scritto in «I tuoi canali» è un sito suo, fatto da altri? Vuoto, o un indirizzo nostro: no. */
export function sitoScrittoSuo(website: unknown): boolean {
  return typeof website === 'string' && website.trim() !== '' && !eUnIndirizzoNostro(website);
}

/**
 * I canali del negozio senza il nostro indirizzo come sito suo: per chi conta il sito suo (il preventivo e l'offerta).
 * Il resto dei canali resta com'è; l'oggetto originale non si tocca.
 */
export function senzaIlNostroSito<T>(socials: T): T {
  if (!socials || typeof socials !== 'object') return socials;
  const { website, ...resto } = socials as Record<string, unknown>;
  return (eUnIndirizzoNostro(website) ? resto : socials) as T;
}
