/**
 * 1/11/2026 — COSA DEVE ESSERCI SUL PROFILO PRIMA CHE LO STAFF LO APPROVI.
 *
 * La rotta di moderazione approvava guardando solo ruolo ed età. Due buchi:
 *
 * ① Un negozio senza partita IVA passava: `approve` rispondeva 200 e il negozio
 *   andava in vetrina senza il dato che serve per fatturare e per il contratto.
 * ② Il controllo dei documenti c'era solo nel browser: il modulo del fattorino
 *   segna come obbligatori fronte del documento, selfie, patente e polizza RC,
 *   ma il server approvava anche un fattorino che non aveva caricato niente.
 *
 * Qui le regole sono dati, non codice sparso: chi legge sa in una riga cosa si
 * pretende per ogni ruolo. La lettura del profilo la fa la rotta, una volta
 * sola, dal database — mai da quello che manda il browser.
 */

/** Le colonne che la rotta deve leggere per poter decidere. */
export const COLONNE_PER_APPROVARE =
  'approval_status, approved_by, business_vat_number, legal_first_name, legal_last_name, legal_fiscal_code, ' +
  'store_name, store_address, store_lat, store_lng, ' +
  'kyc_id_doc_front_url, kyc_selfie_url, rider_license_url, rider_insurance_url, ' +
  'rider_license_expires_on, rider_insurance_expires_on, rider_vehicle_type';

type ColonnaDocumento = 'kyc_id_doc_front_url' | 'kyc_selfie_url' | 'rider_license_url' | 'rider_insurance_url';

/**
 * I documenti obbligatori per ruolo, allineati a quelli segnati `required: true`
 * nel modulo del fattorino (app/rider/onboarding). Il retro del documento lì è
 * facoltativo (il passaporto non ce l'ha) e l'attestato HACCP serve solo a chi
 * porta alimenti: qui non si pretendono.
 *
 * ⚠️ Il negozio non ha documenti obbligatori: il modulo /sell non chiede di
 * caricarne e non esiste una pagina dove il negoziante possa farlo. Pretenderli
 * qui renderebbe impossibile approvare qualunque negozio. È una scelta aperta
 * per Nicola, non una dimenticanza.
 */
export const DOCUMENTI_OBBLIGATORI: Record<'seller' | 'rider', ReadonlyArray<{ colonna: ColonnaDocumento; nome: string }>> = {
  rider: [
    { colonna: 'kyc_id_doc_front_url', nome: "documento d'identità (fronte)" },
    { colonna: 'kyc_selfie_url', nome: 'selfie con il documento' },
    { colonna: 'rider_license_url', nome: 'patente' },
    { colonna: 'rider_insurance_url', nome: 'polizza RC' },
  ],
  seller: [],
};

/**
 * 12/11/2026 (R03-024) — I DOCUMENTI DEL FATTORINO DIPENDONO DAL MEZZO.
 *
 * Si chiedevano sempre documento, selfie, patente e polizza RC, qualunque fosse il mezzo: chi
 * consegna in bici (Nicola, un familiare, un ragazzo) senza patente non arrivava mai
 * all'approvazione, e senza un fattorino approvato nessuno prende un ordine pronto. La patente
 * serve per scooter e auto. La polizza RC della bici arriva dopo il lancio per scelta di Nicola
 * (registro dei fatti, rischi.scelti-al-lancio, 1/11/2026: «la polizza infortuni più la
 * responsabilità civile della bici arrivano DOPO»): quando c'è, si accende qui.
 * Un mezzo non dichiarato chiede tutto, come prima.
 */
export const RC_OBBLIGATORIA_PER_LA_BICI = false;

export type MezzoDelFattorino = 'BIKE' | 'EBIKE' | 'SCOOTER' | 'CAR';

const IN_BICI = (mezzo: string | null | undefined) => mezzo === 'BIKE' || mezzo === 'EBIKE';

/** I documenti obbligatori di un fattorino, per il mezzo dichiarato: la regola sta qui sola. */
export function documentiObbligatoriDelFattorino(
  mezzo: string | null | undefined,
): ReadonlyArray<{ colonna: ColonnaDocumento; nome: string }> {
  if (!IN_BICI(mezzo)) return DOCUMENTI_OBBLIGATORI.rider;
  return DOCUMENTI_OBBLIGATORI.rider.filter(
    (d) => d.colonna !== 'rider_license_url' && (d.colonna !== 'rider_insurance_url' || RC_OBBLIGATORIA_PER_LA_BICI),
  );
}

