/**
 * LA MODALITÀ NOTTURNA — 29/11/2026.
 *
 * Nicola: «aggiungi a mycity la funzionalità di cambia lo schermo in modalità notturna».
 *
 * ── In parole semplici ───────────────────────────────────────────────────────
 * I colori del sito sono scritti in circa 380 file, con le classi di Tailwind (`bg-white`,
 * `text-ink-800`, `border-cream-200`…): più di seimila punti. Riscriverli uno per uno per il buio
 * vorrebbe dire toccare ogni file. Qui si fa in un punto solo: ogni colore della tavolozza diventa una
 * variabile, e la notte cambia il valore delle variabili, non le classi. Di giorno i valori sono
 * gli stessi esadecimali di sempre, quindi il sito chiaro resta identico al pixel.
 *
 * ── Il trucco dei due insiemi ────────────────────────────────────────────────
 * Lo stesso colore fa due mestieri diversi. `ink-900` è il testo dei titoli (di notte deve diventare
 * chiaro) ma anche il fondo della barra laterale dell'admin (deve restare scuro). Per questo ogni tono
 * ha due variabili:
 *  - `--fondo-<famiglia>-<tono>`: lo usano gli sfondi e le sfumature (`bg-…`, `from-…`);
 *  - `--tinta-<famiglia>-<tono>`: lo usano testo, bordi, anelli, icone (`text-…`, `border-…`, `ring-…`).
 * Di notte i fondi chiari diventano scuri, i fondi pieni (pulsanti terracotta, barra scura, pastiglie
 * gialle) restano come sono, e le tinte si capovolgono: il testo scuro diventa chiaro.
 *
 * ── Le isole ─────────────────────────────────────────────────────────────────
 * Un fondo pieno resta uguale anche di notte, e quello che c'è sopra era stato pensato per il giorno:
 * il testo scuro sulla pastiglia gialla, il testo chiaro sulla barra scura. Allora ogni elemento con un
 * fondo pieno diventa un'«isola»: dentro di sé rimette i valori del giorno. E se dentro un'isola c'è di
 * nuovo un fondo chiaro (il menu bianco che si apre sopra la barra scura), lì si torna alla notte.
 * Le variabili CSS si ereditano dall'antenato più vicino che le dichiara, quindi l'annidamento si
 * risolve da solo.
 *
 * ── Dove si accende ──────────────────────────────────────────────────────────
 * `data-tema="scuro"` su `<html>`. Lo scrive il server leggendo il cookie `mc_tema` (app/layout.tsx),
 * così la pagina arriva già scura e non lampeggia; l'interruttore nei menu dell'account lo cambia al
 * volo (components/account/InterruttoreNotturno.tsx). Solo sullo schermo: in stampa (ricevute,
 * etichette) resta il giorno, perché il testo chiaro sulla carta bianca non si leggerebbe.
 * I posti che mostrano il sito di un cliente (la bozza del sito, l'anteprima) portano la classe
 * `tema-sempre-chiaro`: il sito di un negozio non cambia colore perché chi lo guarda ha il buio acceso.
 *
 * 🟢 Puro: niente React, niente rete. Lo legge `tailwind.config.ts` (senza alias `@/`: Tailwind carica
 * questo file da solo) e lo eseguono le prove.
 */

export type Rampa = Record<string, string>;
export type Tavolozza = Record<string, Rampa>;

/** Il cookie che ricorda la scelta, letto dal server per disegnare la pagina già scura. */
export const COOKIE_TEMA = 'mc_tema';
export const ATTRIBUTO_TEMA = 'data-tema';
export const TEMA_SCURO = 'scuro';
/** Un anno, come la lingua (NEXT_LOCALE). */
export const DURATA_COOKIE_TEMA_SECONDI = 365 * 24 * 60 * 60;
/** La classe dei contenitori che restano sempre chiari (il sito di un cliente mostrato dentro MyCity). */
export const CLASSE_SEMPRE_CHIARO = 'tema-sempre-chiaro';

