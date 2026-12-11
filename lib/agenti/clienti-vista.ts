import type { Cliente, Stato } from './clienti';

/**
 * Come si mostrano i clienti sulla mappa e nella lista (28/11/2026). Senza React, per provarlo da solo.
 * Il colore del puntino dice lo stato, nell'ordine in cui conta per chi guarda:
 *  1. dopo la visita: sì o iscritta (verde), no (rosso scuro), visitata (ambra);
 *  2. altrimenti la prenotazione: presa da me (terracotta), presa da un altro (grigio), libera (blu inchiostro chiaro).
 */

export type Colore = 'mycity' | 'si' | 'no' | 'visitata' | 'mia' | 'altro' | 'libera';

export function coloreDi(c: Pick<Cliente, 'stato' | 'presa'> & { suMyCity?: boolean }): Colore {
  if (c.suMyCity) return 'mycity';
  if (c.stato === 'si' || c.stato === 'iscritta') return 'si';
  if (c.stato === 'no') return 'no';
  if (c.stato === 'visitata') return 'visitata';
  if (c.presa === 'mia') return 'mia';
  if (c.presa === 'altro') return 'altro';
  return 'libera';
}

/** `spunta`: il segnaposto porta la spunta bianca, e la legenda la deve mostrare uguale. */
export const COLORI: Record<Colore, { tinta: string; parola: string; spunta?: true }> = {
  libera: { tinta: '#3B6EA8', parola: 'libera' },
  mia: { tinta: '#C0492C', parola: 'presa da me' },
  altro: { tinta: '#8A8580', parola: 'presa da un altro' },
  visitata: { tinta: '#E8A33D', parola: 'visitata' },
  si: { tinta: '#5A7C42', parola: 'sì / iscritta' },
  // 1/12/2026: lo stesso verde di «sì / iscritta», ma col segno di spunta nel segnaposto: è già dentro, non si visita.
  mycity: { tinta: '#5A7C42', parola: 'già su MyCity', spunta: true },
  no: { tinta: '#651C1A', parola: 'no' },
};

export type Ordine = 'priorita' | 'distanza' | 'vicino' | 'tipo' | 'stato' | 'mie';

export const ORDINI: { valore: Ordine; parola: string }[] = [
  { valore: 'priorita', parola: 'Priorità' },
  { valore: 'distanza', parola: 'Distanza da Pane Quotidiano' },
  { valore: 'vicino', parola: 'Vicino a me' },
  { valore: 'tipo', parola: 'Tipo' },
  { valore: 'stato', parola: 'Stato' },
  { valore: 'mie', parola: 'Le mie per prime' },
];

const PESO_STATO: Record<Colore, number> = { mia: 0, libera: 1, visitata: 2, si: 3, no: 4, altro: 5, mycity: 6 };
const perPriorita = (a: Cliente, b: Cliente) => Number(Boolean(a.suMyCity)) - Number(Boolean(b.suMyCity)) || (b.punteggio ?? -1) - (a.punteggio ?? -1) || (a.distanzaM ?? 1e9) - (b.distanzaM ?? 1e9) || a.nome.localeCompare(b.nome, 'it');

/** Metri fra due punti (formula dell'emisenoverso), come nel flusso 16. */
export function metriFra(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371000, rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

/** Ordina senza toccare l'elenco di partenza. A parità, sempre la priorità. */
export function ordina(clienti: Cliente[], ordine: Ordine, io?: { lat: number; lon: number } | null): Cliente[] {
  const l = [...clienti];
  const daMe = (c: Cliente) => (io && c.lat !== null && c.lon !== null ? metriFra(io, { lat: c.lat, lon: c.lon }) : 1e9);
  switch (ordine) {
    case 'distanza': return l.sort((a, b) => (a.distanzaM ?? 1e9) - (b.distanzaM ?? 1e9) || perPriorita(a, b));
    case 'vicino': return io ? l.sort((a, b) => daMe(a) - daMe(b) || perPriorita(a, b)) : l.sort(perPriorita);
    case 'tipo': return l.sort((a, b) => (a.tipo ?? '~').localeCompare(b.tipo ?? '~', 'it') || perPriorita(a, b));
    case 'stato': return l.sort((a, b) => PESO_STATO[coloreDi(a)] - PESO_STATO[coloreDi(b)] || perPriorita(a, b));
    case 'mie': return l.sort((a, b) => Number(b.presa === 'mia') - Number(a.presa === 'mia') || perPriorita(a, b));
    default: return l.sort(perPriorita);
  }
}

/**
 * Chi si vede: tutte quelle in fila; quelle uscite dalla fila (chiuse, ora su MyCity) solo se qualcuno ci ha già
 * lavorato (prese, visitate o proposte), così la storia non sparisce. Le «escluse» non si mostrano mai.
 */
export const daMostrare = (c: Cliente) => c.stato !== 'esclusa' && (c.inFila || c.presa !== 'libera' || c.stato !== 'da_visitare' || Boolean(c.settimana));

export const metri = (m: number | null) => (m === null ? '' : m < 1000 ? `${m} m` : `${(m / 1000).toLocaleString('it-IT', { maximumFractionDigits: 1 })} km`);

/** Il numero da toccare per chiamare: solo cifre e un «+» davanti. */
export function telDaChiamare(t: string | null): string | null {
  if (!t) return null;
  const pulito = t.replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '');
  return pulito.replace(/\D/g, '').length >= 6 ? pulito : null;
}