export type ProfiloDaApprovare = {
  role: string;
  rider_vehicle_type?: string | null;
  approval_status?: string | null;
  approved_by?: string | null;
  business_vat_number?: string | null;
  legal_first_name?: string | null;
  legal_last_name?: string | null;
  legal_fiscal_code?: string | null;
  /** La legge la rotta di moderazione insieme a queste colonne (serve anche al freno dei minorenni). */
  legal_birth_date?: string | null;
  rider_license_expires_on?: string | null;
  rider_insurance_expires_on?: string | null;
  /** 07/12/2026 — Nome e posizione: quello che il cliente vede del negozio (vedi `cosaMancaInDettaglio`). */
  store_name?: string | null;
  store_address?: string | null;
  store_lat?: number | string | null;
  store_lng?: number | string | null;
} & Partial<Record<ColonnaDocumento, string | null>>;

/**
 * 5/11/2026 — Patente e polizza del fattorino devono avere una scadenza e non
 * essere scadute: prima il freno c'era solo nel pulsante del pannello, e una
 * richiesta che non passava dal pannello approvava una polizza già scaduta.
 * Stessa regola di lib/kyc/esame-rider.ts: senza data «non sappiamo quando scade».
 */
const SCADENZE_RIDER: ReadonlyArray<{ colonna: 'rider_license_expires_on' | 'rider_insurance_expires_on'; nome: string }> = [
  { colonna: 'rider_license_expires_on', nome: 'patente' },
  { colonna: 'rider_insurance_expires_on', nome: 'polizza RC' },
];

function scadenzeNonValide(p: ProfiloDaApprovare, oggi: string): string[] {
  const problemi: string[] = [];
  // R03-024 — Si guarda la scadenza dei documenti che il mezzo chiede, e di quelli caricati.
  const chiesti = new Set(documentiObbligatoriDelFattorino(p.rider_vehicle_type).map((d) => d.colonna));
  for (const d of SCADENZE_RIDER) {
    const documento = d.colonna === 'rider_license_expires_on' ? 'rider_license_url' : 'rider_insurance_url';
    if (!chiesti.has(documento) && !presente(p[documento])) continue;
    const v = p[d.colonna];
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(v)) problemi.push(`${d.nome} senza data di scadenza`);
    else if (v.slice(0, 10) < oggi) problemi.push(`${d.nome} scaduta il ${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}`);
  }
  return problemi;
}

/**
 * 3/12/2026 — CHI PUÒ CHIEDERE DI APRIRE UN NEGOZIO: un cliente o un negozio (in attesa o respinto).
 * Lo leggono la rotta della richiesta (app/api/seller/apply) e la pagina /sell. Prima la lista stava
 * solo nella rotta: Nicola, entrato col suo account da amministratore, ha compilato tutto il modulo
 * e solo all'invio ha letto «Questo account ha già un altro ruolo». Ora /sell lo dice prima del modulo.
 */
export const RUOLI_CHE_POSSONO_CHIEDERE_UN_NEGOZIO = ['buyer', 'seller'] as const;

export function puoChiedereUnNegozio(ruolo: string | null | undefined): boolean {
  return (RUOLI_CHE_POSSONO_CHIEDERE_UN_NEGOZIO as readonly string[]).includes(String(ruolo));
}

/** Toglie spazi e il prefisso «IT», come fa il modulo di iscrizione del negozio. */
export function normalizzaPartitaIva(v: string): string {
  return v.replace(/\s+/g, '').toUpperCase().replace(/^IT/, '');
}

/**
 * Partita IVA italiana: 11 cifre, l'ultima è il carattere di controllo (stesso
 * calcolo di app/api/seller/apply). Il controllo prende gli errori di battitura.
 */
