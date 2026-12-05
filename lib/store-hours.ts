import {
  ETICHETTA_ADESSO,
  MINUTI_PER_IL_RITIRO,
  MINUTI_PRIMA_DELLA_FINE,
  fasciaAmmessa,
  finestraDellaFascia,
} from './fasce-orarie';
import { RITIRO_IN_NEGOZIO_ATTIVO } from './ritiro-in-negozio';

export type HoursInterval = [string, string];
export type StoreHours = Partial<
  Record<'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun', HoursInterval[]>
>;

export const DAY_KEYS: (keyof StoreHours)[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export function streetFromAddress(address?: string | null): string | null {
  if (!address) return null;
  const street = address.split(',')[0]?.trim();
  return street && street.length > 0 ? street : null;
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/**
 * 5/11/2026 — Un intervallo in minuti, con la chiusura «a mezzanotte» letta bene.
 *
 * Per dire «aperto fino a mezzanotte» il negoziante scrive 18:00–00:00, e 00:00 è il primo minuto
 * della giornata: l'intervallo andava da 1080 a 0 minuti e non conteneva niente, così la pizzeria
 * serale risultava chiusa tutta la sera. La chiusura «00:00» (o «24:00», che vale 1440 già da sé)
 * vale «fino a mezzanotte» di quel giorno.
 */
function intervalloInMinuti([open, close]: HoursInterval): [number, number] {
  const o = toMinutes(open);
  const c = toMinutes(close);
  // Solo «00:00» (o «24:00») vuol dire mezzanotte: un orario invertito per errore (13:00–09:00) o
  // «00:00–00:00» restano vuoti, come prima, e non diventano un negozio aperto la notte.
  // Gemella in SQL: migrations/231 (negozi_aperti_adesso).
  return [o, c === 0 && o > 0 ? 24 * 60 : c];
}

/**
 * APERTO ADESSO? — l'orologio è quello italiano, non quello di chi esegue.
 *
 * Gli orari del negozio sono scritti in ora locale italiana. Chi chiama questa
 * funzione senza passare un istante (i filtri «aperti ora» e le etichette della
 * vetrina) prima leggeva l'orologio della macchina: nel browser di Piacenza
 * andava bene, ma la prima resa la fa il server, che gira in UTC. Alle 13:30
 * italiane il server leggeva 11:30 e diceva «aperto» su un negozio che chiude
 * alle 13:00 — e la cassa, che usa già romeNow, rifiutava l'ordine. Un valore
 * di partenza solo, per tutte e due le domande.
 */
export function isOpenNow(intervals?: HoursInterval[], now: Date = romeNow()): boolean {
  if (!intervals || intervals.length === 0) return false;
  const minutes = now.getHours() * 60 + now.getMinutes();
  return intervals.some((intervallo) => {
    const [o, c] = intervalloInMinuti(intervallo);
    return minutes >= o && minutes < c;
  });
}

/**
 * "Adesso" in ora locale italiana (Europe/Rome). Gli orari negozio sono in ora
 * locale IT; il server gira in UTC, quindi per i confronti server-side dobbiamo
 * riportare l'istante all'orologio da parete italiano (così l'enforcement al
 * checkout coincide con ciò che l'utente vede nel filtro "aperti ora").
 */
// 5/11/2026 — Il formattatore si costruisce una volta sola. Prima ogni chiamata rifaceva
// `toLocaleString` col fuso (un formattatore nuovo più un'analisi di testo): circa 77 volte il
// costo di `new Date()`, pagato una volta per prodotto nei filtri «aperti ora».
const FORMATO_ROMA = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Rome',
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

export function romeNow(base: Date = new Date()): Date {
  const p: Record<string, number> = {};
  for (const parte of FORMATO_ROMA.formatToParts(base)) {
    if (parte.type !== 'literal') p[parte.type] = Number(parte.value);
  }
  return new Date(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second, base.getMilliseconds());
}

/**
 * 5/11/2026 — La casella del giorno di oggi, letta con lo stesso orologio dell'ora.
 *
 * I chiamanti sceglievano il giorno con `DAY_KEYS[new Date().getDay()]` (l'orologio della
 * macchina) e poi chiedevano l'ora a `isOpenNow` (l'orologio italiano): due orologi nella stessa
 * decisione. Sul server in UTC, fra mezzanotte e le due italiane, il giorno era ancora ieri.
 */
export function chiaveDiOggi(now: Date = romeNow()): keyof StoreHours {
  return DAY_KEYS[now.getDay()];
}

/**
 * True se il negozio ha orari CONFIGURATI ed è chiuso in questo momento.
 *
 * NULL-safe per non penalizzare i venditori: se `store_hours` è assente, non un
 * oggetto, o non ha alcun giorno con intervalli (orari mai impostati davvero),
 * ritorna false → nessun blocco. Blocca solo quando il venditore ha impostato
 * orari reali ed è chiuso adesso.
 */
export function isStoreClosedForOrder(storeHours: unknown, now: Date = romeNow()): boolean {
  if (!storeHours || typeof storeHours !== 'object') return false;
  const hours = orariImpostati(storeHours);
  if (!hours) return false;
  const todayKey = DAY_KEYS[now.getDay()];
  return !isOpenNow(hours[todayKey], now);
}

/**
 * LA FASCIA SCELTA IN CASSA, LETTA COME GIORNO + FINESTRA.
 *
 * Le etichette le scrive `lib/quando-arriva.ts` e arrivano fin qui come stringa
 * («Domani · 9:00–12:00», «Stasera · 18:00–20:00», «Adesso · arrivo in …»).
 * Servono due risposte: di che giorno parla, e fra che ora e che ora.
 *
 * ── 8/9/2026 — PERCHÉ IL GIORNO NON SI LEGGE PIÙ DENTRO L'ETICHETTA ─────────
 * Prima il giorno lo decideva `/domani/i.test(etichetta)`: senza quella parola
 * la fascia non veniva letta e si ricadeva sull'orologio. Ma le fasce di oggi
 * («In giornata · 15:00–18:00», «Stasera · 18:00–20:00») non contengono nessuna
 * parola che quella prova sappia riconoscere: cadevano tutte nel ripiego. Alle
 * 14:00, col fornaio in pausa fino alle 16, l'ordine per le 18 veniva rifiutato
 * con «è chiuso in questo momento» — mentre lo stesso negozio, alla stessa ora,
 * accettava l'ordine per domani mattina. Due risposte opposte alla stessa
 * domanda, sullo stesso negozio chiuso.
 *
 * Un'etichetta è un testo per gli occhi, non un dato. Il giorno adesso si
 * ricava dall'ELENCO che quelle etichette le genera: se la stringa è una delle
 * fasce di oggi è oggi, se è una di quelle di domani è domani, se è l'express è
 * adesso. Chi aggiunge una fascia in `lib/quando-arriva.ts` la trova
 * classificata da sola; chi ne aggiunge una di un TERZO tipo trova un rosso in
 * `tests/unit/il-negozio-che-riapre-alle-16-accetta-l-ordine-per-stasera.test.ts`
 * invece di un ripiego silenzioso.
 */
export type FinestraConsegna =
  | { giorno: 'adesso' }
  | { giorno: 'oggi' | 'domani'; daMinuti: number; aMinuti: number };

export function leggiFinestraConsegna(etichetta?: string | null): FinestraConsegna | null {
  const testo = String(etichetta ?? '').trim();
  if (!testo) return null;
  /**
   * 3/9/2026 — SI LEGGONO SOLO LE FASCE CHE LA CASSA PUÒ DAVVERO PROPORRE.
   *
   * Questa stringa arriva dal browser, e chi manda la richiesta a mano ci
   * scrive quello che vuole: con la sola parola «domani», senza orario, qui
   * sotto si apriva una finestra da mezzanotte a mezzanotte e il negozio chiuso
   * risultava servibile. Un permesso non lo può allargare un dato che manda la
   * controparte: l'elenco delle fasce lecite sta in `lib/quando-arriva.ts` e il
   * confronto è esatto.
   */
  if (!fasciaAmmessa(testo)) return null;
  if (testo === ETICHETTA_ADESSO) return { giorno: 'adesso' };

  // 30/10/2026 (ondata 22) — Giorno e minuti si leggono dalla stessa tabella che scrive le
  // etichette (`finestraDellaFascia`), fasce di prima comprese: niente più orari pescati dal testo.
  // Ammessa, ma di un tipo che qui non si sa collocare: non si indovina niente, e chi chiama
  // ricade sulla regola dell'orologio.
  const finestra = finestraDellaFascia(testo);
  if (!finestra) return null;
  return { giorno: finestra.giorno, daMinuti: finestra.daMinuti, aMinuti: Math.max(finestra.daMinuti, finestra.aMinuti) };
}

/**
 * La stessa lettura, ridotta alla domanda di prima: «è per domani?».
 *
 * @deprecated Chi decide usi `leggiFinestraConsegna`, che risponde anche sulle
 * fasce di oggi. Questa resta perché il contratto vecchio — `null` su tutto ciò
 * che non è domani — è quello su cui contano le prove del 3/9; ma il giorno non
 * lo decide più una parola dentro il testo.
 */
export type FasciaConsegna = { domani: boolean; daMinuti: number; aMinuti: number } | null;

export function leggiFasciaConsegna(etichetta?: string | null): FasciaConsegna {
  const finestra = leggiFinestraConsegna(etichetta);
  if (!finestra || finestra.giorno !== 'domani') return null;
  return { domani: true, daMinuti: finestra.daMinuti, aMinuti: finestra.aMinuti };
}

/** I minuti passati dalla mezzanotte, sull'orologio da parete. */
function minutiDelGiorno(now: Date): number {
  return now.getHours() * 60 + now.getMinutes();
}

/**
 * Il ritiro si può cominciare in un momento fra `da` e `a` (estremi compresi, in minuti dalla
 * mezzanotte)? Cioè: il negozio è aperto in quel momento e resta aperto almeno
 * `MINUTI_PER_IL_RITIRO` minuti. Gli intervalli sono [apre, chiude): alle 19:30 un forno che
 * chiude alle 19:30 è già chiuso.
 *
 * 30/10/2026 (collaudo dell'ondata 22) — prima bastava un momento solo: lunedì alle 12:50 la
 * 13:00–16:30 passava perché il forno era aperto ancora 10 minuti, e alle 12:55 il freno della
 * veloce ci spostava la spesa. Il forno chiude alle 13 e riapre alle 16:30, quando la fascia è
 * finita: nessuno accetta, prepara e consegna la busta in 5 minuti.
 */
function ritiroPossibileFra(intervals: HoursInterval[] | undefined, da: number, a: number): boolean {
  return ultimoInizioDelRitiro(intervals, da, a) !== null;
}

/**
 * L'ULTIMO minuto fra `da` e `a` in cui il ritiro si può ancora cominciare, con lo stesso quarto
 * d'ora di negozio aperto di `ritiroPossibileFra` (che è questa domanda ridotta a sì/no); `null`
 * se non ce n'è nessuno. Una regola sola per due domande: «si può servire?» (la cassa, le rotte,
 * il freno) e «entro quando il negozio deve accettare?» (lib/ordini/scadenza-accettazione.ts).
 */
function ultimoInizioDelRitiro(intervals: HoursInterval[] | undefined, da: number, a: number): number | null {
  if (!intervals || intervals.length === 0 || a < da) return null;
  let ultimo: number | null = null;
  for (const intervallo of intervals) {
    const [apre, chiude] = intervalloInMinuti(intervallo);
    const inizio = Math.max(da, apre);
    const fine = Math.min(a, chiude - MINUTI_PER_IL_RITIRO);
    if (inizio <= fine && (ultimo === null || fine > ultimo)) ultimo = fine;
  }
  return ultimo;
}

/** Il giorno e i minuti in cui il ritiro per questa fascia si può cominciare (la regola del ritiro). */
function finestraDelRitiro(
  hours: StoreHours,
  scelta: { giorno: 'oggi' | 'domani'; aMinuti: number },
  now: Date,
): { intervals: HoursInterval[] | undefined; da: number; a: number } {
  const limite = scelta.aMinuti - MINUTI_PRIMA_DELLA_FINE;
  // Per una fascia di domani il ritiro si fa domani, prima del limite. Scelta prudente (AD,
  // 30/10): la regola alla lettera ammetterebbe anche il ritiro di stasera con la merce tenuta
  // da parte una notte (sabato sera per la domenica chiusa); finché Nicola non decide la notte,
  // la cassa non la promette.
  // 28/11/2026 — «Domani» è il giorno dopo `now`, e basta. La fascia proposta alle 23:59 e arrivata
  // dopo mezzanotte non la sistema più un secondo orologio qui dentro (il vecchio `propostaIl`, che
  // nessuna rotta passava): chi la riceve la riporta prima al giorno della richiesta o dell'ordine
  // (`fasciaDelGiornoDellaRichiesta` e `fasciaAlGiornoDellOrdine`, lib/ordini/fascia-leggibile.ts),
  // e «Domani» di ieri arriva qui già come «Oggi».
  if (scelta.giorno === 'domani') return { intervals: hours[DAY_KEYS[(now.getDay() + 1) % 7]], da: 0, a: limite };
  // Paletti ① e ②: una fascia di oggi già finita, o a meno di un'ora dalla fine, non ha più un
  // momento per il ritiro (`limite < adesso` risponde no).
  return { intervals: hours[DAY_KEYS[now.getDay()]], da: minutiDelGiorno(now), a: limite };
}

/**
 * Gli orari scritti, se il negozio li ha impostati davvero; `null` = nessun blocco (NULL-safe).
 *
 * 31/10/2026 — «Impostati» vuol dire anche «tutti chiusi». Prima contava solo un giorno con delle
 * ore: il negoziante che per le ferie premeva «Chiudi» su ogni giorno tornava «orari mai
 * impostati», cioè aperto a qualunque ora, e gli ordini passavano. La settimana scritta per intero
 * (tutti e sette i giorni presenti, anche vuoti: lo fa l'editor degli orari) è una scelta, non un
 * dato che manca. Un giorno solo, vuoto, resta «non lo so», come prima.
 *
 * 31/10/2026 (ondata 3, secondo giro) — Non servono tutti e sette. L'editor di prima scriveva solo
 * il giorno toccato, e «Chiudi» compare solo sui giorni aperti: Pane Quotidiano (la domenica mai
 * scritta) in ferie restava con sei liste vuote e senza `sun`, e martedì 3/11 alle 10:00 l'ordine
 * per «Domani · 9:00–11:00» passava. L'editor mostra un giorno mai scritto come chiuso, quindi
 * basta la maggior parte della settimana scritta (`GIORNI_PER_UNA_SETTIMANA_SCRITTA`), tutta
 * chiusa. Uno o due giorni vuoti e basta restano «non lo so».
 */
const GIORNI_PER_UNA_SETTIMANA_SCRITTA = 4;

export function orariImpostati(storeHours: unknown): StoreHours | null {
  if (!storeHours || typeof storeHours !== 'object') return null;
  const hours = storeHours as StoreHours;
  const configured = DAY_KEYS.some(
    (k) => Array.isArray(hours[k]) && (hours[k] as HoursInterval[]).length > 0,
  );
  const giorniScritti = DAY_KEYS.filter((k) => Array.isArray(hours[k])).length;
  const settimanaScritta = giorniScritti >= GIORNI_PER_UNA_SETTIMANA_SCRITTA;
  return configured || settimanaScritta ? hours : null;
}

/**
 * R12-009 (onda 3) — I GIORNI CHIUSI PER DATA: NATALE, IL PATRONO, UN GIORNO DI FERIE.
 *
 * Gli orari sono solo settimanali: il 25/12 valeva come un venerdì qualunque, e giovedì 24 alle 20:00
 * la cassa vendeva «Domani · 9:00–11:00» al forno chiuso per Natale. Nessuno accettava, e l'ordine
 * si annullava da solo la mattina di Natale. L'unico rimedio era togliere le ore del venerdì e
 * ricordarsi di rimetterle.
 *
 * Adesso dentro `store_hours` può stare `chiusure`: un elenco di giorni «AAAA-MM-GG» (il giorno di
 * Piacenza) in cui il negozio non prende ordini nuovi. Lo legge `negozioPuoServire`, cioè la cassa,
 * le due rotte che creano l'ordine, il webhook della carta e il freno della veloce. Quali festivi
 * chiudono da soli (i nazionali? Sant'Antonino, il 4 luglio?) non lo decide questo file: qui c'è
 * solo «il negozio ha detto chiuso quel giorno».
 *
 * ⚠️ Solo per gli ordini NUOVI. `isStoreClosedForOrder` e `ultimoRitiroDellaFascia` non guardano le
 * chiusure: le usano anche le scadenze degli ordini già nati (lib/ordini/scadenza-accettazione.ts), e
 * una chiusura scritta dopo non deve annullare da sola un ordine che il negozio ha già in mano.
 *
 * Si legge solo un giorno vero del calendario: un testo scritto a mano («25/12», «sempre», una data
 * che non esiste) non chiude niente. Con un confronto fra stringhe qualunque, un testo così chiudeva
 * il negozio per sempre (la lezione di «chiuso fino al», poi tolto).
 */
const DATA_DEL_CALENDARIO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** «AAAA-MM-GG» se `valore` è un giorno vero del calendario, altrimenti `null`. */
function giornoVero(valore: unknown): string | null {
  if (typeof valore !== 'string') return null;
  const m = DATA_DEL_CALENDARIO.exec(valore.trim());
  if (!m) return null;
  const [anno, mese, giorno] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(anno, mese - 1, giorno));
  const esiste = d.getUTCFullYear() === anno && d.getUTCMonth() === mese - 1 && d.getUTCDate() === giorno;
  return esiste ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** I giorni chiusi per data (`store_hours.chiusure`), solo quelli leggibili, senza doppioni, in ordine. */
export function giorniDiChiusura(storeHours: unknown): string[] {
  if (!storeHours || typeof storeHours !== 'object' || Array.isArray(storeHours)) return [];
  const elenco = (storeHours as { chiusure?: unknown }).chiusure;
  if (!Array.isArray(elenco)) return [];
  return [...new Set(elenco.map(giornoVero).filter((g): g is string => g !== null))].sort();
}

/** Il giorno di calendario di `now` (orologio da parete di Roma, come `romeNow`) più `piu` giorni. */
function giornoDelCalendario(now: Date, piu: number): string {
  const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + piu));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/** Il negozio ha detto «chiuso» per il giorno di `now` (più `piu` giorni)? */
export function chiusoIlGiorno(storeHours: unknown, now: Date = romeNow(), piu = 0): boolean {
  const chiusi = giorniDiChiusura(storeHours);
  return chiusi.length > 0 && chiusi.includes(giornoDelCalendario(now, piu));
}

/**
 * R08-002 — APERTO ADESSO, CONTANDO ANCHE I GIORNI CHIUSI PER DATA.
 *
 * La pillola della copertina, le schede dei negozi e il filtro «Aperti ora» di /stores guardavano solo
 * le ore della settimana (`isOpenNow`): l'8/12, col forno che aveva scritto «chiuso l'8/12», dicevano
 * «Aperto ora» mentre la scheda Orari e la cassa lo davano chiuso. Una domanda sola per tutti: prima il
 * giorno chiuso (`chiusoIlGiorno`), poi le ore di oggi, con lo stesso orologio.
 */
export function apertoAdesso(storeHours: unknown, now: Date = romeNow()): boolean {
  if (!storeHours || typeof storeHours !== 'object' || chiusoIlGiorno(storeHours, now)) return false;
  const oggi = (storeHours as StoreHours)[chiaveDiOggi(now)];
  return Array.isArray(oggi) && isOpenNow(oggi, now);
}

/**
 * R12-009 — SI PUÒ PASSARE A RITIRARE?
 *
 * Il ritiro non ha una fascia: il cliente passa negli orari di apertura, e le rotte lo esentano dal
 * controllo della fascia. Ma un negozio con la settimana tutta chiusa (le ferie: «Chiudi» su ogni
 * giorno, vedi `orariImpostati`) non apre mai, e col ritiro acceso l'ordine passava lo stesso.
 * Orari mai impostati restano «nessun blocco», come per la consegna.
 */
export function ritiroPossibile(storeHours: unknown): boolean {
  const hours = orariImpostati(storeHours);
  if (!hours) return true;
  return DAY_KEYS.some((k) => (hours[k] ?? []).some((iv) => {
    const [o, c] = intervalloInMinuti(iv);
    return c > o;
  }));
}

/**
 * IL NEGOZIO PUÒ SERVIRE QUESTO ORDINE?
 *
 * ── Il difetto che ha prodotto questa funzione ──────────────────────────────
 * La cassa fa scegliere il giorno di consegna e dalle 20:00 parte da sola su
 * «Domani». Le due rotte che creano l'ordine, però, guardavano solo l'orologio
 * (`isStoreClosedForOrder`): martedì alle 21:15 l'ordine per «Domani · 9:00–12:00»
 * veniva rifiutato con «è chiuso in questo momento», dopo che la persona aveva
 * compilato tutto. La sera è l'ora in cui si compra per il giorno dopo.
 *
 * ── La regola ───────────────────────────────────────────────────────────────
 * Il controllo è nato per il caso «il fattorino andrebbe a vuoto». La domanda
 * giusta non è mai «è aperto adesso?», è «in quella finestra è aperto?»:
 *   · fascia di DOMANI  → guarda gli orari di domani in quella finestra;
 *   · fascia di OGGI    → guarda gli orari di oggi, ma solo nella parte di
 *                         finestra che deve ancora venire (era il difetto
 *                         dell'8/9: alle 14:00 la pausa pranzo rifiutava
 *                         l'ordine per le 18, quando il negozio riapre alle 16);
 *   · «adesso» / niente → resta l'orologio, come prima.
 *
 * ── I due paletti che tengono ───────────────────────────────────────────────
 * ① Una fascia di oggi GIÀ FINITA non è un permesso: alle 21:15 «Stasera ·
 *    18:00–20:00» è un appuntamento nel passato, e un bar aperto fino alle 23
 *    lo farebbe passare se si guardasse solo la sovrapposizione.
 * ② Della finestra di oggi conta solo il residuo: alle 17:50, su «In giornata ·
 *    15:00–18:00», un negozio che ha chiuso alle 17 non può servire nessuno.
 *
 * NULL-safe come prima: orari mai impostati ⇒ nessun blocco.
 */
export function negozioPuoServire(
  storeHours: unknown,
  fascia?: string | null,
  now: Date = romeNow(),
): boolean {
  const scelta = leggiFinestraConsegna(fascia);
  // R12-009 (onda 3) — Il giorno della consegna è uno di quelli che il negozio ha detto chiusi
  // (`giorniDiChiusura`): nessun ordine nuovo, con o senza orari settimanali. Per la veloce e per una
  // fascia che non si sa leggere il giorno è oggi.
  if (chiusoIlGiorno(storeHours, now, scelta?.giorno === 'domani' ? 1 : 0)) return false;

  const hours = orariImpostati(storeHours);
  if (!hours) return true;

  // Consegna immediata, o fascia che non si sa leggere: resta la regola di prima.
  if (!scelta || scelta.giorno === 'adesso') return !isStoreClosedForOrder(storeHours, now);

  // 30/10/2026 (ondata 22) — LA REGOLA DEL RITIRO (scelta di Nicola). La merce si ritira quando
  // il negozio è aperto e MyCity la tiene da parte fino alla fascia: conta che il ritiro si possa
  // cominciare fra adesso e 60 minuti prima della fine della fascia, con il negozio che resta aperto
  // almeno un quarto d'ora (`MINUTI_PER_IL_RITIRO`), anche se durante la fascia è chiuso. Lunedì alle 12:00 Pane Quotidiano (9-13, 16:30-19:30) serve la 13:00–16:30
  // (si ritira entro le 13); alle 14:00 no, riapre alle 16:30 e il ritiro andrebbe oltre le 15:30.
  const ritiro = finestraDelRitiro(hours, scelta, now);
  return ritiroPossibileFra(ritiro.intervals, ritiro.da, ritiro.a);
}

/**
 * 30/10/2026 (ondata 23) — ENTRO QUANDO SI PUÒ ANCORA RITIRARE PER QUESTA FASCIA.
 *
 * La stessa regola del ritiro di `negozioPuoServire`, detta come un'ora invece che come un sì/no.
 * Lunedì alle 12:00 Pane Quotidiano (9-13, 16:30-19:30) serve la «Oggi · 13:00–16:30» perché il
 * ritiro si comincia entro le 12:45 (il forno chiude alle 13 e riapre alle 16:30, a fascia finita):
 * `minuto` = 12:45. `apertoFinoAllaFine` = il negozio è aperto di fila da quel minuto fino alla fine
 * della fascia (la 9:00–11:00 col forno aperto fino alle 13): lì l'ora che conta resta la fine
 * della fascia, come prima.
 *
 * `null` quando la regola non ha niente da dire: orari mai impostati, la veloce, una fascia che
 * non si sa leggere, oppure nessun momento per il ritiro (un ordine che la cassa non avrebbe fatto).
 */
export type UltimoRitiro = { giorno: 'oggi' | 'domani'; minuto: number; apertoFinoAllaFine: boolean };

export function ultimoRitiroDellaFascia(
  storeHours: unknown,
  fascia?: string | null,
  now: Date = romeNow(),
): UltimoRitiro | null {
  const hours = orariImpostati(storeHours);
  if (!hours) return null;
  const scelta = leggiFinestraConsegna(fascia);
  if (!scelta || scelta.giorno === 'adesso') return null;
  const ritiro = finestraDelRitiro(hours, scelta, now);
  const ultimo = ultimoInizioDelRitiro(ritiro.intervals, ritiro.da, ritiro.a);
  if (ultimo === null) return null;
  const minuto: number = ultimo;
  const fineFascia = scelta.aMinuti;
  // 5/11/2026 — Due intervalli attaccati (9-13 e 13-19:30) sono un negozio aperto di fila: si
  // segue la catena degli intervalli che si toccano, non se ne cerca uno solo che copra tutto.
  const intervalli = (ritiro.intervals ?? []).map(intervalloInMinuti);
  let copertoFino = minuto;
  let avanza = true;
  while (avanza && copertoFino < fineFascia) {
    avanza = false;
    for (const [o, c] of intervalli) {
      if (o <= copertoFino && c > copertoFino) {
        copertoFino = c;
        avanza = true;
      }
    }
  }
  const apertoFinoAllaFine = intervalli.some(([o]) => o <= minuto) && copertoFino >= fineFascia;
  return { giorno: scelta.giorno, minuto, apertoFinoAllaFine };
}

/**
 * 31/10/2026 — Col ritiro in negozio spento (`RITIRO_IN_NEGOZIO_ATTIVO`) la cassa non lo offre, e il
 * no della rotta non può consigliarlo. R12-009 — Acceso dal lancio: si consiglia, ma non a chi ha il
 * negozio in ferie (settimana tutta chiusa, `ritiroPossibile`), dove passare non serve a niente.
 */
const oppureRitira = (orari?: unknown) =>
  RITIRO_IN_NEGOZIO_ATTIVO && (orari === undefined || ritiroPossibile(orari)) ? ', oppure ritira in negozio' : '';

/**
 * Perché l'ordine non parte, detto alla persona.
 *
 * Una casa sola per tutt'e due le rotte, e una frase per ciascuno dei tre no.
 * Quella per «adesso» resta parola per parola quella di prima. Le altre due
 * dicono il motivo vero: prima chi sceglieva «Stasera · 18:00–20:00» si sentiva
 * rispondere «è chiuso in questo momento», che era una risposta a una domanda
 * che non aveva fatto.
 */
export function motivoNegozioChiuso(
  nomeNegozio: string,
  fascia?: string | null,
  now: Date = romeNow(),
  /** Gli orari del negozio, se si conoscono: in ferie il ritiro non si consiglia. */
  orari?: unknown,
): string {
  const OPPURE_RITIRA = oppureRitira(orari);
  const scelta = leggiFinestraConsegna(fascia);
  // 5/11/2026 — «è chiuso in quella fascia» era falso per il negozio aperto nella fascia ma che
  // apre dopo il limite del ritiro (bar 10:30-19:00, «Domani · 9:00–11:00»): la frase ora dice
  // tutti e due i casi.
  if (scelta?.giorno === 'domani') {
    return `${nomeNegozio} domani non fa in tempo a preparare l'ordine per quella fascia: è chiuso, o apre troppo tardi. Scegli un altro orario${OPPURE_RITIRA}.`;
  }
  if (scelta?.giorno === 'oggi') {
    if (scelta.aMinuti <= minutiDelGiorno(now)) {
      return 'La fascia che hai scelto è già passata. Scegline una ancora disponibile, oppure ordina per domani.';
    }
    return `${nomeNegozio} oggi non fa in tempo a preparare l'ordine per quella fascia: è chiuso, o apre troppo tardi. Scegli un altro orario${OPPURE_RITIRA}.`;
  }
  return `${nomeNegozio} è chiuso in questo momento. Riprova durante gli orari di apertura indicati sulla pagina del negozio.`;
}

/** Stessa regola di isOpenNow: l'ora è quella italiana anche qui. */
export function formatToday(intervals?: HoursInterval[], now: Date = romeNow()): string {
  if (!intervals || intervals.length === 0) return 'Chiuso oggi';

  if (isOpenNow(intervals, now)) {
    const minutes = now.getHours() * 60 + now.getMinutes();
    const active = intervals.find((iv) => {
      const [o, c] = intervalloInMinuti(iv);
      return minutes >= o && minutes < c;
    });
    return active ? `Aperto fino alle ${active[1]}` : 'Aperto';
  }

  const minutes = now.getHours() * 60 + now.getMinutes();
  const upcoming = intervals.find(([o]) => toMinutes(o) > minutes);
  if (upcoming) return `Apre alle ${upcoming[0]}`;

  return 'Chiuso ora';
}
