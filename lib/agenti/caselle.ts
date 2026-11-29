// LE QUATTRO CASELLE DELLA SCHEDA DEL CLIENTE — 29/11/2026.
//
// Nicola: «le 2 caselle trasformale in 4 (ma basta compilare solo una per far partire l'analisi) in cui bisogna
// inserire: nome e città, link maps, social e l'ultima casella il sito». Qui si leggono le quattro caselle e si
// decide da dove parte l'analisi:
//  · il link di Google Maps, se c'è e si legge (è il più preciso: porta il punto sulla mappa);
//  · altrimenti il nome e la città;
//  · con solo il social o solo il sito, il nome si ricava: dal titolo del sito, dal nome del profilo, o dal dominio.
// I due campi di prima (`testo` e `canale`) valgono ancora, così una pagina rimasta aperta sul telefono funziona.
// Il sito e il social si capiscono come prima (lib/agenti/canale-venditore.ts): uno scritto nella casella
// sbagliata vale lo stesso, perché chi è in strada non deve fermarsi a correggere.

import { leggiCanaleDelVenditore, type CanaleDelVenditore } from './canale-venditore';
import { nomeDelProfilo } from './profili';

export type Caselle = { nome: string; maps: string; social: string; sito: string };

const pulita = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Le quattro caselle dal corpo della richiesta. */
export function leggiCaselle(corpo: unknown): Caselle {
  const c = (corpo && typeof corpo === 'object' ? corpo : {}) as Record<string, unknown>;
  const vecchioCanale = pulita(c.canale, 300);
  const eUnSito = !!leggiCanaleDelVenditore(vecchioCanale)?.sito;
  const k: Caselle = {
    nome: pulita(c.nome, 300),
    maps: pulita(c.maps, 2000) || pulita(c.testo, 2000),
    social: pulita(c.social, 300) || (vecchioCanale && !eUnSito ? vecchioCanale : ''),
    sito: pulita(c.sito, 300) || (eUnSito ? vecchioCanale : ''),
  };
  // Il link di Google Maps incollato nella casella del social o del sito: si sposta nella sua.
  for (const campo of ['social', 'sito'] as const) {
    if (!k.maps && LINK_DI_MAPS.test(k[campo])) { k.maps = k[campo]; k[campo] = ''; }
  }
  return k;
}

/** Un link di Google Maps (corto o lungo): va nella casella del link, mai fra i social o come sito. */
const LINK_DI_MAPS = /(^|\/\/|\s)(maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs|share\.google|maps\.google\.[a-z.]+|(www\.)?google\.[a-z.]+\/maps)\b/i;

export const tutteVuote = (k: Caselle): boolean => !k.nome && !k.maps && !k.social && !k.sito;

/** Il sito e i profili scritti nelle due caselle, uniti in uno. `null` se non si capisce niente. */
export function canaleDalleCaselle(k: Caselle): CanaleDelVenditore | null {
  const so = leggiCanaleDelVenditore(k.social);
  const si = leggiCanaleDelVenditore(k.sito);
  const unito: CanaleDelVenditore = {
    sito: si?.sito ?? so?.sito ?? null,
    instagram: so?.instagram ?? si?.instagram ?? null,
    facebook: so?.facebook ?? si?.facebook ?? null,
    tiktok: so?.tiktok ?? si?.tiktok ?? null,
  };
  return unito.sito || unito.instagram || unito.facebook || unito.tiktok ? unito : null;
}

/** «raquel_cafe23» → «Raquel Cafe23». */
const comeNome = (t: string) => t.replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/(^|\s)\p{L}/gu, (x) => x.toUpperCase());

/** Il nome dell'attività dal profilo: Instagram, TikTok o Facebook. Il profilo arriva come nome («raquel_cafe23»),
 *  ma un link intero si legge lo stesso. */
export function nomeDalProfilo(canale: CanaleDelVenditore | null): string | null {
  if (!canale) return null;
  const handle = (v: string | null) => {
    const t = String(v ?? '').trim();
    if (!t) return null;
    if (/^https?:\/\//i.test(t)) return nomeDelProfilo(t) ?? t.match(/facebook\.com\/(?!profile\.php)([A-Za-z0-9.]{2,50})\/?$/i)?.[1] ?? null;
    return /^@?[A-Za-z0-9._]{2,50}$/.test(t) && !/^profile\.php$/i.test(t) ? t.replace(/^@+/, '') : null;
  };
  const da = handle(canale.instagram) ?? handle(canale.tiktok) ?? handle(canale.facebook);
  const nome = da ? comeNome(da) : '';
  return nome.length >= 3 ? nome : null;
}

/** Titoli che non dicono il nome: «Home», «Benvenuti», «Pagina iniziale»… */
const TITOLO_VUOTO = /^(home( ?page)?|benvenut[io]|welcome|pagina (iniziale|principale)|index|sito (web )?ufficiale|coming soon|in costruzione)$/i;

/** Il nome dal titolo del sito: «Raquel Cafè | Caffetteria a Piacenza» → «Raquel Cafè». */
export function nomeDalTitolo(titolo: string | null | undefined): string | null {
  const pezzi = String(titolo ?? '').split(/\s+[|·•–—:-]\s+|\s*[|·•]\s*/).map((p) => p.trim()).filter((p) => p.length >= 3 && !TITOLO_VUOTO.test(p));
  const nome = pezzi[0]?.slice(0, 80) ?? '';
  return nome.length >= 3 ? nome : null;
}

/** L'ultima strada: il nome dal dominio («https://www.raquelcafe.it/» → «Raquelcafe»). */
export function nomeDalDominio(indirizzo: string | null | undefined): string | null {
  let host = '';
  try { host = new URL(String(indirizzo ?? '')).hostname.toLowerCase(); } catch { return null; }
  // Un sito fatto con Google Sites: il nome sta nel percorso (sites.google.com/view/raquelcafe).
  if (host === 'sites.google.com') {
    const pezzo = String(indirizzo).match(/sites\.google\.com\/view\/([^/?#]{3,60})/i)?.[1] ?? '';
    const nome = comeNome(pezzo.replace(/-/g, ' '));
    return nome.length >= 3 ? nome : null;
  }
  const parti = host.replace(/^www\./, '').split('.');
  const radice = parti.length >= 2 ? parti[parti.length - 2] : '';
  const nome = comeNome(radice.replace(/-/g, ' '));
  return nome.length >= 3 ? nome : null;
}