export function partitaIvaValida(grezza: string | null | undefined): boolean {
  if (typeof grezza !== 'string') return false;
  const piva = normalizzaPartitaIva(grezza);
  if (!/^[0-9]{11}$/.test(piva)) return false;
  // «00000000000» torna col calcolo (somma 0, controllo 0) ma non è una partita vera.
  if (/^0+$/.test(piva)) return false;
  let somma = 0;
  for (let i = 0; i < 10; i++) {
    let c = Number(piva[i]);
    if (i % 2 === 1) {
      c *= 2;
      if (c > 9) c -= 9;
    }
    somma += c;
  }
  return (10 - (somma % 10)) % 10 === Number(piva[10]);
}

const presente = (v: unknown) => typeof v === 'string' && v.trim().length > 0;

/** Chi firma per il negozio: le quattro colonne che l'approvazione pretende, col nome detto a voce. */
type ColonnaDiChiFirma = 'legal_first_name' | 'legal_last_name' | 'legal_fiscal_code' | 'legal_birth_date';
const DATI_DI_CHI_FIRMA: ReadonlyArray<[ColonnaDiChiFirma, string]> = [
  ['legal_first_name', 'nome'],
  ['legal_last_name', 'cognome'],
  ['legal_fiscal_code', 'codice fiscale'],
  ['legal_birth_date', 'data di nascita'],
];

/** Nome e posizione del negozio: le colonne che l'approvazione pretende perché il cliente lo trovi. */
type ColonnaDellaScheda = 'store_name' | 'store_address' | 'store_lat' | 'store_lng';

const coordinata = (v: unknown) =>
  (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)));

/** Il profilo che leggono le regole per il negozio: partita IVA, chi firma, nome e posizione. */
export type NegozioDaControllare = Pick<ProfiloDaApprovare, 'business_vat_number' | ColonnaDiChiFirma | ColonnaDellaScheda>;

/**
 * 2/12/2026 — COSA MANCA AL NEGOZIO PER ESSERE APPROVATO, DETTO AL NEGOZIANTE.
 *
 * Nicola, 2/12: «occupati di tutto il filone», dall'agente che inserisce il negozio fino al cliente che
 * compra. Nel database vero il titolare che conferma dal link poi non torna: «Te La Do Io La Merenda» ha
 * confermato il 30/11 alle 14:35 ed è fermo senza partita IVA né dati di chi firma. La sua pagina d'attesa
 * gli diceva «Ultimo passo: i dati di chi firma» e non chiedeva la partita IVA, che l'approvazione pretende
 * prima di tutto: scritti i dati, Nicola premeva «Approva» e leggeva «manca la partita IVA».
 *
 * Qui la stessa regola di `motivoPerNonApprovare`, in parole per chi la deve riempire: un elenco vuoto vuol
 * dire che per quel lato Nicola può approvare. Le due funzioni leggono le stesse colonne (una prova le tiene
 * d'accordo), così la pagina del negozio non può più promettere «ultimo passo» quando ne manca un altro.
 */
export function cosaMancaAlNegozioPerLApprovazione(p: NegozioDaControllare): string[] {
  const d = cosaMancaInDettaglio(p);
  const manca: string[] = [];
  if (d.partitaIva === 'manca') manca.push('la partita IVA');
  else if (d.partitaIva === 'non-valida') manca.push('una partita IVA valida (11 cifre: quella scritta non torna)');
  if (d.chiFirma.length > 0) manca.push(`i dati di chi firma (${d.chiFirma.join(', ')})`);
  if (d.nome) manca.push('il nome del negozio');
  if (d.posizione) manca.push('la posizione del negozio (indirizzo e punto sulla mappa)');
  return manca;
}

/**
 * Lo stesso elenco, diviso per dove si rimedia: la partita IVA che manca si scrive in «Dati del negozio» (una
 * volta sola); quella scritta ma che non torna si corregge con «Modifica la richiesta» su /sell, perché la rotta
 * della partita IVA non la riscrive; chi firma si scrive in tutte e due le pagine (collaudo del 2/12).
 */
