/**
 * Chi è il titolare del trattamento, in un posto solo.
 *
 * Perché esiste questo file: l'informativa pubblicata dichiarava
 * «MyCity S.r.l., Via Roma 1, 29121 Piacenza, P.IVA IT00000000000». La partita
 * IVA di soli zeri è un segnaposto: pubblicarla vuol dire dichiarare al mondo
 * un dato falso su chi risponde dei dati delle persone. Peggio ancora, la
 * stessa pagina nominava un responsabile della protezione dei dati (DPO) che
 * non è stato nominato: dichiararlo senza averlo è una falsa attestazione.
 *
 * La regola qui è semplice: si mostra solo ciò che è vero. I campi non ancora
 * disponibili restano vuoti e la pagina non li stampa, invece di inventarli.
 * Quando ci sono i dati reali si riempiono queste variabili d'ambiente e la
 * pagina si completa da sé.
 *
 * `tests/unit/informativa-senza-dati-finti.test.ts` fallisce se un segnaposto
 * torna a comparire.
 */

import { dominioDeiContatti, indirizzoContatto, mittenteFuoriDominio, ripulisciDominio } from '../contatti-pubblici';
import { env } from '../env';

export type Titolare = {
  denominazione: string;
  /**
   * 31/10/2026 (ondata 6) — IL SITO NON DICEVA CHI C'E' DIETRO.
   *
   * In produzione nessuna variabile NEXT_PUBLIC_TITOLARE_* e' messa: l'informativa
   * diceva «Il titolare del trattamento è MyCity» e il piede solo «© MyCity». Un
   * marchio non e' una persona ne' una societa': chi legge non sa a chi risponde.
   * Sede, partita IVA e PEC non esistono ancora e restano fuori (mai inventarle);
   * il nome di chi gestisce invece esiste, ed e' quello che si stampa.
   *
   * La persona che gestisce MyCity finche' manca il nome legale; `null` quando
   * il nome legale c'e' (allora parla quello, da solo). Opzionale solo perche'
   * i Titolare scritti a mano nelle prove vecchie non la portano.
   */
  gestore?: string | null;
  indirizzo: string | null;
  partitaIva: string | null;
  /** Numero REA camerale. Esiste solo con una societa' iscritta. */
  rea: string | null;
  /** Posta elettronica certificata. */
  pec: string | null;
  /** Capitale sociale, gia' scritto per intero (es. «10.000 € i.v.»). */
  capitale: string | null;
  emailPrivacy: string;
  /**
   * La casella della privacy e' quella VERA, o e' il ripiego scritto nel codice?
   *
   * 27/8/2026 (R053) — `emailPrivacy` e' l'unico campo che non passa dal filtro
   * `soloSeVero`: se la variabile manca ripiega su un indirizzo scritto nel
   * codice. Da fuori le due cose sono identiche, e quell'indirizzo e' la porta
   * dell'art. 15 e dell'art. 17 — dove si scrive per avere una copia dei propri
   * dati o per farseli cancellare.
   *
   * 8/9/2026 — il ripiego era `privacy@mycity.it`, su un dominio che non e'
   * quello del sito: una richiesta di cancellazione finiva in una casella che
   * non sappiamo nemmeno se e' nostra. Adesso nasce da `lib/contatti-pubblici.ts`,
   * cioe' dallo stesso dominio da cui il sito parla e spedisce.
   *
   * Il ripiego resta perche' tre pagine lo stampano e un `null` sarebbe peggio;
   * ma chi deve indirizzare una richiesta di diritti guarda QUESTO, e se e'
   * falso manda al modulo dei contatti (vedi `recapitoPrivacy`).
   */
  emailPrivacyConfigurata?: boolean;
  /**
   * Chi risponde delle domande sulla privacy, col suo nome.
   *
   * NON e' un DPO: quello e' una nomina formale che un'attivita' di questa
   * dimensione non e' tenuta a fare, e dichiararlo senza averlo fatto e' una
   * falsa attestazione (art. 37 GDPR). Qui c'e' semplicemente la persona a cui
   * si scrive. Nicola, 20/8/2026: «per il responsabile di privacy sono io:
   * Nicolae Rotaru».
   */
  referentePrivacy: string | null;
  /** Nominato davvero un DPO formale? Se no, la pagina non deve citarne uno. */
  emailDpo: string | null;
  /**
   * 22/8/2026 — LE CASELLE SCRITTE A MANO NELLE PAGINE LEGALI.
   *
   * Nei Termini e nelle impostazioni c'erano quattro indirizzi scritti dentro
   * il testo — resi@, reclami@, legal@, security@ — tutti su un dominio che non
   * e' quello di produzione. Chi esercita il recesso, chi apre un reclamo, chi
   * segnala una falla scriveva a una casella che non riceve niente, e non
   * riceveva mai risposta: un obbligo dichiarato e non erogato.
   *
   * Adesso vivono qui, come tutti gli altri dati del titolare, e valgono la
   * stessa regola: se la variabile d'ambiente non c'e', la riga non si stampa.
   * Meglio una riga in meno che un indirizzo che non risponde.
   */
  emailResi: string | null;
  emailReclami: string | null;
  emailLegale: string | null;
  emailSicurezza: string | null;
  /** Il punto di contatto unico per autorita' e utenti (obblighi DSA). */
  emailSegnalazioni: string | null;
};