export const STATI_DOPO_LA_VISITA: Stato[] = ['visitata', 'si', 'no', 'iscritta'];

/**
 * 28/11/2026, 02:15 — Nicola: «nella mappa al posto dei puntini è possibile vedere l'icona della categoria di
 * attività». La categoria si legge dal `tipo` e dal `segmento` del flusso 16; quello che non si riconosce va su
 * «altri negozi», mai a vuoto. Lo stato resta il colore dello sfondo dell'icona.
 */
export type Categoria = 'panetteria' | 'macelleria' | 'frutta' | 'formaggi' | 'pasticceria' | 'regali' | 'persona' | 'ristoro' | 'artigiani' | 'altri';

export const CATEGORIE: Record<Categoria, string> = {
  panetteria: 'panetteria',
  macelleria: 'macelleria',
  frutta: 'frutta e verdura',
  formaggi: 'formaggi e gastronomia',
  pasticceria: 'pasticceria',
  regali: 'enoteca, fiori e regali',
  persona: 'cura della persona',
  ristoro: 'bar e ristoranti',
  artigiani: 'artigiani',
  altri: 'altri negozi',
};

const PER_TIPO: [RegExp, Categoria][] = [
  [/panetteria|panificio|forno|forneria/, 'panetteria'],
  [/macelleria|salumeria/, 'macelleria'],
  [/frutta|verdura|fattoria|biologico|naturali/, 'frutta'],
  [/formaggi|gastronomia|latteria|alimentari|pasta fresca|drogheria/, 'formaggi'],
  [/pasticceria|cioccolat|dolciumi/, 'pasticceria'],
  [/enoteca|fiorist|fioraio|regali|vivaio|libreria|giocattoli|cartoleria|gioielleria|profumeria|caff[eè] in grani|^t[eè]$|bevande|alcolici|arte|antiquariato/, 'regali'],
  [/parrucchier|barbiere|estetic|ottica|cosmetic|erboristeria|farmacia|tatuaggi/, 'persona'],
  [/ristorante|^bar$|caffetteria|pub|gelateria|pizzeria|trattoria|asporto/, 'ristoro'],
  [/^artigian/, 'artigiani'],
];
const PER_SEGMENTO: Record<string, Categoria> = {
  regali: 'regali', 'cura della persona': 'persona', 'bar e ristoranti': 'ristoro', artigiani: 'artigiani', fresco: 'formaggi',
};

export function categoriaDi(c: Pick<Cliente, 'tipo' | 'segmento'>): Categoria {
  const tipo = (c.tipo ?? '').trim().toLowerCase();
  for (const [re, cat] of PER_TIPO) if (tipo && re.test(tipo)) return cat;
  return PER_SEGMENTO[(c.segmento ?? '').trim().toLowerCase()] ?? 'altri';
}

/**
 * I conti in cima alla pagina (1/12/2026). I negozi già su MyCity non sono «da visitare»: non entrano nelle libere.
 */
export function conti(visibili: Cliente[]) {
  return {
    mie: visibili.filter((c) => c.presa === 'mia').length,
    libere: visibili.filter((c) => !c.suMyCity && c.presa === 'libera' && c.stato === 'da_visitare').length,
    suMyCity: visibili.filter((c) => c.suMyCity).length,
  };
}

