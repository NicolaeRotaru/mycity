import { slugify } from '@/lib/store-site';
import { eUnNomeDelNostroProgettoSuVercel, PROGETTO_SU_VERCEL } from '@/lib/agenzia/indirizzi-nostri';

/**
 * L'INDIRIZZO TUTTO SUO: nome.vercel.app — 29/11/2026.
 *
 * Nicola, 29/11 ~15:10: «deve essere indirizzo nome.vercel.app per ogni cliente». Il sito del cliente resta servito
 * dal marketplace (un progetto Vercel solo, come Vercel consiglia per le piattaforme con tanti clienti): a ogni sito
 * pronto si aggiunge al progetto un indirizzo `nome.vercel.app`, e il portiere (middleware.ts) quando una pagina
 * arriva da quell'indirizzo mostra solo il sito di quel cliente.
 *
 * Questo file è puro e gira anche nel portiere: decide quali indirizzi provare e se un indirizzo è di un cliente.
 * La chiamata a Vercel e il salvataggio stanno in `indirizzo-vercel.ts`.
 */

export const SUFFISSO_VERCEL = '.vercel.app';

/** Un pezzo solo di nome di dominio: lettere, cifre, trattini in mezzo, al massimo 63 caratteri. */
const ETICHETTA = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** L'host senza porta, senza punto finale, in minuscolo. Stringa vuota se non c'è. */
export function pulisciHost(host: string | null | undefined): string {
  return typeof host === 'string' ? host.trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '') : '';
}

/**
 * Il nome di un indirizzo che il marketplace usa per sé e che non va mai dato a un cliente:
 *  - `mycity…` (mycity-phi.vercel.app, mycity-palestra.vercel.app, e le anteprime `mycity-git-…`);
 *  - tutto ciò che contiene il nome della squadra su Vercel (gli indirizzi delle singole pubblicazioni:
 *    `mycity-<codice>-nicolaerotarus-projects.vercel.app`).
 */
// Decimo collaudo (A D1), 11/12/2026: questa regola è più larga di quella che riconosce gli indirizzi nostri
// (lib/agenzia/indirizzi-nostri.ts), e deve esserlo. A un cliente non diamo un nome che sembra nostro, anche se non lo
// è: `mycity-palestra` è libero, ma non va a una palestra. Chi riconosce gli indirizzi scritti dal negozio guarda solo
// i nomi davvero nostri: `mycity-pizzeria.vercel.app` scritto da un negozio è il suo sito, non la vetrina di MyCity.
// I nomi davvero nostri stanno dentro questa regola: quello che riconosciamo come nostro non lo diamo mai a un cliente.
export function eUnNomeDaNonDareAiClienti(nome: string): boolean {
  return nome === PROGETTO_SU_VERCEL || nome.startsWith(`${PROGETTO_SU_VERCEL}-`) || eUnNomeDelNostroProgettoSuVercel(nome);
}
const eDelMarketplace = eUnNomeDaNonDareAiClienti;

/**
 * Questo host è l'indirizzo del sito di un cliente? Vero solo per `<un nome>.vercel.app` che non sia uno degli
 * indirizzi del marketplace. Al progetto arrivano solo gli indirizzi che gli abbiamo aggiunto noi; il nome che non
 * corrisponde a nessun sito pronto, la pagina lo risponde «Questo sito non c'è».
 */
export function eUnHostDiUnSitoCliente(host: string | null | undefined): boolean {
  const h = pulisciHost(host);
  if (!h.endsWith(SUFFISSO_VERCEL)) return false;
  const nome = h.slice(0, -SUFFISSO_VERCEL.length);
  return ETICHETTA.test(nome) && !eDelMarketplace(nome);
}

/**
 * Un'attività di prova: il nome comincia con «PROVA» («PROVA - Raquel Cafè», «PROVA SDG - attività finta»), come le
 * iscrive il team per provare il giro. Non prende mai l'indirizzo nome.vercel.app: il sito resterebbe pubblico, col
 * nome di un locale vero che non è nostro cliente, e il nome su vercel.app resterebbe preso.
 */
export function eUnAttivitaDiProva(nome: string | null | undefined): boolean {
  return typeof nome === 'string' && /^\s*prova\b/i.test(nome);
}

/** I percorsi che l'indirizzo di un cliente lascia passare: la home e una pagina sola (`/il-locale`). */
export function percorsoDelSitoSulSuoIndirizzo(pathname: string): string | null {
  const m = /^\/([a-z0-9-]{1,60})?\/?$/.exec(pathname.toLowerCase());
  if (!m) return null;
  return m[1] ? `/${m[1]}` : '/';
}

/**
 * Gli indirizzi da provare, nell'ordine: `raquel-cafe.vercel.app`, poi `raquel-cafe-piacenza.vercel.app`, poi
 * `raquel-cafe-ffb27af9.vercel.app` (le 8 cifre dell'indirizzo provvisorio: quello è libero quasi sempre). I nomi
 * su vercel.app sono di tutto il mondo: un nome comune può essere già di qualcun altro. Un nome che è «mycity» o
 * comincia con «mycity-» non si dà (sono gli indirizzi del marketplace): si prova subito quello con le cifre.
 */
export function candidatiDelDominio(sellerId: string, nome: string): string[] {
  const id = typeof sellerId === 'string' ? sellerId.trim().toLowerCase() : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) return [];
  const base = slugify(typeof nome === 'string' ? nome : '').slice(0, 40).replace(/-+$/, '');
  const conCifre = `${base || 'sito'}-${id.slice(0, 8)}`;
  const nomi = base && !eDelMarketplace(base) ? [base, `${base}-piacenza`, conCifre] : [eDelMarketplace(conCifre) ? `sito-${conCifre}` : conCifre];
  return [...new Set(nomi)].filter((n) => ETICHETTA.test(n) && !eDelMarketplace(n)).map((n) => `${n}${SUFFISSO_VERCEL}`);
}