/** Forme di segnaposto che non devono finire su una pagina pubblica. */
const SEGNAPOSTO = [
  /^IT0+$/i,
  /^0+$/,
  /^IT12345678/i,
  /XXXX/i,
  /da\s*definire/i,
  /placeholder/i,
  /tbd/i,
  // 28/11/2026 (onda 3, R02-001) — I segnaposto che si scrivono davvero in una variabile lasciata
  // «da riempire»: passavano per dati veri e finivano stampati nell'informativa, nei Termini e nel
  // piede («P.IVA / C.F. N/A», «PEC: -»). Solo segni: «-», «—», «...», «*», «?».
  /^[\s\p{P}\p{S}]+$/u,
  /^n\s*[./]?\s*[ad]\s*\.?$/i, // «N/A», «n.d.», «NA», «ND»
  /\b(todo|fixme|tba)\b/i,
  /in\s+attesa/i,
  /da\s+(inserire|completare|compilare|aggiornare|fornire|aggiungere)/i,
  /non\s+(ancora\s+)?(disponibile|present[ei]|attiv[ao]|definit[ao]|assegnat[ao])/i,
  /nome\s+(e\s+)?cognome/i,
  /ragione\s+sociale/i,
  /lorem\s+ipsum/i,
];

export function eSegnaposto(valore: string | null | undefined): boolean {
  if (!valore) return true;
  const v = valore.trim();
  if (v === '') return true;
  // 28/11/2026 (onda 3, R02-001) — Gli zeri con gli spazi o i punti in mezzo («IT 000 000 000 00»,
  // «000.000.000.00») e le cifre tutte uguali («11111111111») sono segnaposto come «IT00000000000».
  const compatto = v.replace(/[\s.\-_/]/g, '');
  if (/^(IT)?(\d)\2{4,}$/i.test(compatto)) return true;
  return SEGNAPOSTO.some((re) => re.test(v));
}

/** Restituisce il valore solo se è un dato vero, altrimenti null. */
function soloSeVero(valore: string | undefined): string | null {
  return eSegnaposto(valore) ? null : (valore as string).trim();
}