export function cosaMancaInDettaglio(p: NegozioDaControllare): {
  partitaIva: 'manca' | 'non-valida' | null;
  chiFirma: string[];
  /** 07/12/2026 — Manca il nome: si scrive con «Modifica la richiesta» su /sell. */
  nome: boolean;
  /** 07/12/2026 — Manca la posizione (indirizzo e punto sulla mappa): «Modifica la richiesta», o «Contatti e orari». */
  posizione: boolean;
} {
  const partitaIva = !presente(p.business_vat_number) ? 'manca' : !partitaIvaValida(p.business_vat_number) ? 'non-valida' : null;
  return {
    partitaIva,
    chiFirma: DATI_DI_CHI_FIRMA.filter(([c]) => !presente(p[c])).map(([, nome]) => nome),
    nome: !presente(p.store_name),
    posizione: !presente(p.store_address) || !coordinata(p.store_lat) || !coordinata(p.store_lng),
  };
}

/** 07/12/2026 — Il soggetto della frase che dice dove si scrivono, solo per quello che manca davvero. */
export function nomeEPosizioneDaScrivere(d: { nome: boolean; posizione: boolean }): string | null {
  if (d.nome && d.posizione) return 'Il nome e la posizione li scrivi';
  if (d.nome) return 'Il nome lo scrivi';
  if (d.posizione) return 'La posizione la scrivi';
  return null;
}

/** L'elenco detto in una frase: «la partita IVA e i dati di chi firma (nome, cognome)». */
export function inUnaFrase(voci: readonly string[]): string {
  if (voci.length <= 1) return voci[0] ?? '';
  return `${voci.slice(0, -1).join(', ')} e ${voci[voci.length - 1]}`;
}

export type AzioneCheApprova = 'approve' | 'reactivate';

/**
 * `null` se il profilo si può approvare (o riattivare); altrimenti il messaggio
 * per lo staff, che dice cosa manca e cosa fare.
 *
 * Riattivare un SOSPESO non è una nuova approvazione: il negozio era già stato
 * approvato, e un negozio storico senza partita IVA non ha nessuna pagina per
 * inserirla (/sell risponde «sei sospeso»). Ripetere il controllo lì lo terrebbe
 * sospeso per sempre. Il controllo resta per `approve` e per `reactivate` da
 * rifiutato o in attesa, che portano ad «approvato» chi non lo è mai stato.
 */