/** Il fondo della pagina di notte: un carbone caldo, parente dell'inchiostro del marchio. */
export const PAGINA_NOTTE = '#161412';
/** Il fondo delle schede di notte (quello che di giorno è bianco). */
export const SCHEDA_NOTTE = '#221F1C';

/**
 * I neutri del marchio, tarati a mano: panna, superficie e inchiostro. Sono il 90% dei colori del sito
 * e una formula li sbaglierebbe (il panna di giorno è caldo, il suo buio deve restare caldo).
 * Solo i toni che cambiano: quelli che mancano restano uguali al giorno.
 */
const NEUTRI_FONDO: Tavolozza = {
  white: { DEFAULT: SCHEDA_NOTTE },
  cream: { 50: '#1C1A17', 100: PAGINA_NOTTE, 200: '#2B2723', 300: '#3A342E', 400: '#4A4239', 500: '#5E5346' },
  surface: { 0: SCHEDA_NOTTE, 50: '#1C1A17', 100: '#282522', 200: '#33302C', 300: '#403B36' },
  // ink-400…900 come fondo sono già scuri (la barra dell'admin, i pulsanti neri): restano.
  ink: { 50: '#262320', 100: '#2E2A27', 200: '#3A3632', 300: '#4D4843' },
};

const NEUTRI_TINTA: Tavolozza = {
  cream: { 50: '#262320', 100: '#2B2724', 200: '#36312C', 300: '#443D36', 400: '#6B6052', 500: '#8C7D69' },
  surface: { 0: SCHEDA_NOTTE, 50: '#2A2724', 100: '#322E2B', 200: '#3D3935', 300: '#4D4843' },
  ink: {
    50: '#2A2724', 100: '#36322E', 200: '#4A4540', 300: '#6E6862', 400: '#A39C93',
    500: '#BDB6AD', 600: '#CFC9C1', 700: '#DCD7D0', 800: '#E9E5DF', 900: '#F5F2ED',
  },
};

const NEUTRI = new Set(['white', 'cream', 'surface', 'ink']);

/** I toni chiari che di notte diventano scuri, per le famiglie a colori. Gli altri sono «fondi pieni». */
const TONI_CHIARI_COLORE = ['50', '100', '200'];
/** Per l'inchiostro: fino a 300 è un grigio chiaro (scheletri, pastiglie), da 400 è un fondo scuro. */
const TONI_CHIARI_INK = ['50', '100', '200', '300'];

/** Di notte il testo di un tono preso in prestito da un altro tono della stessa famiglia. */
const TINTA_CAPOVOLTA: Record<string, string> = {
  300: '300', 400: '400', 500: '400', 600: '300', 700: '300', 800: '200', 900: '100', 950: '50',
};
/** I toni chiari usati come bordo o fondo di testo: una velatura del colore sul fondo scuro. */
const VELATURA_TINTA: Record<string, number> = { 50: 0.16, 100: 0.26, 200: 0.4 };
const VELATURA_FONDO: Record<string, number> = { 50: 0.12, 100: 0.2, 200: 0.3 };

// ── Colori ───────────────────────────────────────────────────────────────────

function rgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const pieno = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt(pieno.slice(i, i + 2), 16)) as [number, number, number];
}

/** `#C0492C` → `192 73 44`: la forma che vuole `rgb(var(--x) / <alpha-value>)`. */
export function canali(hex: string): string {
  return rgb(hex).join(' ');
}

