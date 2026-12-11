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

/**
 * Due indirizzi sono lo stesso posto? 3/12/2026 (collaudo): prima bastava che uno fosse dentro l'altro, e «Via Roma 1»
 * valeva come «Via Roma 12», «Via Roma» come «Via Roma 45». Ora si confrontano la via e il civico, a parole intere:
 * stessa via e stesso civico. Uno col civico e l'altro senza non sono lo stesso posto. Non contano maiuscole, accenti,
 * punteggiatura, CAP, «Piacenza», «PC», «Italia», le iniziali («Via G. Verdi») e le preposizioni («Via dei Mille»);
 * le abbreviazioni («V.le», «P.zza», «C.so») valgono come la parola intera. Quello che viene dopo il civico (la città,
 * «scala B») e prima del nome della via (il nome del negozio) non conta.
 * Se uno dei due è vuoto si risponde sì: decide chi chiama, con `indirizzoCerto`.
 */
const ABBREVIAZIONI: [RegExp, string][] = [
  [/\bv\.\s*le\b/g, 'viale'],
  [/\bp\.?\s*zza\b/g, 'piazza'],
  [/\bp\.\s*za\b/g, 'piazza'],
  [/\bp\.\s*le\b/g, 'piazzale'],
  [/\bc\.\s*so\b/g, 'corso'],
  [/\bstr\./g, 'strada'],
  [/\bloc\./g, 'localita'],
  [/\bfraz\./g, 'frazione'],
];
const NOMI_DI_VIA = /^(?:via|viale|piazza|piazzale|corso|strada|stradone|stradella|largo|vicolo|vico|borgo|galleria|localita|frazione|contrada|cantone|lungo\w+)$/;
const FUORI = new Set(['piacenza', 'pc', 'italia', 'italy', 'n', 'nr', 'num', 'numero', 'civ', 'civico', 'di', 'del', 'della', 'dello', 'dei', 'degli', 'delle', 'al', 'alla', 'snc']);

// Le aggiunte dopo il civico («interno 3», «scala B», «1° piano») non sono il civico: si tolgono, solo se un
// numero le precede, così «Via del Piano 5» resta com'è. Si ripete perché possono essere più d'una. Il civico può avere
// la sua lettera («10/A», «10 A»), e fra civico e aggiunta possono stare anche «/», «-» e «(» («10 - int. 3»,
// «10 (interno 3)»); l'interno può avere la sua lettera («interno 3/B»). Il «km» invece NON è un'aggiunta: su una
// strada numerata («SS 16 km 5») è lui il civico. Niente lookbehind (vietati nel sito, s02-controllo-07): il civico
// e il separatore si catturano e si rimettono; le aggiunte in fila si tolgono una per giro.
const CODA_DOPO_CIVICO = new RegExp(
  // il civico (con la sua lettera) e il separatore, che si rimettono
  "(\\d(?:\\s*[/-]?\\s*[a-z])?[\\s,./(-]+)" +
    // 11/12/2026 — il comune e il CAP messi fra il civico e l'aggiunta («10, 29121 Piacenza, 1° piano»): contano come la coda
    "(?:(?:\\d{5}\\s+)?[a-z][a-z' ]*,\\s*)?" +
    "(?:" +
    "(?:interno|int|scala|sc|piano)\\b\\.?\\s*[a-z0-9]+(?:[/-][a-z0-9]+)?" +
    "|\\d+\\s*[°º]?\\s*piano\\b" +
    // 11/12/2026 — «2° p.», «p. 1», «p.t.» (piano terra) e «c/o Studio Rossi» (presso): senza, la lettera entrava nel civico
    "|\\d+\\s*[°º]\\s*p\\b\\.?" +
    "|p\\.?\\s?t\\b\\.?" +
    "|p\\.\\s*\\d+" +
    // il «c/o» va fino alla virgola, ma non se dopo la virgola c'è solo un numero («5 c/o Rossi, 2»): quel numero
    // diventerebbe il civico, e «Via Roma 5 c/o Rossi, 2» sarebbe «Via Roma 2». Lì l'indirizzo resta com'è.
    "|c/o\\b[^,]*(?![^,]|,\\s*\\d{1,4}(?!\\d)(?:\\s*[/-]?\\s*[a-z])?\\s*(?:,|$))" +
    ")",
  "g",
);

function viaECivico(x: string | null | undefined): { via: string; civico: string } | null {
  let t = String(x ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  for (const [re, parola] of ABBREVIAZIONI) t = t.replace(re, parola);
  for (let n = 0; n < 5; n++) {
    const senza = t.replace(CODA_DOPO_CIVICO, '$1 ');
    if (senza === t) break;
    t = senza;
  }
  const pezzi = t.split(/[^a-z0-9]+/).filter((p) => p && !/^\d{5}$/.test(p));
  // Il civico è l'ultimo numero (il CAP è già fuori), con la lettera che lo segue: «6/B» e «6b» sono lo stesso.
  let i = -1;
  for (let k = pezzi.length - 1; k >= 0; k--) if (/^\d/.test(pezzi[k])) { i = k; break; }
  let civico = '';
  let prima = pezzi;
  if (i >= 0) {
    civico = pezzi[i] + (/^[a-z]$/.test(pezzi[i + 1] ?? '') ? pezzi[i + 1] : '');
    prima = pezzi.slice(0, i);
  }
  const inizio = prima.findIndex((p) => NOMI_DI_VIA.test(p));
  const via = (inizio >= 0 ? prima.slice(inizio) : prima).filter((p) => p.length > 1 && !FUORI.has(p)).join(' ');
  if (!via && !civico) return null;
  return { via, civico };
}

export function stessoIndirizzo(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = viaECivico(a);
  const y = viaECivico(b);
  if (!x || !y) return true;
  return x.via === y.via && x.civico === y.civico;
}