export function motivoPerNonApprovare(
  p: ProfiloDaApprovare,
  azione: AzioneCheApprova = 'approve',
  oggi: string = new Date().toISOString().slice(0, 10),
): string | null {
  if (p.role !== 'seller' && p.role !== 'rider') return null;
  // 1/11/2026 (ricollaudo) — solo chi e' stato davvero approvato da un
  // amministratore (`approved_by` scritto) torna attivo senza rifare il
  // controllo. In produzione c'era un fattorino sospeso mai approvato e senza
  // nessun documento: un clic su «Riattiva» lo avrebbe mandato a consegnare.
  // 5/11/2026 — Patente e polizza: una data di scadenza e non scadute. Vale anche per
  // chi torna da sospeso: tornerebbe a consegnare con una polizza scaduta.
  const documentiDelMezzo = p.role === 'rider' ? documentiObbligatoriDelFattorino(p.rider_vehicle_type) : [];
  if (p.role === 'rider' && documentiDelMezzo.every((d) => presente(p[d.colonna]))) {
    const scadenze = scadenzeNonValide(p, oggi);
    if (scadenze.length > 0) {
      const v = azione === 'reactivate' ? 'Non si riattiva' : 'Non si approva';
      return `${v}: ${scadenze.join(', ')}. Chiedi di caricare il documento aggiornato con la sua scadenza.`;
    }
  }
  if (azione === 'reactivate' && p.approval_status === 'suspended' && presente(p.approved_by)) {
    // R04-003 — Il mezzo dichiarato chiede la polizza (scooter, auto) e la polizza non c'è, è scaduta o non ha
    // la data: non torna in servizio. Prima la polizza scaduta lo fermava solo con tutti gli altri documenti
    // caricati, quella mancante mai. La bici e il mezzo non dichiarato restano come prima.
    const polizzaChiesta = documentiDelMezzo.some((d) => d.colonna === 'rider_insurance_url');
    if (presente(p.rider_vehicle_type) && polizzaChiesta) {
      if (!presente(p.rider_insurance_url)) {
        return 'Non si riattiva: manca la polizza RC, che il mezzo dichiarato richiede. Chiedi di caricarla con la sua scadenza.';
      }
      const polizza = scadenzeNonValide(p, oggi).filter((s) => s.startsWith('polizza RC'));
      if (polizza.length > 0) {
        return `Non si riattiva: ${polizza.join(', ')}. Chiedi di caricare il documento aggiornato con la sua scadenza.`;
      }
    }
    return null;
  }

  const verbo = azione === 'reactivate' ? 'Non si riattiva' : 'Non si approva';
  const prima = azione === 'reactivate' ? 'prima di riattivare' : 'prima di approvare';

  if (p.role === 'seller') {
    if (!presente(p.business_vat_number)) {
      return `${verbo}: il negozio non ha la partita IVA. Fatti mandare la partita IVA dal negoziante e falla inserire ${prima}.`;
    }
    if (!partitaIvaValida(p.business_vat_number)) {
      return `${verbo}: la partita IVA del negozio non è valida (servono 11 cifre con il carattere di controllo giusto). Falla correggere ${prima}.`;
    }
    /**
     * 25/11/2026 — CHI FIRMA, PRIMA DI APPROVARE. Il modulo di /sell adesso chiede solo il minimo
     * per riconoscere l'attività (Nicola: «lascia il minimo indispensabile»), e la data di nascita
     * non la pretende più all'invio. Senza questo freno lo staff approvava un negozio senza sapere
     * chi firma, e un quindicenne passava con la sola spunta «ho almeno 18 anni»: la data vuota non
     * fa scattare il controllo dei minorenni della rotta né il vincolo del database (migrazione 156).
     * I dati il negoziante li scrive subito dopo l'invio, nella pagina «Richiesta in valutazione»
     * di /sell (components/seller/DatiDelTitolare, PATCH /api/seller/titolare, col controllo dei 18 anni).
     */
    const mancaDelTitolare = DATI_DI_CHI_FIRMA.filter(([c]) => !presente(p[c])).map(([, nome]) => nome);
    if (mancaDelTitolare.length > 0) {
      // Secondo collaudo: un negozio sospeso non apre /sell né la rotta del titolare, quindi da solo
      // non li può scrivere. Il messaggio non lo manda in un posto che per lui è chiuso.
      return azione === 'reactivate'
        ? `${verbo}: mancano i dati del titolare (${mancaDelTitolare.join(', ')}). Da sospeso il negozio non li può scrivere: chiedili al negoziante e falli inserire ${prima}.`
        : `${verbo}: mancano i dati del titolare (${mancaDelTitolare.join(', ')}). Il negoziante li scrive su /sell, sotto «Richiesta in valutazione», ${prima}.`;
    }
    /**
     * 07/12/2026 — NOME E POSIZIONE, PRIMA DI APPROVARE. Dal 7/12 il negozio si iscrive con le sole spunte
     * (Nicola: «solo con email e password»), quindi può arrivare qui senza nome e senza posizione. Il collaudo
     * l'ha approvato così: i suoi prodotti andavano in vetrina e nessuna pagina del negozio (la vista pubblica
     * dei negozi vuole il nome, migrazione 709), e senza posizione la cassa non misura la distanza.
     */
    const scheda = cosaMancaInDettaglio(p);
    const mancaScheda = [scheda.nome && 'il nome del negozio', scheda.posizione && 'la posizione (indirizzo e punto sulla mappa)'].filter(
      (v): v is string => !!v,
    );
    if (mancaScheda.length > 0) {
      return azione === 'reactivate'
        ? `${verbo}: manca ${inUnaFrase(mancaScheda)}. Da sospeso il negozio non li può scrivere: chiedili al negoziante e falli inserire ${prima}.`
        : `${verbo}: manca ${inUnaFrase(mancaScheda)}. Senza, i clienti vedrebbero i prodotti ma non il negozio. Il negoziante li scrive su /sell con «Modifica la richiesta», ${prima}.`;
    }
  }

  const richiesti = p.role === 'rider' ? documentiDelMezzo : DOCUMENTI_OBBLIGATORI[p.role];
  const mancanti = richiesti.filter((d) => !presente(p[d.colonna])).map((d) => d.nome);
  if (mancanti.length > 0) {
    return `${verbo}: mancano i documenti obbligatori (${mancanti.join(', ')}). Chiedi di caricarli ${prima}.`;
  }
  return null;
}