/** `peso` di `a` e il resto di `b`, nello spazio sRGB. */
export function mescola(a: string, b: string, peso: number): string {
  const [x, y] = [rgb(a), rgb(b)];
  return `#${x.map((v, i) => Math.round(v * peso + y[i] * (1 - peso)).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

function tonoCentrale(rampa: Rampa): string {
  return rampa['500'] ?? rampa['600'] ?? Object.values(rampa)[Math.floor(Object.values(rampa).length / 2)];
}

// ── I valori di notte ────────────────────────────────────────────────────────

/** Il tono di notte di uno sfondo, o `null` se resta uguale al giorno (fondo pieno). */
export function fondoDiNotte(famiglia: string, tono: string, rampa: Rampa): string | null {
  if (NEUTRI.has(famiglia)) return NEUTRI_FONDO[famiglia]?.[tono] ?? null;
  if (!TONI_CHIARI_COLORE.includes(tono)) return null;
  return mescola(tonoCentrale(rampa), PAGINA_NOTTE, VELATURA_FONDO[tono]);
}

/** Il tono di notte di un testo, bordo o icona. Il bianco resta bianco (è il testo sui pulsanti pieni). */
export function tintaDiNotte(famiglia: string, tono: string, rampa: Rampa): string {
  if (NEUTRI.has(famiglia)) return NEUTRI_TINTA[famiglia]?.[tono] ?? rampa[tono];
  if (VELATURA_TINTA[tono] != null) return mescola(tonoCentrale(rampa), SCHEDA_NOTTE, VELATURA_TINTA[tono]);
  const preso = TINTA_CAPOVOLTA[tono];
  return (preso && rampa[preso]) || rampa[tono];
}

/** Lo sfondo di questo tono resta pieno anche di notte? Allora l'elemento che lo porta è un'isola. */
export function eFondoPieno(famiglia: string, tono: string): boolean {
  if (famiglia === 'white' || famiglia === 'cream' || famiglia === 'surface') return false;
  if (famiglia === 'ink') return !TONI_CHIARI_INK.includes(tono);
  return !TONI_CHIARI_COLORE.includes(tono);
}

// ── Tailwind ────────────────────────────────────────────────────────────────

const nomeVar = (insieme: 'fondo' | 'tinta', famiglia: string, tono: string) =>
  tono === 'DEFAULT' ? `--${insieme}-${famiglia}` : `--${insieme}-${famiglia}-${tono}`;

function rampeConVariabili(tav: Tavolozza, insieme: 'fondo' | 'tinta'): Record<string, Record<string, string>> {
  return Object.fromEntries(
    Object.entries(tav).map(([famiglia, rampa]) => [
      famiglia,
      Object.fromEntries(Object.keys(rampa).map((tono) => [tono, `rgb(var(${nomeVar(insieme, famiglia, tono)}) / <alpha-value>)`])),
    ]),
  );
}

/**
 * Le classi si nominano come attributi (`[class~="bg-white"]`), mai come `.bg-white`.
 * Collaudo del 29/11: Tailwind indicizza ogni classe che compare nei selettori di un plugin e, per ogni
 * variante usata nel sito (`hover:bg-white`, `disabled:bg-ink-100`, `group-hover:…`), ricopiava l'intero
 * blocco delle isole. 93 copie: il CSS di tutti, anche di giorno, da 230 KB a 1,3 MB, e di notte una pagina
 * si disegnava 11-15 volte più lentamente. Un selettore d'attributo Tailwind non lo riconosce come classe.
 */
const comeAttributo = (classe: string) => `[class~="${classe}"]`;
// Esclude il contenitore stesso e quello che ha dentro: l'anteprima del sito porta insieme `tema-sempre-chiaro` e `bg-white`.
const escludiSempreChiaro = `:not(.${CLASSE_SEMPRE_CHIARO}, .${CLASSE_SEMPRE_CHIARO} *)`;

/**
 * Tutto quello che serve a Tailwind: i colori come variabili e il foglio delle variabili.
 * `tavolozza` sono le rampe del marchio (quelle di tailwind.config.ts), `prestiti` le famiglie di serie
 * di Tailwind che il sito usa davvero (rose, amber, red…).
 */
export function costruisciTemaNotturno(tavolozza: Tavolozza, prestiti: Tavolozza) {
  const tutte: Tavolozza = { ...prestiti, ...tavolozza };
  const fondi: Tavolozza = { ...tutte, white: { DEFAULT: '#FFFFFF' } };

  // Il giorno: gli esadecimali di sempre, in canali.
  const giorno: Record<string, string> = {};
  for (const [famiglia, rampa] of Object.entries(fondi)) {
    for (const [tono, hex] of Object.entries(rampa)) giorno[nomeVar('fondo', famiglia, tono)] = canali(hex);
  }
  for (const [famiglia, rampa] of Object.entries(tutte)) {
    for (const [tono, hex] of Object.entries(rampa)) giorno[nomeVar('tinta', famiglia, tono)] = canali(hex);
  }

  // La notte: solo le variabili che cambiano. Nel blocco «isola» le stesse chiavi tornano al giorno.
  const notte: Record<string, string> = {};
  for (const [famiglia, rampa] of Object.entries(fondi)) {
    for (const tono of Object.keys(rampa)) {
      const hex = fondoDiNotte(famiglia, tono, rampa);
      if (hex) notte[nomeVar('fondo', famiglia, tono)] = canali(hex);
    }
  }
  for (const [famiglia, rampa] of Object.entries(tutte)) {
    for (const tono of Object.keys(rampa)) notte[nomeVar('tinta', famiglia, tono)] = canali(tintaDiNotte(famiglia, tono, rampa));
  }
  const ritornoAlGiorno = Object.fromEntries(Object.keys(notte).map((k) => [k, giorno[k]]));

  // Le classi che fanno da isola (fondo pieno) e quelle che, dentro un'isola, tornano alla notte.
  const isole: string[] = ['bg-black'];
  const chiari: string[] = ['bg-white'];
  for (const [famiglia, rampa] of Object.entries(tutte)) {
    for (const tono of Object.keys(rampa)) {
      if (eFondoPieno(famiglia, tono)) {
        isole.push(`bg-${famiglia}-${tono}`);
        // Le sfumature piene (il riquadro terracotta che va al vino) sono isole come i fondi pieni.
        if (Number(tono) >= 500) isole.push(`from-${famiglia}-${tono}`);
      } else {
        chiari.push(`bg-${famiglia}-${tono}`);
      }
    }
  }

  return {
    colori: rampeConVariabili(tutte, 'tinta'),
    fondi: rampeConVariabili(fondi, 'fondo'),
    giorno,
    notte,
    ritornoAlGiorno,
    isole,
    chiari,
  };
}

/** I nomi che il foglio di stile (app/globals.css) e alcuni componenti leggono a mano: seguono la notte. */
function aliasSemantici(): Record<string, string> {
  const f = (fam: string, tono: string) => `rgb(var(--fondo-${fam}-${tono}))`;
  const t = (fam: string, tono: string) => `rgb(var(--tinta-${fam}-${tono}))`;
  const alias: Record<string, string> = {
    '--surface-page': f('cream', '100'),
    '--surface-muted': f('cream', '100'),
    '--surface': f('surface', '0'),
    '--surface-elevated': f('surface', '0'),
    '--text-primary': t('ink', '800'),
    '--text-heading': t('ink', '900'),
    '--text-secondary': t('ink', '500'),
    '--text-disabled': t('ink', '300'),
    '--border': t('cream', '300'),
    '--border-strong': t('cream', '500'),
    '--border-neutral': t('surface', '200'),
    '--border-control': t('ink', '400'),
    '--focus-ring': `0 0 0 2px ${f('surface', '0')}, 0 0 0 4px var(--primary-400)`,
  };
  for (const tono of ['50', '100', '200', '300', '400', '500']) alias[`--cream-${tono}`] = f('cream', tono);
  for (const tono of ['0', '50', '100', '200', '300']) alias[`--surface-${tono}`] = f('surface', tono);
  for (const tono of ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900']) alias[`--ink-${tono}`] = t('ink', tono);
  return alias;
}

/** I bollini di stato degli ordini (lib/order-status.ts): di notte testo più chiaro su un fondo velato. */
const STATI_DI_NOTTE: Record<string, [string, string]> = {
  new: ['#FCD34D', '#B45309'],
  accepted: ['#93C5FD', '#1D4ED8'],
  ready: ['#C4B5FD', '#6D28D9'],
  assigned: ['#A5B4FC', '#4338CA'],
  pickedup: ['#67E8F9', '#0E7490'],
  delivery: ['#D8B4FE', '#7E22CE'],
  delivered: ['#6EE7B7', '#047857'],
  canceled: ['#FDA4AF', '#BE123C'],
};

/** Il foglio di stile della notte, nella forma che vuole `addBase` di Tailwind. */
export function foglioDellaNotte(tema: ReturnType<typeof costruisciTemaNotturno>) {
  const html = `html[${ATTRIBUTO_TEMA}='${TEMA_SCURO}']`;
  const alias = aliasSemantici();
  const statiNotte: Record<string, string> = {};
  for (const [nome, [testo, giorno]] of Object.entries(STATI_DI_NOTTE)) {
    statiNotte[`--status-${nome}`] = testo;
    statiNotte[`--status-${nome}-bg`] = mescola(giorno, PAGINA_NOTTE, 0.22);
  }
  const notte = { ...tema.notte, ...alias, ...statiNotte };
  const giorno = { ...tema.ritornoAlGiorno, ...alias };

  const isole = `:is(${tema.isole.map(comeAttributo).join(', ')})`;
  const chiari = `:is(${tema.chiari.map(comeAttributo).join(', ')})`;
  const sempreChiaro = `.${CLASSE_SEMPRE_CHIARO}`;

  return {
    ':root': tema.giorno,
    '@media screen': {
      // La notte: su <html>, e di nuovo su ogni fondo chiaro, così torna anche dentro un'isola (il menu
      // bianco che si apre sopra la barra scura). Senza condizione sull'antenato: fuori dalle isole un fondo
      // chiaro ridice i valori che già eredita, e il browser non deve risalire l'albero per ogni scheda.
      // Il sito di un cliente mostrato dentro MyCity no.
      [`${html}, ${html} ${chiari}${escludiSempreChiaro}`]: { ...notte, colorScheme: 'dark' },
      // Le isole (fondi pieni che restano uguali) e il sito di un cliente: dentro tornano i colori del giorno.
      [`${html} ${isole}, ${html} ${sempreChiaro}`]: giorno,
      [`${html} ${sempreChiaro}`]: { colorScheme: 'light' },
      // Il testo senza classe di colore, dentro il sito di un cliente, eredita il colore della pagina: di notte
      // sarebbe chiaro su bianco (ricollaudo del 29/11). `:where` lo tiene a peso zero: una classe vince sempre.
      [`:where(${html} ${sempreChiaro})`]: { color: 'rgb(var(--tinta-ink-800))' },
      // I collegamenti senza colore proprio e la selezione del testo. app/globals.css dice `a { color:
      // var(--primary-700) }` e `::selection {…}` DOPO questo foglio e con lo stesso peso: un `:where(html…) a`
      // perdeva (collaudo del 29/11: i link del piè di pagina restavano a 2,22:1). `body a` pesa un tag in più,
      // e una classe di colore (`text-…`, `hover:text-…`) vince sempre.
      [`:where(${html}) body a`]: { color: '#EE9F86' },
      [`:where(${html}) body a:hover`]: { color: '#F5C5B6' },
      // Dentro un'isola e nel sito di un cliente il link torna quello del giorno (peso uguale, viene dopo).
      [`:where(${html}) body :where(${isole}, ${sempreChiaro}) a`]: { color: '#A03B25' },
      [`:where(${html}) body :where(${isole}, ${sempreChiaro}) a:hover`]: { color: '#7F2F1F' },
      // …ma un fondo chiaro dentro un'isola è di nuovo notte, e il suo link torna chiaro (ricollaudo del 29/11).
      [`:where(${html}) body :where(${isole}) :where(${chiari})${escludiSempreChiaro} a`]: { color: '#EE9F86' },
      [`:where(${html}) body :where(${isole}) :where(${chiari})${escludiSempreChiaro} a:hover`]: { color: '#F5C5B6' },
      [`:where(${html}) body ::selection`]: { backgroundColor: '#7F2F1F', color: '#FFFFFF' },
    },
  };
}