/**
 * «FORSE È GIÀ SU MYCITY» — 1/12/2026, rifatta il 3/12 (terzo giro). Il caso vero: «Torrefazione Pelizzeni» è ancora libera
 * nella fila di n8n, a 8 m da Pane Quotidiano, e su MyCity c'è «Pelizzeni Andrea» senza posizione. Regola prudente, solo un
 * avviso (la voce non si nasconde e non si accorpa niente).
 *  · CONTA PRIMA IL NOME. Due attività sono forse la stessa solo se i nomi hanno in comune una parola che dice CHI è: almeno
 *    6 lettere, e non un mestiere, un luogo, un nome di persona, una via o una parola di richiamo («antica», «sapori»).
 *    La vicinanza da sola non basta più: col secondo collaudo, a 40 m e coi nomi diversi, l'avviso usciva per tutti i vicini
 *    del centro, e la Torrefazione Pelizzeni veniva avvisata come «Pane Quotidiano».
 *  · DUE NOMI UGUALI bastano sempre (collaudo del 3/12): «Bar Roma», «Da Gino», «Caffè Duomo» sono fatti di parole corte o
 *    comuni, e senza questa regola non davano più l'avviso nemmeno a 2 m. Uguali vuol dire uguali senza maiuscole, accenti,
 *    apostrofi e punteggiatura («L'Angolo del Pane» e «L’Angolo del Pane»).
 *  · Fra più negozi col nome giusto vince il nome uguale, poi quello con più parole in comune, poi il più vicino.
 *  · Stesso nome ma oltre 1,5 km, con la posizione di tutti e due: è un altro posto, nessun avviso.
 */
export const DISTANZA_MASSIMA_OMONIMO_M = 1500;
const GENERICHE = new Set([
  // mestieri e negozi
  'pasticceria', 'macelleria', 'ristorante', 'torrefazione', 'alimentari', 'gastronomia', 'panetteria', 'panificio', 'caffetteria',
  'salumeria', 'gelateria', 'pizzeria', 'trattoria', 'osteria', 'rosticceria', 'tabaccheria', 'ferramenta', 'drogheria', 'ortofrutta',
  'frutteria', 'latteria', 'formaggi', 'enoteca', 'fioraio', 'fiorista', 'parrucchiere', 'parrucchieri', 'parrucchiera', 'barbiere',
  'estetica', 'estetista', 'farmacia', 'libreria', 'cartoleria', 'gioielleria', 'profumeria', 'erboristeria', 'abbigliamento',
  'calzature', 'ristoro', 'paninoteca', 'pescheria', 'bottega', 'negozio', 'laboratorio', 'artigiano', 'artigianale', 'casalinghi',
  'giocattoli', 'lavanderia', 'lavasecco', 'ottica', 'vivaio', 'cucina', 'birreria', 'pasticcerie', 'gommista', 'officina',
  'carrozzeria', 'elettricista', 'idraulico', 'merceria', 'tappezzeria', 'arredamenti', 'arredamento', 'immobiliare', 'agenzia',
  'assicurazioni', 'edicola', 'dentistico', 'dentista', 'medico', 'veterinario', 'palestra', 'supermercato', 'minimarket',
  'emporio', 'spaccio', 'mercato', 'boutique', 'bistrot', 'cremeria', 'gelati', 'salumi', 'liquori', 'viaggi', 'studio', 'atelier',
  // luoghi e vie
  'piacenza', 'piacentina', 'piacentino', 'piacentini', 'centro', 'storico', 'stazione', 'piazza', 'piazzale', 'stradone', 'strada',
  'cittadella', 'farnese', 'garibaldi', 'cavour', 'mazzini', 'gramsci', 'matteotti', 'vittorio', 'emanuele', 'roma', 'italia',
  'europa', 'trento', 'trieste', 'venezia', 'milano', 'genova', 'emilia', 'borgo', 'castello', 'duomo', 'portici',
  // parole di richiamo
  'mycity', 'tradizione', 'italiana', 'italiano', 'antica', 'antico', 'angolo', 'sapori', 'sapore', 'delizie', 'delizia', 'fratelli',
  'famiglia', 'giardino', 'cantina', 'market', 'express', 'piccolo', 'piccola', 'grande', 'nuovo', 'nuova', 'vecchio', 'vecchia',
  'store', 'service', 'servizi', 'center', 'gourmet', 'prodotti', 'tipici', 'tipico', 'specialita', 'biologico', 'naturale', 'natura',
  'golosita', 'qualita', 'corner', 'emozioni', 'bonta', 'dolcezze', 'mondo', 'gusto', 'gusti', 'casa',
  // dal collaudo del 3/12: altri mestieri, cucine e luoghi che davano avvisi falsi («Tabacchi Rossi» ~ «Bar Tabacchi Verdi»)
  'tabacchi', 'sartoria', 'sarto', 'napoletana', 'napoletano', 'estetico', 'estetica', 'antonino', 'cavalli', 'cinese', 'cinesi',
  'barber', 'barbershop', 'locanda', 'fornaio', 'fornai', 'friggitoria', 'kebab', 'sushi', 'giapponese', 'indiano', 'indiana',
  'pizzeria', 'piadineria', 'creperia', 'yogurteria', 'cioccolateria', 'focacceria', 'vineria', 'spaghetteria', 'hamburgeria',
  'lounge', 'family', 'beauty', 'nails', 'wellness', 'fitness', 'consulenze', 'onoranze', 'funebri', 'autoscuola', 'scuola',
  'sant', 'santa', 'santo', 'savino', 'giuliana', 'raimondo', 'eufemia', 'francesco', 'agostino', 'sisto', 'cortemaggiore',
  'pontenure', 'podenzano', 'rivergaro', 'castelsangiovanni', 'fiorenzuola', 'bobbio', 'gossolengo', 'rottofreno', 'caorso',
  // i cognomi più comuni a Piacenza e in Italia: da soli non dicono quale negozio sia
  'ferrari', 'bianchi', 'romano', 'colombo', 'marino', 'giordano', 'mancini', 'lombardi', 'barbieri', 'fontana', 'santoro',
  'mariani', 'rinaldi', 'caruso', 'ferrara', 'martini', 'gentile', 'martinelli', 'vitale', 'coppola', 'bertuzzi', 'bersani',
  'molinari', 'ferrero', 'cattaneo', 'guerra', 'grassi', 'pellegrini', 'carbone', 'russo', 'esposito', 'ricci', 'marchi',
  // nomi di persona
  'giovanni', 'giuseppe', 'antonio', 'francesco', 'andrea', 'stefano', 'roberto', 'alessandro', 'massimo', 'claudio', 'franco',
  'angelo', 'davide', 'simone', 'matteo', 'lorenzo', 'michele', 'daniele', 'gianni', 'sergio', 'enrico', 'giorgio', 'alberto',
  'maurizio', 'luciano', 'giulia', 'francesca', 'chiara', 'silvia', 'barbara', 'patrizia', 'cristina', 'monica', 'sabrina',
  'federica', 'valentina', 'alessandra', 'roberta', 'daniela', 'giovanna', 'elisabetta', 'raffaella', 'rosanna',
]);
const semplice = (nome: string) => nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const parole = (nome: string) => new Set(semplice(nome).split(' ').filter((w) => w.length >= 6 && !GENERICHE.has(w)));

