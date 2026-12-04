/**
 * I PORTATORI — chi ha consigliato un negozio a MyCity.
 *
 * 4/12/2026 — Nicola vuole far entrare i negozi «tramite altri»: associazioni di commercianti, una
 * torrefazione che rifornisce i bar, agenti. Chi li manda scrive ai soci un link come
 * `https://…/entra?da=<portatore>`. Il portatore viaggia SOLO nell'indirizzo (`?da=…`), mai in un
 * cookie o in localStorage: così non serve il consenso ai cookie. Da /entra passa a /sell, e
 * /api/seller/apply lo salva su `profiles.portatore` (migrazione 999zp).
 *
 * Due cose diverse, tenute separate:
 *  · lo SLUG è valido se ha il formato giusto (minuscole, cifre, trattini, al massimo 40 caratteri):
 *    allora si porta avanti e si salva, anche se non lo conosciamo;
 *  · il NOME leggibile («Ti ha mandato qui …») si mostra solo se lo slug è nell'elenco qui sotto.
 *    Uno slug sconosciuto non mostra nessun nome: chiunque può scrivere `?da=quello-che-vuole`, e
 *    la pagina non deve mai far dire a MyCity il nome di qualcuno che non l'ha firmato.
 *
 * Il formato è lo stesso del vincolo CHECK della migrazione: se si cambia uno, si cambia l'altro.
 */

/** Il formato di uno slug: minuscole, cifre, trattini; comincia con una lettera o una cifra; al massimo 40. */
export const FORMATO_PORTATORE = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** Il nome dell'argomento nell'indirizzo: `/entra?da=…`, `/sell?da=…`. */
export const PARAMETRO_PORTATORE = 'da';

/**
 * L'ELENCO FISSO: slug → nome leggibile. Lo completa Nicola quando un'associazione o un agente firma.
 * Qui ci sono solo voci di ESEMPIO, neutre: niente nomi di associazioni o negozi reali finché
 * non c'è la firma. Le voci di esempio vanno tolte o sostituite prima di mandare i link ai soci.
 */
export const PORTATORI: Readonly<Record<string, string>> = {
  // DA COMPLETARE (Nicola): aggiungere qui una riga per ogni portatore che ha firmato, ad esempio
  //   'nome-portatore': 'Nome come lo leggerà il negoziante',
  'esempio-associazione': "la tua associazione di categoria (voce d'esempio)",
  'esempio-fornitore': 'il tuo fornitore di fiducia (voce d\'esempio)',
};

/**
 * Lo slug pulito, oppure `null` se non è un portatore valido. Accetta qualunque cosa (un indirizzo
 * può contenere di tutto): spazi e maiuscole si sistemano, il resto che non rispetta il formato
 * si scarta. Non lancia mai: il portatore non deve far fallire niente.
 */
export function portatoreValido(valore: unknown): string | null {
  if (typeof valore !== 'string') return null;
  const slug = valore.trim().toLowerCase();
  return FORMATO_PORTATORE.test(slug) ? slug : null;
}

/** Il portatore dentro una query come `?da=x` (quella di `window.location.search`), oppure `null`. */
export function portatoreDallIndirizzo(query: string): string | null {
  return portatoreValido(new URLSearchParams(query).get(PARAMETRO_PORTATORE));
}

/** Il nome leggibile di un portatore dell'elenco, oppure `null` se lo slug non c'è (o non è valido). */
export function nomeDelPortatore(slug: unknown): string | null {
  const pulito = portatoreValido(slug);
  // `hasOwn`, non `PORTATORI[slug]`: «constructor» e «toString» hanno il formato di uno slug.
  if (!pulito || !Object.hasOwn(PORTATORI, pulito)) return null;
  return PORTATORI[pulito];
}

/** Dove porta il bottone di /entra: la pagina «Vendi», col portatore se c'è. */
export function indirizzoVendi(portatore: unknown): string {
  const slug = portatoreValido(portatore);
  return slug ? `/sell?${PARAMETRO_PORTATORE}=${slug}` : '/sell';
}

/** L'accesso che riporta a «Vendi» senza perdere il portatore (la query viaggia dentro `returnTo`). */
export function indirizzoAccessoPerVendere(portatore: unknown, pagina: 'sign-in' | 'sign-up' = 'sign-in'): string {
  const ritorno = encodeURIComponent(indirizzoVendi(portatore));
  return pagina === 'sign-up' ? `/sign-up?role=seller&returnTo=${ritorno}` : `/sign-in?returnTo=${ritorno}`;
}
