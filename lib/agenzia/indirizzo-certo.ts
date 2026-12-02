/**
 * L'INDIRIZZO CERTO — spostato qui il 3/12/2026 da lib/agenti/aggiungi.ts (che lo riesporta uguale), perché serve anche a
 * `iscriviAttivita` (lib/agenzia/nuova-attivita.ts) e aggiungi.ts importa già da lì: così non nasce un giro di import.
 */
/**
 * 2/12/2026 (collaudo) — Un indirizzo vero ha la via o il civico. «Piacenza», «29121 Piacenza» o niente non bastano:
 * col solo comune due «Bar Sport» della stessa città sembravano lo stesso posto (`stessoIndirizzo` dice sì se uno
 * dei due è contenuto nell'altro), e il negozio prendeva «Piacenza» come indirizzo.
 */
// Il confine dopo la parola non è `\b`: dopo un punto («Loc.») o una «à» («Località») `\b` non scatta (secondo collaudo).
const VIA = /(?:^|[\s,(])(?:via|viale|v\.le|piazza|p\.zza|p\.za|p\.le|piazzale|corso|c\.so|strada|str\.|stradone|stradella|largo|vicolo|vico|borgo|galleria|localit[aà]|loc\.|frazione|fraz\.|contrada|cantone|lungo\w+)(?=[\s,.]|$)/i;
export function indirizzoCerto(x: string | null | undefined): boolean {
  const t = String(x ?? '').trim();
  if (!t) return false;
  return VIA.test(t) || /\d/.test(t.replace(/\b\d{5}\b/g, ''));
}

/** Due indirizzi sono lo stesso posto? Si confrontano lettere e numeri, senza maiuscole, spazi e punteggiatura. */
export function stessoIndirizzo(a: string | null | undefined, b: string | null | undefined): boolean {
  const pulito = (x: string | null | undefined) => String(x ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  const x = pulito(a);
  const y = pulito(b);
  if (!x || !y) return true;
  return x.includes(y) || y.includes(x);
}