/** Per ogni voce della fila ancora da visitare: il nome del negozio su MyCity che forse è lo stesso. */
export function forseGiaSuMyCity(clienti: Cliente[]): Map<string, string> {
  const dentro = clienti.filter((c) => c.suMyCity);
  const trovati = new Map<string, string>();
  if (!dentro.length) return trovati;
  const paroleDentro = dentro.map((d) => parole(d.nome));
  const nomiDentro = dentro.map((d) => semplice(d.nome));
  for (const c of clienti) {
    if (c.suMyCity || c.stato === 'esclusa') continue;
    const mie = parole(c.nome);
    const mioNome = semplice(c.nome);
    if (!mie.size && !mioNome) continue;
    let migliore: { nome: string; comuni: number; m: number } | null = null;
    dentro.forEach((d, i) => {
      // Il nome uguale vale più di qualunque numero di parole in comune.
      const comuni = mioNome && mioNome === nomiDentro[i] ? Number.MAX_SAFE_INTEGER : [...mie].filter((w) => paroleDentro[i].has(w)).length;
      if (!comuni) return; // il nome conta per primo: senza un nome uguale o una parola in comune, la vicinanza non basta
      const m = c.lat !== null && c.lon !== null && d.lat !== null && d.lon !== null
        ? metriFra({ lat: c.lat, lon: c.lon }, { lat: d.lat, lon: d.lon }) : null;
      if (m !== null && m > DISTANZA_MASSIMA_OMONIMO_M) return;
      const dist = m ?? 1e9;
      if (!migliore || comuni > migliore.comuni || (comuni === migliore.comuni && dist < migliore.m)) migliore = { nome: d.nome, comuni, m: dist };
    });
    if (migliore) trovati.set(c.osm, (migliore as { nome: string }).nome);
  }
  return trovati;
}
