import { DOMINIO_MYCITY } from '@/lib/contatti-pubblici';

/**
 * GLI INDIRIZZI DI MYCITY SCRITTI COME «SITO» — nono collaudo del pulsante «Genera il mio sito», 10/12/2026.
 *
 * Nella casella «Sito web» di «I tuoi canali» il negozio può scrivere un indirizzo che è nostro:
 *  · una vetrina sul marketplace, `https://www.mycity-marketplace.com/store/<id>`: la sua o quella di un altro negozio;
 *  · un sito fatto da noi, `/sito/<nome>-<8 cifre>`: il suo, quello di un altro negozio, o quello nato con un ordine;
 *  · un'altra pagina del marketplace: la pagina principale, il pannello del negozio (decimo collaudo, B M-1).
 * Nessuno di questi è un sito suo, fatto da altri. Prima ogni schermata se lo chiedeva a modo suo: le 12 voci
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
 * Il nome del progetto del marketplace su Vercel. Non basta da solo a dire che un indirizzo è nostro: i nomi su
 * vercel.app sono di tutto il mondo. Il progetto ha avuto `mycity-phi`, non `mycity`: Vercel aggiunge un pezzo al
 * nome quando il nome da solo è già preso. Serve a chi dà gli indirizzi ai clienti, per non dargli mai un nome che
 * sembra nostro (lib/agenzia/sito-finito/dominio.ts).
 */
export const PROGETTO_SU_VERCEL = 'mycity';

/** Il nome della squadra su Vercel: sta negli indirizzi delle anteprime e delle singole pubblicazioni. */
export const SQUADRA_SU_VERCEL = 'nicolaerotarus-projects';

/**
 * I nomi su vercel.app che il progetto ha avuto per sé: quello vecchio, `mycity-phi.vercel.app`. È lo stesso di
 * `INDIRIZZI_VECCHI` in lib/dominio-unico.ts; non si importa da lì perché quel file legge le variabili del server, e
 * questo gira anche nel browser. Una prova controlla che i due elenchi dicano la stessa cosa.
 */
export const NOMI_DEL_PROGETTO_SU_VERCEL: readonly string[] = ['mycity-phi'];

/**
 * Decimo collaudo (A D1), 11/12/2026 — Il nome davanti a `.vercel.app` è DAVVERO del marketplace? Solo i nomi del
 * progetto (`mycity-phi`) e quelli con dentro il nome della squadra: le anteprime `mycity-git-<ramo>-<squadra>` e le
 * pubblicazioni `mycity-<codice>-<squadra>`. Prima valeva anche ogni nome che comincia con «mycity-»: così
 * `mycity-pizzeria-piacenza.vercel.app`, il sito di un altro, passava per la vetrina di MyCity e non contava come
 * sito suo. La regola larga resta solo dove serve, cioè per non dare quei nomi a un cliente.
 */
export function eUnNomeDelNostroProgettoSuVercel(nome: string): boolean {
  return NOMI_DEL_PROGETTO_SU_VERCEL.includes(nome) || nome.includes(SQUADRA_SU_VERCEL);
}

/**
 * Che indirizzo nostro è: un sito fatto da noi (sotto `/sito`), una vetrina (`/store/<id>`), o un'altra pagina del
 * marketplace (la pagina principale, il pannello del negozio, una categoria). Decimo collaudo (B M-1): prima ogni
 * pagina fuori da `/sito` valeva «la tua vetrina», anche la vetrina di un altro negozio o il pannello.
 */
export type IndirizzoNostro = 'sito' | 'vetrina' | 'pagina';

/**
 * Lo stesso indirizzo, detto per un negozio preciso. «La tua vetrina» solo per `/store/<il suo id>`: la vetrina di un
 * altro negozio è `vetrina-altrui`, e una pagina che non è una vetrina è `pagina`.
 */
export type IndirizzoNostroDelNegozio = 'sito' | 'vetrina-sua' | 'vetrina-altrui' | 'pagina';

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
 * sappiamo se è nostro (lo dice lo stesso file). E nemmeno `mycity.vercel.app` o `mycity-forno.vercel.app`.
 */
export function eUnHostNostro(host: string): boolean {
  const h = pulito(host);
  if (h === DOMINIO_MYCITY || h.endsWith(`.${DOMINIO_MYCITY}`)) return true;
  if (!h.endsWith(VERCEL)) return false;
  // Vercel dà un nome solo, senza punti: `mycity-x.forno.vercel.app` non è un indirizzo del progetto.
  const nome = h.slice(0, -VERCEL.length);
  return nome !== '' && !nome.includes('.') && eUnNomeDelNostroProgettoSuVercel(nome);
}