/**
 * 28/11/2026 (onda 3, R02-001) — OGNI DATO DEL TITOLARE HA LA SUA FORMA.
 *
 * `soloSeVero` scarta i segnaposto che conosce; ma un valore storto che non conosce (una PEC
 * «nessuna», una partita IVA «IT 0123», un REA «PC-000000») passava e veniva stampato come vero, al
 * cliente, su ogni pagina. Qui si chiede a ogni campo la forma minima che un dato vero ha sempre:
 * la partita IVA 11 cifre (o un codice fiscale di 16 caratteri, per la ditta individuale), una PEC
 * o una casella con la chiocciola e il dominio, un REA con la sigla della provincia e un numero,
 * una sede con almeno un numero (civico o CAP), un capitale con una cifra diversa da zero. Un
 * valore che non ha quella forma vale come non messo: la riga non si stampa e il dato risulta
 * mancante (`datiObbligatoriMancanti`), invece di comparire storto. Il controllo non giudica se il
 * numero è giusto: quello lo garantisce solo chi lo mette.
 */
const PARTITA_IVA = /^(IT)?\d{11}$/i;
const CODICE_FISCALE = /^[A-Z]{6}[0-9LMNPQRSTUV]{2}[ABCDEHLMPRST][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$/i;
const CASELLA = /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/;
const REA = /^(REA\s*)?[A-Z]{2}\s*[-–]?\s*\d{1,7}$/i;

function partitaIvaVera(valore: string | undefined): string | null {
  const v = soloSeVero(valore);
  if (!v) return null;
  const c = v.replace(/[\s.\-]/g, '');
  return PARTITA_IVA.test(c) || CODICE_FISCALE.test(c) ? v : null;
}

function casellaVera(valore: string | undefined): string | null {
  const v = soloSeVero(valore);
  return v && CASELLA.test(v) ? v : null;
}

function reaVero(valore: string | undefined): string | null {
  const v = soloSeVero(valore);
  return v && REA.test(v) && /[1-9]/.test(v) ? v : null;
}

function sedeVera(valore: string | undefined): string | null {
  const v = soloSeVero(valore);
  return v && /\p{L}/u.test(v) && /\d/.test(v) ? v : null;
}

function capitaleVero(valore: string | undefined): string | null {
  const v = soloSeVero(valore);
  return v && /[1-9]/.test(v) ? v : null;
}

/**
 * La persona fisica che gestisce MyCity. Nicola, 20/8/2026: «per il
 * responsabile di privacy sono io: Nicolae Rotaru». Finche' non c'e' una
 * societa' col suo nome legale, e' lei che risponde: un marchio non e' un
 * titolare (art. 13.1.a GDPR chiede l'identita' di chi tratta i dati).
 */
const PERSONA_CHE_GESTISCE = 'Nicolae Rotaru';

/** L'insegna del sito: un marchio, non un soggetto che risponde dei dati o del contratto. */
const MARCHIO = 'MyCity';

/**
 * 26/11/2026 — IL NOME LEGALE, SOLO SE E' UN SOGGETTO.
 *
 * Con NEXT_PUBLIC_TITOLARE_NOME=«MyCity» (il marchio) o un segnaposto («da definire», «TBD»)
 * l'informativa tornava a «Il titolare del trattamento è MyCity» e la persona che gestisce
 * spariva da Termini, piede e modulo di recesso. Un nome cosi' vale come non messo.
 *
 * 28/11/2026 (onda 3, R02-001) — Il marchio con qualcosa attaccato passava: «MyCity S.r.l.»,
 * «MyCity Società Cooperativa», «S.r.l. MyCity», «MyCity Italia», «mycity-marketplace.com».
 * Senza partita IVA l'informativa nominava come titolare una societa' che non esiste (la stessa
 * dell'informativa finta di un tempo) e toglieva la persona che risponde. Regola: un nome che
 * contiene il marchio vale come nome legale solo insieme a una partita IVA (o codice fiscale) con
 * la forma giusta, oppure se nomina per intero la persona che gestisce («MyCity di Nicolae
 * Rotaru»: dice comunque chi risponde, e non inventa una societa'); un nome che non contiene il
 * marchio (es. «Nicolae Rotaru») vale anche da solo. Le lettere accentate si confrontano senza
 * accento («Società» = «societa»).
 */
function nudo(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function nomeLegale(valore: string | undefined, partitaIva: string | null): string | null {
  const v = soloSeVero(valore);
  if (!v) return null;
  const n = nudo(v);
  const marchio = nudo(MARCHIO);
  if (n === marchio) return null;
  if (n.includes(marchio) && !partitaIva && !n.includes(nudo(PERSONA_CHE_GESTISCE))) return null;
  return v;
}

export function titolare(): Titolare {
  const partitaIva = partitaIvaVera(process.env.NEXT_PUBLIC_TITOLARE_PIVA);
  const nome = nomeLegale(process.env.NEXT_PUBLIC_TITOLARE_NOME, partitaIva);
  const emailPrivacy = casellaVera(process.env.NEXT_PUBLIC_TITOLARE_EMAIL_PRIVACY);
  return {
    denominazione: nome ?? MARCHIO,
    gestore: nome ? null : PERSONA_CHE_GESTISCE,
    indirizzo: sedeVera(process.env.NEXT_PUBLIC_TITOLARE_INDIRIZZO),
    partitaIva,
    rea: reaVero(process.env.NEXT_PUBLIC_TITOLARE_REA),
    pec: casellaVera(process.env.NEXT_PUBLIC_TITOLARE_PEC),
    capitale: capitaleVero(process.env.NEXT_PUBLIC_TITOLARE_CAPITALE),
    emailPrivacy: emailPrivacy ?? indirizzoContatto('privacy'),
    emailPrivacyConfigurata: emailPrivacy !== null,
    // 28/11/2026 (onda 3, R02-001) — Anche il referente passa dal filtro: «Nome Cognome» o «TBD»
    // nella variabile non diventano «(referente: TBD)» nella cookie policy.
    referentePrivacy: soloSeVero(process.env.NEXT_PUBLIC_TITOLARE_REFERENTE_PRIVACY) ?? PERSONA_CHE_GESTISCE,
    emailDpo: casellaVera(process.env.NEXT_PUBLIC_TITOLARE_EMAIL_DPO),
    emailResi: casellaVera(process.env.NEXT_PUBLIC_TITOLARE_EMAIL_RESI),
    emailReclami: casellaVera(process.env.NEXT_PUBLIC_TITOLARE_EMAIL_RECLAMI),
    emailLegale: casellaVera(process.env.NEXT_PUBLIC_TITOLARE_EMAIL_LEGALE),
    emailSicurezza: casellaVera(process.env.NEXT_PUBLIC_TITOLARE_EMAIL_SICUREZZA),
    emailSegnalazioni: casellaVera(process.env.NEXT_PUBLIC_TITOLARE_EMAIL_SEGNALAZIONI),
  };
}

/**
 * Il nome da stampare dove si dice chi gestisce il servizio.
 *
 * 1/11/2026 (ondata 5) — Finche' non c'e' una denominazione legale, il solo
 * marchio («gestita da MyCity») non dice chi risponde del contratto. Scelta di
 * Nicola: si nomina la persona, col marchio fra parentesi.
 */
export function nomePubblico(t: Titolare = titolare()): string {
  return t.gestore ? `${t.gestore} (${t.denominazione})` : t.denominazione;
}

/**
 * I dati d'identita' che la legge chiede e che ancora mancano (art. 7 d.lgs.
 * 70/2003, art. 49 Codice del Consumo). Non si inventano: si elencano, cosi'
 * il vuoto si vede nei registri invece di restare silenzioso.
 */
export function datiObbligatoriMancanti(t: Titolare = titolare()): string[] {
  const mancanti: string[] = [];
  if (!t.indirizzo) mancanti.push('sede');
  if (!t.partitaIva) mancanti.push('partita IVA');
  if (!t.pec) mancanti.push('PEC');
  return mancanti;
}

/** Scrive nei registri cosa manca, a ogni pagina legale disegnata. */
export function segnalaDatiMancanti(t: Titolare = titolare()): string[] {
  const mancanti = datiObbligatoriMancanti(t);
  if (mancanti.length > 0) {
    // console diretto: questo file lo importano anche componenti del browser (il piede).
    console.warn(`[titolare] dati obbligatori mancanti: ${mancanti.join(', ')} (variabili NEXT_PUBLIC_TITOLARE_*)`);
  }
  return mancanti;
}

/**
 * La riga di identificazione in fondo alle pagine, coi soli dati veri.
 *
 * Cosa c'era prima, su OGNI pagina del sito: «Sede legale: Via Roma 1, 29121
 * Piacenza (PC), Italia · P.IVA / C.F. IT00000000000 · REA PC-000000» e
 * «Capitale sociale 10.000 € i.v. · PEC: mycity@pec.it». Nessuno di quei dati
 * esisteva. Una partita IVA di soli zeri in fondo al contratto che il cliente
 * accetta non e' un segnaposto da riempire dopo: e' gia' pubblicata.
 *
 * Nicola, 20/8/2026: «non c'e' ancora una partita IVA attiva, la attivo quando
 * raggiungeremo i 5000€». Quella soglia riguarda SOLO la partita IVA.
 *
 * 4/12/2026 — NESSUNA SOGLIA PER DIRE CHI C'E' DIETRO. La frase qui sopra diceva
 * «finche' non c'e', qui non si stampa niente», come se tutta l'identita'
 * aspettasse i 5000€. Non e' cosi', e non deve esserlo: sede e PEC sono dovute
 * gia' oggi (art. 7 d.lgs. 70/2003, art. 49 Codice del Consumo). Ogni dato si
 * stampa appena la sua variabile NEXT_PUBLIC_TITOLARE_* c'e' ed e' vero, ognuno
 * per conto suo: la sede e la PEC non aspettano la partita IVA.
 *
 * 31/10/2026 (ondata 6) — Niente sede ne' P.IVA, ma la persona si': i Termini
 * dicevano «gestita da MyCity» e il piede «© MyCity», un marchio e basta.
 * Questa e' la riga che Termini, piede e contatti stampano gia' accanto al
 * nome: mettendo qui chi gestisce, lo dicono tutti e tre senza toccarli.
 */
export function rigaIdentita(t: Titolare = titolare()): string {
  const pezzi: string[] = [];
  if (t.gestore) pezzi.push(`Titolare: ${t.gestore}`);
  if (t.indirizzo) pezzi.push(`Sede: ${t.indirizzo}`);
  if (t.partitaIva) pezzi.push(`P.IVA / C.F. ${t.partitaIva}`);
  if (t.rea) pezzi.push(`REA ${t.rea}`);
  if (t.capitale) pezzi.push(`Capitale sociale ${t.capitale}`);
  if (t.pec) pezzi.push(`PEC: ${t.pec}`);
  return pezzi.join(' · ');
}

/**
 * Dove si scrive per esercitare i diritti sui propri dati.
 *
 * 27/8/2026 (R053) — L'INFORMATIVA MANDAVA A UNA CASELLA CHE NON RICEVE.
 *
 * Le tre volte in cui l'informativa dice «scrivi qui» — il contatto del
 * titolare, l'esercizio dei diritti, la richiesta delle versioni precedenti —
 * portavano tutte all'indirizzo della privacy, che nasce come ripiego dentro il
 * codice quando la variabile d'ambiente e' vuota. Una richiesta di accesso o di
 * cancellazione che finisce li' non arriva a nessuno, e dopo un mese di
 * silenzio la persona ha diritto di reclamare al Garante: la conseguenza non e'
 * un link rotto, e' una mancata risposta.
 *
 * Finche' la casella vera non c'e', si manda al modulo dei contatti: scrive nel
 * database, arriva a qualcuno, e non promette un indirizzo che non esiste.
 */
/**
 * 5/11/2026 — La pagina del modulo dei contatti, scritta una volta sola: la usano le frasi
 * qui sotto e l'email degli avvisi di cancellazione, che la trasforma in collegamento.
 */
export const PAGINA_DEI_CONTATTI = '/contact';

export function recapitoPrivacy(t: Titolare = titolare()): {
  href: string;
  testo: string;
  eUnaCasella: boolean;
} {
  if (t.emailPrivacyConfigurata) {
    return { href: `mailto:${t.emailPrivacy}`, testo: t.emailPrivacy, eUnaCasella: true };
  }
  return { href: PAGINA_DEI_CONTATTI, testo: 'il modulo dei contatti', eUnaCasella: false };
}

/**
 * 28/11/2026 (onda 3, R02-005) — UN SECONDO CANALE, QUANDO C'È.
 *
 * Senza la casella della privacy (NEXT_PUBLIC_TITOLARE_EMAIL_PRIVACY) l'unico recapito che
 * informativa e cookie policy davano era il modulo web. Le linee guida sulla trasparenza (WP260,
 * art. 13.1.a GDPR) chiedono di preferenza piu' canali. La posta e la PEC sono canali veri appena
 * la sede e la PEC ci sono: qui si dicono, sempre dallo stesso posto, e solo se esistono. Senza
 * sede la posta non c'e' e non si inventa un indirizzo.
 */
export function altriCanaliDelTitolare(t: Titolare = titolare()): { pec: string | null; posta: string | null } {
  return {
    pec: t.pec,
    posta: t.indirizzo ? `${nomePubblico(t)}, ${t.indirizzo}` : null,
  };
}

/**
 * 27/10/2026 — IL RECAPITO DENTRO UNA FRASE.
 *
 * `recapitoPrivacy().testo`, senza una casella vera, è «il modulo dei
 * contatti»: va bene come testo di un collegamento, ma attaccato a «scrivi a»
 * diventava «scrivi a il modulo dei contatti». Questa è la forma che si attacca
 * a «scrivi a»: l'indirizzo vero se c'è, la pagina del modulo se no. Mai un
 * indirizzo inventato.
 */
export function recapitoInUnaFrase(t: Titolare = titolare()): string {
  const r = recapitoPrivacy(t);
  return r.eUnaCasella ? r.testo : `noi con il modulo dei contatti del sito (pagina ${PAGINA_DEI_CONTATTI})`;
}

/**
 * 27/10/2026 — LA STRADA A MANO, QUANDO QUELLA AUTOMATICA NON C'È.
 *
 * Senza la chiave di servizio «Scarica i miei dati» e «Cancella account»
 * rispondevano «Servizio non configurato»: vero per noi, un muro per chi sta
 * esercitando un diritto. Questa è la frase che gli dice cosa fare adesso.
 * Esempio: «Cancellare l'account in automatico non è disponibile in questo
 * momento. Puoi fare la richiesta lo stesso: scrivi a info@…».
 *
 * 27/10/2026 (secondo giro) — NIENTE GIRO IN TONDO.
 *
 * Senza casella, la frase mandava sempre al modulo dei contatti. Ma questa
 * frase esce solo quando manca la chiave di servizio, e senza quella chiave il
 * modulo non salva niente: arriva a una persona solo se può inoltrare per
 * email. Se non può, rispondeva «riprova tra qualche ora». La persona andava
 * da Cancella account al modulo e dal modulo a nessuno. Adesso al modulo si
 * manda solo se arriva davvero; se no, lo si dice in chiaro, una volta sola.
 * Accanto alla frase c'è il collegamento (`recapito`): la pagina lo offre come
 * pulsante, così la casella non va ricopiata a mano.
 */
export type StradaAMano = {
  /** La frase da mostrare così com'è. */
  frase: string;
  /** Il collegamento da offrire accanto alla frase; null se nessun canale arriva a una persona. */
  recapito: { href: string; testo: string } | null;
};

/** L'oggetto già scritto nella email, così la richiesta si riconosce subito. */
const OGGETTO_DELLA_RICHIESTA = 'Richiesta sui miei dati personali';

/**
 * 5/11/2026 — La porta «Annulla eliminazione» non è una richiesta come le
 * altre: chi la usa ha 7 giorni, non un mese, e chi legge la casella deve
 * capire subito che è urgente. Qui si cambiano l'oggetto e la chiusa.
 */
export type ModoDellaStrada = { oggetto?: string; chiusa?: string };

export function stradaAManoPerIDiritti(
  cosa: string,
  moduloArriva: boolean = ilModuloArrivaSenzaDatabase(),
  t: Titolare = titolare(),
  modo: ModoDellaStrada = {},
): StradaAMano {
  const nonDisponibile = `${cosa} in automatico non è disponibile in questo momento.`;
  const entroUnMese = modo.chiusa ?? 'Ti rispondiamo entro un mese, come prevede la legge.';
  const oggetto = modo.oggetto ?? OGGETTO_DELLA_RICHIESTA;
  const r = recapitoPrivacy(t);
  if (r.eUnaCasella) {
    return {
      frase: `${nonDisponibile} Puoi fare la richiesta lo stesso: scrivi a ${r.testo}. ${entroUnMese}`,
      recapito: { href: `${r.href}?subject=${encodeURIComponent(oggetto)}`, testo: r.testo },
    };
  }
  if (moduloArriva) {
    return {
      frase: `${nonDisponibile} Puoi fare la richiesta lo stesso: scrivi a ${recapitoInUnaFrase(t)}. ${entroUnMese}`,
      recapito: { href: r.href, testo: r.testo },
    };
  }
  return {
    // 5/11/2026 — Diceva solo «la tua richiesta non è partita» e dava la colpa
    // alla casella (la causa vera è il servizio giù), senza un passo successivo
    // né il reclamo al Garante che l'art. 12.4 GDPR chiede di indicare.
    frase:
      `${nonDisponibile} In questo momento non abbiamo un canale attivo per le richieste sulla privacy: ` +
      'la tua richiesta non è partita. È un guasto nostro, non tuo. ' +
      'Puoi anche presentare reclamo al Garante per la protezione dei dati personali (garanteprivacy.it).',
    recapito: null,
  };
}

/**
 * Il modulo dei contatti, senza database, arriva a una persona? Solo se può
 * inoltrare per email: servono la casella del supporto (SUPPORT_EMAIL) e la
 * posta (RESEND_API_KEY e RESEND_FROM, le due che `sendEmail` pretende in
 * produzione). Sono variabili del server: in una pagina del browser vale false.
 */
export function ilModuloArrivaSenzaDatabase(): boolean {
  // 5/11/2026 — Il mittente si chiede a `env.resendFrom()`, la stessa regola di
  // `sendEmail` (fuori rete ripiega e spedisce): prima qui si rileggeva
  // process.env e le due copie potevano dire cose diverse.
  const supporto = casellaDelSupporto();
  const chiave = process.env.RESEND_API_KEY?.trim() ?? '';
  const mittente = env.resendFrom()?.trim() ?? '';
  if (!supporto || !chiave || !mittente) return false;
  // Il mittente non deve stare fuori dal dominio dei contatti.
  return mittenteFuoriDominio(mittente, dominioDeiContatti()) === null;
}

/**
 * La casella del supporto (SUPPORT_EMAIL) a cui il modulo dei contatti inoltra, giudicata
 * in un posto solo: la usano sia la porta qui sopra sia il modulo (app/api/contact/route.ts).
 * R19-002 — prima il modulo inoltrava a qualunque indirizzo e la porta pretendeva il dominio
 * dei contatti: con SUPPORT_EMAIL altrove la porta diceva «nessun canale» e il modulo spediva.
 * null se manca o se sta fuori dal dominio dei contatti (o da un suo sottodominio).
 */
export function casellaDelSupporto(): string | null {
  const supporto = process.env.SUPPORT_EMAIL?.trim() ?? '';
  if (!supporto) return null;
  // 5/11/2026 — Non basta che la variabile ci sia: con SUPPORT_EMAIL su un
  // dominio che non è il nostro (support@mycity.it, quello dell'esempio) la
  // richiesta va dove nessuno legge.
  const dominio = dominioDeiContatti();
  const dominioSupporto = ripulisciDominio(supporto);
  if (!dominioSupporto || (dominioSupporto !== dominio && !dominioSupporto.endsWith(`.${dominio}`))) return null;
  return supporto;
}

/**
 * I pulsanti «Scarica i tuoi dati» ed «Elimina il tuo account» funzionano?
 * Solo se il server ha la chiave di servizio e l'indirizzo del database: senza,
 * /api/account/export e /api/account/delete rispondono 503. Variabili del
 * server: in una pagina del browser vale false.
 */
export function iPulsantiDeiDirittiFunzionano(): boolean {
  return [env.supabaseServiceRoleKey(), env.supabaseUrl()].every(
    (v) => typeof v === 'string' && v.trim() !== '',
  );
}

/**
 * 1/11/2026 (ondata 6) — LA STRADA DEI DIRITTI, DETTA COM'È OGGI.
 *
 * L'informativa mandava i diritti a «Impostazioni → Privacy» e al modulo dei
 * contatti anche quando, senza la chiave di servizio, i pulsanti rispondono 503
 * e il modulo non salva niente (e arriva a una persona solo se può inoltrare
 * per email). Una strada che non arriva a nessuno, scritta in un'informativa, è
 * una promessa falsa. Qui si decide, una volta sola, quale strada esiste:
 * - `pulsantiAttivi`: le Impostazioni fanno davvero il lavoro;
 * - `recapito`: dove scrivere — la casella privacy se c'è; il modulo dei
 *   contatti solo se arriva (database su, oppure inoltro per email); se no null.
 */
export function stradaDeiDiritti(t: Titolare = titolare()): {
  pulsantiAttivi: boolean;
  recapito: { href: string; testo: string; eUnaCasella: boolean } | null;
} {
  const pulsantiAttivi = iPulsantiDeiDirittiFunzionano();
  const r = recapitoPrivacy(t);
  if (r.eUnaCasella) return { pulsantiAttivi, recapito: r };
  const moduloArriva = pulsantiAttivi || ilModuloArrivaSenzaDatabase();
  return { pulsantiAttivi, recapito: moduloArriva ? r : null };
}

/**
 * Il collegamento che il server mette accanto a un errore
 * (`error.details.recapito`), letto da una pagina del browser. Passano solo due
 * forme: una casella (mailto:) o il modulo dei contatti. Tutto il resto è null,
 * così un dato storto non diventa mai un pulsante che porta altrove.
 */
export function recapitoDallaRisposta(corpo: unknown): { href: string; testo: string } | null {
  const dettagli = (corpo as { error?: { details?: { recapito?: unknown } } } | null | undefined)?.error?.details;
  const r = dettagli?.recapito as { href?: unknown; testo?: unknown } | null | undefined;
  if (!r || typeof r.href !== 'string' || typeof r.testo !== 'string') return null;
  const eUnaCasella = /^mailto:[^\s@?]+@[^\s@?]+\.[^\s@?]+(\?[^\s]*)?$/.test(r.href);
  if (!eUnaCasella && r.href !== PAGINA_DEI_CONTATTI) return null;
  return { href: r.href, testo: r.testo };
}

/**
 * La frase di identificazione del titolare, costruita coi soli dati veri.
 * Esempio senza variabili: «Nicolae Rotaru (MyCity).» — la persona, mai il solo marchio.
 */
export function frameTitolare(t: Titolare = titolare()): string {
  const pezzi: string[] = [];
  if (t.indirizzo) pezzi.push(`con sede in ${t.indirizzo}`);
  if (t.partitaIva) pezzi.push(`P.IVA ${t.partitaIva}`);
  // 5/11/2026 — Senza variabili diceva solo «MyCity.»: un marchio, non chi
  // risponde. Si nomina chi gestisce, come nei Termini (nomePubblico).
  const nome = nomePubblico(t);
  return pezzi.length > 0 ? `${nome}, ${pezzi.join(', ')}.` : `${nome}.`;
}