/**
 * I primi due pezzi del percorso, in minuscolo e decodificati: `/%73ito/…` è `/sito/…` per il browser, e lo è anche
 * qui (decimo collaudo, A D1). `new URL` ha già tolto i «..» e i «.»; le barre doppie («//sito/…») le salta il filtro.
 */
function pezziDelPercorso(url: URL): [string, string] {
  const [primo = '', secondo = ''] = url.pathname.split('/').filter(Boolean).map((p) => {
    try {
      return decodeURIComponent(p).toLowerCase();
    } catch {
      return p.toLowerCase();
    }
  });
  return [primo, secondo];
}

/**
 * L'indirizzo è nostro? `'sito'` se sta sotto `/sito` (qualunque cosa ci sia dopo: un sito che non c'è è comunque un
 * indirizzo nostro), `'vetrina'` per `/store/<id>`, `'pagina'` per ogni altra pagina del marketplace, `null` se non è
 * nostro o non è un indirizzo.
 */
export function cheIndirizzoNostro(valore: unknown): IndirizzoNostro | null {
  const url = comeIndirizzo(valore);
  if (!url || !eUnHostNostro(url.hostname)) return null;
  const [primo, secondo] = pezziDelPercorso(url);
  if (primo === 'sito') return 'sito';
  return primo === 'store' && secondo !== '' ? 'vetrina' : 'pagina';
}

/** Il codice di un negozio: la vetrina si apre solo con quello (`/store/<codice>`, lib/queries/catalogo.ts). */
const CODICE_NEGOZIO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * L'indirizzo, detto per il negozio `idNegozio`: la sua vetrina solo se il codice dopo `/store/` è il suo, la vetrina
 * di un altro se è il codice di un altro. Vale `pagina` quando non si può dire di chi è, perché «è una pagina di
 * MyCity» è vero per ogni vetrina e «la tua vetrina» no:
 *  · senza l'id del negozio;
 *  · con un nome al posto del codice (`/store/forno-di-prova`): lì non risponde nessuna vetrina.
 */
export function cheIndirizzoNostroDelNegozio(valore: unknown, idNegozio: string | null | undefined): IndirizzoNostroDelNegozio | null {
  const tipo = cheIndirizzoNostro(valore);
  if (tipo !== 'vetrina') return tipo;
  const codice = pezziDelPercorso(comeIndirizzo(valore) as URL)[1];
  if (typeof idNegozio !== 'string' || idNegozio.trim() === '' || !CODICE_NEGOZIO.test(codice)) return 'pagina';
  return codice === idNegozio.trim().toLowerCase() ? 'vetrina-sua' : 'vetrina-altrui';
}

/**
 * Per le schermate che leggono da sé la casella «Sito web» (l'Analisi, le 12 voci) e sanno dal server di chi è la
 * vetrina scritta (`indirizzoNostro` del preventivo, che conosce l'id del negozio). «La tua vetrina» solo se tutti e due
 * vedono una vetrina: se il negozio ha appena cambiato la casella e il preventivo non è ancora riletto, vale «una pagina
 * di MyCity», che per ogni vetrina è vero.
 */
export function indirizzoNostroDaMostrare(scritto: unknown, dalServer: IndirizzoNostroDelNegozio | null | undefined): IndirizzoNostroDelNegozio | null {
  const tipo = cheIndirizzoNostro(scritto);
  if (tipo !== 'vetrina') return tipo;
  return dalServer === 'vetrina-sua' || dalServer === 'vetrina-altrui' ? dalServer : 'pagina';
}

/** L'indirizzo è nostro (la vetrina o un sito fatto da noi), quindi non è un sito suo. */
export const eUnIndirizzoNostro = (valore: unknown): boolean => cheIndirizzoNostro(valore) !== null;

/** È l'indirizzo di un sito fatto da noi (`/sito/…` su un indirizzo nostro)? */
export const eUnIndirizzoDeiNostriSiti = (valore: unknown): boolean => cheIndirizzoNostro(valore) === 'sito';

/** È una pagina del marketplace fuori da `/sito`: una vetrina (sua o di altri) o un'altra pagina? Non è un sito suo. */
export const eUnaPaginaDelMarketplace = (valore: unknown): boolean => {
  const tipo = cheIndirizzoNostro(valore);
  return tipo === 'vetrina' || tipo === 'pagina';
};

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
