import { createHash } from 'node:crypto';
import type { getAdminSupabase } from '@/lib/supabase/server';
import { getStripe, isStripeConfigured } from '@/lib/stripe/client';
import { logger } from '@/lib/logger';
import { getKycProvider } from '@/lib/kyc/providers';
import { fermaInContanti } from '@/lib/agenzia/abbonamento-contanti';
import { AZIONE_CONTO_STRIPE_DA_CHIUDERE } from '@/lib/privacy/potature-ritenzione';
import { tabellaNonAncoraCreata } from '@/lib/digitalizzazione/tabella-mancante';

type Admin = ReturnType<typeof getAdminSupabase>;

/**
 * Cancellare un account: una pipeline sola, per tutte le strade.
 *
 * Il difetto (#178). Le cancellazioni erano due, scritte in due file diversi, e
 * facevano cose diverse:
 *
 *   · quella del cron (richiesta dalla persona, dopo i 30 giorni) anonimizzava
 *     il profilo, i dati di verifica identità, il testo libero, cancellava i
 *     file dallo storage e toglieva l'iscrizione alla newsletter;
 *   · quella dell'amministratore anonimizzava il profilo e basta. Carta
 *     d'identità e selfie restavano nello storage, le recensioni col nome
 *     dentro restavano, la newsletter continuava ad arrivare.
 *
 * Due strade per la stessa promessa — «i tuoi dati vengono cancellati» — e una
 * delle due non la manteneva. Chi la sceglie non lo decide la persona: dipende
 * da chi preme il pulsante.
 *
 * Ora la pipeline è questa, e la chiamano tutte e due.
 */

/** Campi di vetrina e anagrafica: si azzerano sempre. */
export const CAMPI_PROFILO_DA_AZZERARE = {
  full_name: null,
  phone: null,
  address: null,
  city: null,
  zip: null,
  public_avatar_url: null,
  store_name: null,
  store_address: null,
  store_phone: null,
  store_lat: null,
  store_lng: null,
  store_logo: null,
  store_media: null,
  store_description: null,
  is_approved: false,
  role: 'buyer',
} as const;

/** Dati di verifica identità e pagamento: si azzerano sempre, anche nel ripiego. */
export const CAMPI_KYC_DA_AZZERARE = {
  legal_first_name: null,
  legal_last_name: null,
  legal_fiscal_code: null,
  legal_birth_date: null,
  legal_residence_addr: null,
  legal_residence_city: null,
  legal_residence_zip: null,
  business_legal_name: null,
  business_vat_number: null,
  business_address: null,
  business_city: null,
  business_zip: null,
  business_pec: null,
  business_sdi: null,
  billing_iban: null,
  billing_card_last4: null,
  approval_status: 'rejected',
  kyc_id_doc_front_url: null,
  kyc_id_doc_back_url: null,
  kyc_selfie_url: null,
  rider_license_url: null,
  rider_insurance_url: null,
  rider_haccp_url: null,
  // 5/11/2026 — La verifica d'identità (app/api/kyc/start-check) adesso scrive davvero
  // questi tre campi: l'identificativo del controllo presso il fornitore, il suo esito e
  // quando. Restavano sul profilo dopo la cancellazione.
  kyc_provider_check_id: null,
  kyc_provider_status: null,
  kyc_provider_checked_at: null,
} as const;

/**
 * Secchi dello storage che possono contenere file personali.
 *
 * 27/8/2026 (R057) — «reviews» mancava, ed era il peggiore dei tre.
 * Gli altri due sono secchi privati: il file resta lì ma nessuno lo raggiunge
 * dal web. Quello delle recensioni è PUBBLICO (migrations/039), quindi la foto
 * caricata insieme alla recensione è visibile a chiunque ne conosca
 * l'indirizzo. Dopo «cancella account» il commento spariva e la fotografia
 * restava online per sempre: l'unico dato ancora visibile dall'esterno era
 * proprio quello che sopravviveva alla cancellazione.
 *
 * 3/12/2026 (ondata 3) — «returns», le foto dei resi nel magazzino chiuso.
 * Da oggi la foto del pacco rotto va in `returns/<cliente>/<ordine>/`
 * (lib/storage/foto-del-reso.ts). Il magazzino e' chiuso, ma la foto con
 * l'etichetta e l'indirizzo e' un dato della persona: alla cancellazione si
 * svuota tutta la sua cartella, come negli altri tre. Se il magazzino nel
 * deposito non c'e', non ha file da togliere e la cancellazione va avanti.
 * Le foto vecchie in `products/<cliente>/returns/…` le toglie ancora
 * CARTELLE_PERSONALI_NEI_SECCHI_PUBBLICI.
 */
export const SECCHI_CON_FILE_PERSONALI = ['kyc-docs', 'cod-proof', 'reviews', 'returns'] as const;

/**
 * Cartelle personali DENTRO un secchio pubblico che tiene anche altro.
 *
 * 15/11/2026 (R26-001) — LE FOTO DEI RESI RESTAVANO ONLINE DOPO LA CANCELLAZIONE.
 * Il modulo del reso le caricava nel secchio di serie, `products`, che è
 * PUBBLICO: `products/<cliente>/returns/<ordine>/<foto>`. Nella foto del pacco
 * arrivato rotto c'è spesso l'etichetta con nome e indirizzo. `products` non
 * era in nessun elenco, quindi dopo «cancella account» la foto restava
 * raggiungibile da chi aveva l'indirizzo, per sempre. Qui si svuota la sola
 * cartella dei resi di quella persona, a qualunque profondità.
 *
 * 28/11/2026 (onda3 R17-005) — NON SOLO I RESI: TUTTA LA CARTELLA DELLA PERSONA.
 * Le regole dello storage (lib/storage/regole-secchi.ts, migrazioni 114 e 119)
 * fanno caricare OGNI file nella cartella `<utente>/` di chi carica, anche nei
 * secchi pubblici: in `products` il logo, la copertina e le foto della vetrina,
 * le immagini del sito del negozio, le foto dei prodotti, l'avatar, le foto dei
 * resi; in `stories` le storie del negozio. Si svuotava solo `returns`: il
 * fornaio che cancellava l'account lasciava online il logo con la sua faccia e
 * le foto del banco, all'indirizzo pubblico del secchio. Adesso si svuota tutta
 * la cartella della persona (`cartella: ''`) in tutti e due i secchi pubblici;
 * la cartella `home/` dello staff e quelle degli altri non si toccano. Una prova
 * confronta questo elenco con le regole dei magazzini: un magazzino nuovo con
 * la cartella per persona che resta fuori la fa diventare rossa.
 *
 * Restano qui e non in SECCHI_CON_FILE_PERSONALI perché quei secchi l'app non li
 * svuota mai interi: è la regola che la copia notturna usa per accorgersi di una
 * cancellazione di massa (scripts/backup-db.sh, SECCHI_SVUOTATI_DALL_APP).
 */
export const CARTELLE_PERSONALI_NEI_SECCHI_PUBBLICI: ReadonlyArray<{ secchio: string; cartella: string }> = [
  { secchio: 'products', cartella: '' },
  { secchio: 'stories', cartella: '' },
];

/**
 * L'ELENCO UNICO delle tabelle che tengono dati personali, e di cosa si azzera
 * in ognuna quando una persona chiede di essere cancellata.
 *
 * 3/9/2026 — IL BUONO REGALO NON ERA IN NESSUN ELENCO.
 *
 * Chi compra un buono regalo scrive nome, indirizzo email e un messaggio del
 * DESTINATARIO: una persona che non si e' mai iscritta, non ha mai letto la
 * nostra informativa e non sa nemmeno che il suo indirizzo e' da noi. Le
 * tabelle da ripulire erano elencate a mano, una riga di codice per ognuna,
 * quindi ogni tabella nata dopo nasceva fuori dall'elenco. `gift_cards` non
 * c'era: cancellato Marco che aveva comprato il regalo, restavano «Chiara
 * Rossi», la sua email e la frase «Buon compleanno, ti aspetto da Pane
 * Quotidiano!», senza piu' nemmeno il legame con chi le aveva scritte.
 *
 * Adesso l'elenco e' un dato: si legge, si percorre e una prova lo esegue
 * tutto. Una tabella nuova si aggiunge QUI, in un posto solo, e se la si
 * dimentica la dimenticanza si vede.
 *
 * `sopravvive` e' il campo che conta, ed e' quello facile da sbagliare: dice
 * se la riga RESTA quando l'utente viene cancellato (chiave esterna ON DELETE
 * SET NULL) invece di sparire insieme a lui (ON DELETE CASCADE). Le righe che
 * sopravvivono vanno ripulite PRIMA della cancellazione: dopo, la colonna che
 * le legava alla persona vale NULL e non le ritrova piu' nessuno.
 *
 * 3/9/2026, LO STESSO GIORNO — MANCAVA `orders`, E MANCAVA IL DATO PEGGIORE.
 *
 * L'elenco era nato dai buoni regalo e aveva raccolto le tabelle di testo
 * libero. Nessuno lo aveva confrontato con l'elenco vero: quali tabelle
 * tengono dati personali E sopravvivono all'utente. Il confronto, fatto sullo
 * schema ricostruito dalle migrazioni, ha trovato due bugie: `orders` non
 * c'era per niente (nome, cellulare, indirizzo, coordinate della porta e note
 * per il fattorino restavano in chiaro) e `returns` era segnata come se
 * sparisse con l'utente, mentre migrations/122 l'aveva cambiata apposta in
 * SET NULL.
 *
 * La regola per chi aggiunge una tabella domani: prima si guarda la chiave
 * esterna vera, poi si scrive `sopravvive`. Se il campo dice il falso, la
 * riparazione parte gia' storta.
 */
export type TabellaConDatiPersonali = {
  /** La tabella. */
  tabella: string;
  /** La colonna che lega la riga alla persona. */
  colonna: string;
  /** I campi da azzerare, col valore che devono prendere. */
  azzera: Record<string, unknown>;
  /** La riga resta in vita dopo la cancellazione dell'utente (SET NULL)? */
  sopravvive: boolean;
  /** Cosa si perde se questa riga non viene ripulita. Serve a chi legge. */
  perche: string;
};

export const TABELLE_CON_DATI_PERSONALI: readonly TabellaConDatiPersonali[] = [
  {
    tabella: 'reviews',
    colonna: 'user_id',
    azzera: { comment: null, photo_urls: [] },
    // migrations/001: reviews.user_id -> auth.users ON DELETE SET NULL.
    sopravvive: true,
    perche: 'la recensione resta in vetrina, col testo e le foto di chi se n\'e\' andato',
  },
  {
    tabella: 'store_reviews',
    colonna: 'user_id',
    azzera: { comment: null, photo_urls: [] },
    // migrations/014: ON DELETE CASCADE, la riga se ne va con l'utente.
    sopravvive: false,
    perche: 'testo e foto della recensione al negozio',
  },
  {
    tabella: 'rider_reviews',
    colonna: 'user_id',
    // Questa tabella non ha la colonna delle foto (nasce in migrations/014 e
    // nessuna migrazione gliela aggiunge): chiederne l'azzeramento farebbe
    // respingere tutto l'aggiornamento e resterebbe anche il commento.
    azzera: { comment: null },
    sopravvive: false,
    perche: 'il giudizio scritto al fattorino',
  },
  {
    tabella: 'returns',
    colonna: 'buyer_id',
    // 15/11/2026 (R26-001) — Si staccano anche le foto: la riga resta e il
    // negozio continuava a vederle attaccate al reso ormai anonimo, ed e' proprio
    // la foto (l'etichetta col nome sul pacco) che rende la persona di nuovo
    // riconoscibile. I file li toglie `cancellaFilePersonali`.
    azzera: { notes: null, photo_urls: [] },
    // migrations/122 (#179) ha cambiato apposta questa chiave da CASCADE a
    // ON DELETE SET NULL: «un reso e' una pratica con dei soldi dentro, la
    // riga resta, anonima». Qui era rimasto scritto il contrario. Verificato
    // sullo schema ricostruito dalle migrazioni: returns.buyer_id -> SET NULL.
    sopravvive: true,
    perche: 'le note scritte a mano e le foto allegate a una richiesta di reso',
  },
  {
    tabella: 'messages',
    colonna: 'sender_id',
    azzera: { body: '[messaggio rimosso]' },
    sopravvive: false,
    perche: 'i messaggi in chat col negozio',
  },
  {
    tabella: 'contact_messages',
    colonna: 'user_id',
    azzera: { name: '[eliminato]', email: '[eliminato]', message: '[rimosso]' },
    // migrations/028: contact_messages.user_id -> profiles ON DELETE SET NULL.
    // La riga sopravvive: se non la si ripulisce prima, nome, email e testo
    // restano in chiaro e senza piu' un proprietario a cui ricondurli.
    sopravvive: true,
    perche: 'nome, email e testo scritti dal modulo dei contatti',
  },
  {
    tabella: 'gift_cards',
    colonna: 'buyer_id',
    // Si azzerano SOLO i dati del destinatario: la riga resta e il credito
    // resta spendibile, perche' quei soldi sono stati pagati e la persona che
    // ha ricevuto il regalo non c'entra niente con chi cancella l'account.
    azzera: { recipient_name: null, recipient_email: null, message: null },
    // migrations/030: gift_cards.buyer_id -> profiles ON DELETE SET NULL.
    sopravvive: true,
    perche: 'nome, email e messaggio del destinatario, che non e\' nemmeno nostro cliente',
  },
  {
    // La stessa riga, vista dall'altra parte. Se il destinatario si iscrive e
    // riscatta il buono diventa lui `redeemed_by`, e il giorno che chiede di
    // essere cancellato il suo nome e la sua email restano scritti nella riga
    // del regalo: la ripulisce solo chi lo ha comprato. Il credito ormai è nel
    // suo portafoglio, quei tre campi non servono più a niente.
    tabella: 'gift_cards',
    colonna: 'redeemed_by',
    azzera: { recipient_name: null, recipient_email: null, message: null },
    sopravvive: true,
    perche: 'nome, email e messaggio di chi ha riscattato il regalo e poi ha chiesto di sparire',
  },
  {
    // 28/11/2026 (R08-012) — Il buono regalo non ancora pagato: la cassa scrive qui nome, email e
    // messaggio del destinatario invece di mandarli a Stripe (migrazione 999j). La chiave è
    // gift_card_in_attesa.buyer_id -> auth.users ON DELETE CASCADE: la riga se ne va con chi compra.
    // Si ripulisce lo stesso prima, come le altre.
    tabella: 'gift_card_in_attesa',
    colonna: 'buyer_id',
    azzera: { recipient_name: null, recipient_email: null, message: null },
    sopravvive: false,
    perche: 'nome, email e messaggio del destinatario di un buono regalo non ancora pagato',
  },
  {
    /*
     * 3/9/2026 — L'INDIRIZZO DI CASA RESTAVA SCRITTO DENTRO GLI ORDINI.
     *
     * `orders` non e' mai stata in questo elenco perche' e' sempre stata
     * considerata «un dato contabile». Lo e', ma solo per una parte delle sue
     * colonne. Le altre sono il nome, il cellulare, la via col numero civico,
     * le coordinate della porta di casa e le note per il fattorino — «citofono
     * Rossi, secondo piano». Cancellato l'account restavano tutte in chiaro, e
     * `user_id` diventava NULL (SET NULL, verificato sullo schema ricostruito
     * dalle migrazioni): sopravvivevano nella forma peggiore, cioe' senza piu'
     * il filo che le riportava alla persona. Irrintracciabili anche volendo.
     *
     * LA RIGA NON SI CANCELLA. Un ordine e' una scrittura contabile e va
     * tenuto dieci anni (art. 2220 c.c.), e al negozio serve lo storico del
     * venduto. Ma l'obbligo riguarda l'operazione — quando, quanto, che cosa,
     * da quale negozio — non il numero di telefono e la geolocalizzazione
     * dell'abitazione: tenere anche quelli e' eccedente rispetto alla
     * finalita' dichiarata (art. 5.1.c GDPR).
     *
     * COSA SI AZZERA, E PERCHE' OGNUNO:
     *  · delivery_full_name — nome e cognome: e' la persona, punto.
     *  · delivery_phone     — il cellulare: e' l'aggancio con cui si ritrova
     *      qualcuno ovunque. Serviva al fattorino per citofonare quel giorno;
     *      a consegna avvenuta non serve piu' a niente e a nessuno.
     *  · delivery_address   — via e numero civico: dove abita.
     *  · delivery_zip       — il CAP e' il quartiere. Da solo dice poco, ma
     *      sugli ordini vecchi non lo legge nessuno (le zone del fattorino
     *      guardano gli ordini vivi): tenerlo sarebbe conservare «non si sa mai».
     *  · delivery_notes     — testo libero, il campo peggiore: «citofono
     *      Rossi», «lascia dalla vicina del secondo piano». Ci finiscono
     *      dentro cognomi di terzi e le abitudini di casa.
     *  · delivery_lat / delivery_lng — le coordinate della porta: il dato piu'
     *      preciso che abbiamo, e resta esatto anche quando l'indirizzo
     *      scritto e' sbagliato.
     *
     * COSA RESTA, E PERCHE': numero d'ordine, data, importi, stato, negozio, i
     * prodotti comprati e `delivery_city`. La citta' e' Piacenza per tutti e
     * non identifica nessuno — e' il ragionamento gia' scritto in
     * migrations/142 — e serve ai conti del negozio e alle statistiche di zona.
     * Quello che resta e' scritto anche nelle impostazioni, dove la persona
     * legge cosa succede: quella frase e questo elenco devono dire la stessa
     * cosa (app/profile/settings/page.tsx).
     *
     * ⚠️ QUI NON VANNO le colonne delle prove di consegna
     * (`COLONNE_DELLE_PROVE_DI_CONSEGNA`: le foto, la firma per ricevuta e la firma
     * della consegna). Sono l'unico filo che porta ai
     * file nello storage, e le azzera `cancellaProveDiConsegna` DOPO aver
     * tolto i file. Azzerarle qui — che gira prima — vorrebbe dire lasciare la
     * fotografia dell'ingresso di casa nello storage per sempre (R058).
     */
    tabella: 'orders',
    colonna: 'user_id',
    azzera: {
      delivery_full_name: null,
      delivery_phone: null,
      delivery_address: null,
      delivery_zip: null,
      delivery_notes: null,
      delivery_lat: null,
      delivery_lng: null,
    },
    sopravvive: true,
    perche: 'nome, cellulare, indirizzo di casa, coordinate della porta e note per il fattorino',
  },
  {
    // 27/11/2026 (R08-013) — Le segnalazioni di contenuti (DSA). migrations/126:
    // segnalazioni.segnalante_id -> auth.users ON DELETE SET NULL: la riga resta (serve a dire cosa
    // è stato segnalato e com'è finita), e restavano con lei l'email di contatto e il testo scritto
    // da chi se n'è andato. Si azzerano gli stessi due campi che la potatura toglie dopo la decisione
    // (lib/privacy/potature-ritenzione.ts): tipo, oggetto, motivo ed esito restano.
    tabella: 'segnalazioni',
    colonna: 'segnalante_id',
    azzera: { email_contatto: null, dettaglio: null },
    sopravvive: true,
    perche: 'l\'email di contatto e il testo delle segnalazioni fatte dall\'account',
  },
  {
    // 26/11/2026 — Gli agenti entrati dal link d'invito (migrations/865). La chiave è
    // agenti.user_id -> auth.users ON DELETE CASCADE: la riga se ne va con la persona.
    // Si ripulisce lo stesso prima, come le altre: l'email non resta neanche un istante.
    // Solo l'email: `attivo` non si tocca, così se la cancellazione si ferma a metà l'agente non perde
    // l'accesso (terzo collaudo del 26/11). La pagina dell'agente legge l'email dall'account, non da qui.
    tabella: 'agenti',
    colonna: 'user_id',
    azzera: { email: '[eliminato]' },
    sopravvive: false,
    perche: 'l\'email con cui la persona si è iscritta come agente',
  },
  {
    // 4/12/2026 — Le note del negozio su un suo cliente (migrations/999zq, le dodici voci europee).
    // note_sui_clienti.cliente_id -> auth.users ON DELETE CASCADE: la riga se ne va con la persona.
    // Si svuota lo stesso prima, come gli agenti: il testo su una persona non resta neanche un istante.
    // Finché la migrazione non è applicata la tabella non c'è: la pulizia non riesce, lo si annota, e
    // non ferma niente (sopravvive: false).
    tabella: 'note_sui_clienti',
    colonna: 'cliente_id',
    azzera: { nota: '' },
    sopravvive: false,
    perche: 'quello che un negozio ha scritto su questa persona come sua cliente',
  },
  // 4/12/2026 — Gli inviti nel pannello di un negozio (migrations/999zq, collaboratori_del_negozio) NON
  // stanno in questo elenco. Quelli accettati hanno la persona collegata (collaboratore_id -> auth.users
  // ON DELETE CASCADE) e se ne vanno con lei. Quelli mai accettati hanno solo l'email, e la cascata non li
  // trova: li toglie `togliGliInvitiNonAccettati`, cercandoli per email. Un segnaposto qui al posto
  // dell'email non andava: la tabella vuole un'email sola per negozio, e due righe dello stesso negozio
  // col segnaposto si scontrano.
];

/**
 * Cancella i file dell'utente dallo storage.
 *
 * Azzerare la colonna che punta al file NON cancella il file: le carte
 * d'identità e i selfie restavano nello storage per sempre.
 */
export async function cancellaFilePersonali(
  admin: Admin,
  userId: string,
  // 29/11/2026 — Il giro dei 6 mesi dell'archivio toglie la PERSONA e tiene il LAVORO: svuota solo i
  // documenti d'identità (`kyc-docs`), non il logo e le foto della vetrina in `products`, che sono il
  // lavoro del negozio. Senza opzione, come prima: tutti i secchi.
  opzioni: { soloSecchi?: readonly string[] } = {},
): Promise<{ rimossi: number; errori: string[] }> {
  let rimossi = 0;
  const errori: string[] = [];

  const tutte = [
    ...SECCHI_CON_FILE_PERSONALI.map((secchio) => ({ secchio, cartella: userId })),
    ...CARTELLE_PERSONALI_NEI_SECCHI_PUBBLICI.map(({ secchio, cartella }) => ({
      secchio,
      cartella: cartella ? `${userId}/${cartella}` : userId,
    })),
  ];
  const cartelle = opzioni.soloSecchi ? tutte.filter((c) => opzioni.soloSecchi!.includes(c.secchio)) : tutte;

  for (const { secchio, cartella } of cartelle) {
    try {
      // Quello che si e' letto si toglie comunque; l'errore resta dichiarato.
      const percorsi = await fileDellaCartella(admin, secchio, cartella, errori);

      for (let i = 0; i < percorsi.length; i += FILE_PER_PAGINA) {
        const gruppo = percorsi.slice(i, i + FILE_PER_PAGINA);
        const { error: errRimozione } = await admin.storage.from(secchio).remove(gruppo);
        if (errRimozione) errori.push(`${secchio}: ${errRimozione.message}`);
        else rimossi += gruppo.length;
      }
    } catch (e) {
      errori.push(`${secchio}: ${e instanceof Error ? e.message : 'errore'}`);
    }
  }
  return { rimossi, errori };
}

/**
 * Tutti i FILE sotto una cartella, a qualunque profondità.
 *
 * 15/11/2026 (R26-001) — Prima si scendeva di un livello solo. La foto di un
 * reso sta più in basso (`<utente>/returns/<ordine>/<foto>`): la cartella
 * `<ordine>` finiva nell'elenco da togliere come se fosse un file, lo storage
 * non dava errore, il conto diceva «rimossi: 1» e la foto restava. Adesso si
 * scende finché ci sono cartelle, e nell'elenco entrano solo file veri.
 *
 * 1/11/2026 — L'errore di un elenco non si butta via: se una sottocartella non
 * si legge, resta piena, e il conto non deve dire «rimossi» lo stesso.
 */
async function fileDellaCartella(
  admin: Admin,
  secchio: string,
  cartella: string,
  errori: string[],
): Promise<string[]> {
  const elenco = await elencaCartella(admin, secchio, cartella);
  if (elenco.errore) errori.push(`${secchio}: ${elenco.errore}`);
  const percorsi: string[] = [];
  for (const voce of elenco.voci) {
    if (!voce.name) continue;
    const percorso = `${cartella}/${voce.name}`;
    if (voce.id === null) percorsi.push(...(await fileDellaCartella(admin, secchio, percorso, errori)));
    else percorsi.push(percorso);
  }
  return percorsi;
}

/** Quante voci chiede ogni pagina dell'elenco dello storage (e quanti file per rimozione). */
const FILE_PER_PAGINA = 1000;
/**
 * Il tetto di sicurezza delle pagine per cartella: 50 pagine = 50.000 file.
 * Oltre, l'elenco si ferma e lo dice come errore, invece di girare per sempre.
 */
export const TETTO_PAGINE_PER_CARTELLA = 50;

/**
 * 1/11/2026 — L'elenco INTERO di una cartella, pagina per pagina.
 *
 * Prima si chiedeva una pagina sola da 1000: oltre i 1000 file di una persona
 * il resto restava nello storage, e nessuno lo sapeva. Si va avanti finche' la
 * pagina torna piena; se si arriva al tetto senza una pagina corta, l'elenco
 * non e' completo e si dichiara errore. Le voci lette fin li' tornano lo stesso:
 * sono file di questa persona, e toglierli non e' mai un danno.
 */
async function elencaCartella(
  admin: Admin,
  secchio: string,
  cartella: string,
): Promise<{ voci: Array<{ name: string; id: string | null }>; errore?: string }> {
  const voci: Array<{ name: string; id: string | null }> = [];
  for (let pagina = 0; pagina < TETTO_PAGINE_PER_CARTELLA; pagina += 1) {
    const { data, error } = await admin.storage.from(secchio).list(cartella, {
      limit: FILE_PER_PAGINA,
      offset: pagina * FILE_PER_PAGINA,
      sortBy: { column: 'name', order: 'asc' },
    });
    // 28/11/2026 (onda3 R17-005) — Un magazzino che nel progetto non c'è (per esempio `stories` se la
    // migrazione 035 non fosse applicata) non ha file da togliere: non è un guasto che ferma la
    // cancellazione di tutti. Ogni altro errore resta un errore.
    if (error && pagina === 0 && /bucket not found/i.test(String(error.message ?? ''))) {
      logger.warn('[cancellazione] magazzino assente: niente da togliere', { secchio });
      return { voci };
    }
    if (error) return { voci, errore: `elenco di ${cartella} non letto: ${error.message}` };
    const lette = data ?? [];
    voci.push(...lette.map((v) => ({ name: v.name, id: v.id ?? null })));
    if (lette.length < FILE_PER_PAGINA) return { voci };
  }
  return {
    voci,
    errore: `elenco di ${cartella} oltre ${TETTO_PAGINE_PER_CARTELLA * FILE_PER_PAGINA} file: non tutto letto`,
  };
}

/**
 * Toglie le prove di consegna degli ordini di questa persona.
 *
 * 27/8/2026 (R058) — LA FOTO DI CASA SUA STAVA NELLA CARTELLA DI UN ALTRO.
 *
 * Alla consegna in contanti il fattorino carica due fotografie — i contanti e
 * «il pacco lasciato», cioe' quasi sempre l'ingresso dell'abitazione — piu' la
 * firma per ricevuta. Vanno nel secchio `cod-proof`, nella cartella del
 * FATTORINO: `<fattorino>/<ordine>/…`.
 *
 * `cancellaFilePersonali` elenca la cartella della persona che sta cancellando
 * l'account, e in `cod-proof/<cliente>` non c'e' mai stato niente. Cosi' la
 * fotografia della porta di casa di chi se n'e' andato restava li' per sempre,
 * in una cartella intestata a qualcun altro: il posto dove nessuno l'avrebbe
 * mai cercata.
 *
 * Qui si parte dai suoi ordini, che e' l'unico filo che porta a quei file.
 * Prima si tolgono i file, poi si azzerano le colonne: al peggio resta una
 * colonna che punta al vuoto, mai una riga che promette una prova sparita.
 *
 * 28/11/2026 (onda3 R17-004) — LE COLONNE SONO QUATTRO, NON TRE. `delivery_signature_url`
 * (migrations/024) oggi non la scrive nessuno, ma un file scritto lì restava in cod-proof dopo la
 * cancellazione dell'account. È lo stesso elenco del passo degli orfani (COLONNE_PROVE in
 * lib/privacy/potature-ritenzione.ts) e della scadenza dei 90 giorni (`foto_consegna_da_cancellare`,
 * migrazione 999zd): una prova li confronta.
 */
export const COLONNE_DELLE_PROVE_DI_CONSEGNA = [
  'cash_photo_url',
  'delivery_photo_url',
  'cash_signature_url',
  'delivery_signature_url',
] as const;

type ColonnaProva = (typeof COLONNE_DELLE_PROVE_DI_CONSEGNA)[number];

export async function cancellaProveDiConsegna(
  admin: Admin,
  userId: string,
): Promise<{ rimossi: number; errori: string[] }> {
  const errori: string[] = [];
  let rimossi = 0;
  try {
    const { data: ordini, error } = await admin
      .from('orders')
      .select(['id', ...COLONNE_DELLE_PROVE_DI_CONSEGNA].join(', '))
      .eq('user_id', userId);
    if (error) return { rimossi: 0, errori: [`orders: ${error.message}`] };

    for (const ordine of (ordini ?? []) as unknown as Array<{ id: string } & Partial<Record<ColonnaProva, string | null>>>) {
      const percorsi = COLONNE_DELLE_PROVE_DI_CONSEGNA.map((c) => ordine[c])
        .filter((p): p is string => typeof p === 'string' && p.length > 0);
      if (percorsi.length === 0) continue;

      const { error: errRimozione } = await admin.storage.from('cod-proof').remove(percorsi);
      if (errRimozione) {
        errori.push(`cod-proof: ${errRimozione.message}`);
        continue;
      }
      rimossi += percorsi.length;
      await admin
        .from('orders')
        .update(Object.fromEntries(COLONNE_DELLE_PROVE_DI_CONSEGNA.map((c) => [c, null])) as Record<ColonnaProva, null>)
        .eq('id', ordine.id);
    }
  } catch (e) {
    errori.push(`prove di consegna: ${e instanceof Error ? e.message : 'errore'}`);
  }
  return { rimossi, errori };
}

/**
 * La stessa scrittura su tabelle diverse, scelte a runtime.
 *
 * I tipi generati del database pretendono il nome della tabella scritto come
 * letterale (`from('reviews')`), perché è da lì che ricavano le colonne. Qui
 * la tabella arriva dall'elenco, quindi il nome è una stringa e basta: questa
 * è la forma minima che serve — scrivi questi campi dove questa colonna vale
 * l'identificativo della persona — e la usa solo questo file.
 */
type ScritturaPerNome = {
  from(tabella: string): {
    update(valori: Record<string, unknown>): {
      eq(colonna: string, valore: string): PromiseLike<{ error: { message: string } | null }>;
    };
  };
};

function scritturaPerNome(admin: Admin): ScritturaPerNome {
  return admin as unknown as ScritturaPerNome;
}

/**
 * Anonimizza il testo libero scritto dalla persona (recensioni, note, chat) e
 * i dati di terzi che ha lasciato da noi (il destinatario di un buono regalo).
 *
 * Non decide più niente da sé: percorre `TABELLE_CON_DATI_PERSONALI`, che è
 * l'unico elenco. Prima le tabelle erano scritte qui una per una, ed è così
 * che i buoni regalo sono rimasti fuori per un anno.
 *
 * 27/8/2026 (R057) — le recensioni perdevano il commento e tenevano le foto.
 * Azzerare `comment` e lasciare `photo_urls` vuol dire lasciare in vetrina
 * l'unica parte della recensione che si vede anche senza account. Le foto si
 * staccano qui e i file si cancellano in `cancellaFilePersonali`: la colonna
 * senza il file è una riga che punta al vuoto, il file senza la colonna è una
 * fotografia che nessuno sa più di avere.
 *
 * `rider_reviews` non ha la colonna delle foto (nasce in migrations/014 e
 * nessuna migrazione gliela aggiunge): chiederne l'azzeramento farebbe
 * respingere tutto l'aggiornamento e resterebbe anche il commento.
 *
 * 3/9/2026 — E SE UNA PULIZIA NON RIESCE, ADESSO SI SA.
 *
 * Prima queste scritture partivano tutte insieme e nessuno guardava la
 * risposta: il database poteva rifiutarne una — una colonna che non esiste, un
 * guardiano che blocca la scrittura — e la cancellazione tirava dritto fino a
 * chiudere l'account. Da quel momento quei dati non si ritrovano piu': la
 * colonna che li legava alla persona vale NULL. Un errore ingoiato, sul passo
 * che non si puo' rifare. Adesso ogni tabella risponde per se', l'errore
 * finisce nei log con il suo nome, e chi chiama decide che farne.
 */
export type PuliziaNonRiuscita = {
  tabella: string;
  colonna: string;
  /** La riga resta in vita anche dopo la cancellazione dell'account? */
  sopravvive: boolean;
  errore: string;
};

export async function anonimizzaTestoLibero(admin: Admin, userId: string): Promise<PuliziaNonRiuscita[]> {
  const esiti = await Promise.all(
    TABELLE_CON_DATI_PERSONALI.map(async (t): Promise<PuliziaNonRiuscita | null> => {
      try {
        const { error } = await scritturaPerNome(admin).from(t.tabella).update(t.azzera).eq(t.colonna, userId);
        if (!error) return null;
        return { tabella: t.tabella, colonna: t.colonna, sopravvive: t.sopravvive, errore: error.message };
      } catch (e) {
        const errore = e instanceof Error ? e.message : 'errore';
        return { tabella: t.tabella, colonna: t.colonna, sopravvive: t.sopravvive, errore };
      }
    }),
  );

  const falliti = esiti.filter((e): e is PuliziaNonRiuscita => e !== null);
  for (const f of falliti) {
    logger.warn('[cancellazione] tabella non ripulita', {
      userId, tabella: f.tabella, colonna: f.colonna, sopravvive: f.sopravvive, err: f.errore,
    });
  }
  return falliti;
}

/**
 * 28/11/2026 (onda 3, CUC-R02-006) — I NOMI NEL REGISTRO DELLE AZIONI SE NE VANNO CON L'ACCOUNT.
 *
 * La moderazione scriveva nel registro (`audit_logs`, e la copia in `activity_events`) il nome della
 * persona (`metadata.name`, fino al giro 1) e scrive ancora il motivo libero dell'amministratore
 * (`metadata.reason`, «sospeso: Mario Rossi ha insultato il fornaio»). La riga resta dopo la
 * cancellazione (`target_id` è testo, non una chiave esterna), e con lei il nome: sedici account
 * cancellati erano ancora leggibili per nome nel registro. Qui si tolgono le due chiavi dalle righe
 * che riguardano questa persona; tutto il resto della riga (chi, cosa, quando, il ruolo) resta.
 *
 * Una scrittura per riga, e solo se la riga è ancora quella letta (`metadata` uguale): niente
 * scritture sopra una riga cambiata nel frattempo. Non ferma la cancellazione: la riga continua a
 * portare l'identificativo della persona anche dopo, quindi si può ripulire in qualunque momento
 * (la stessa istruzione del giro 1 per le righe vecchie). Un guasto finisce nei log col suo nome.
 */
export const CHIAVI_PERSONALI_DEL_REGISTRO = ['name', 'reason'] as const;
const REGISTRI_DELLE_AZIONI = ['audit_logs', 'activity_events'] as const;

type RigaDelRegistro = { id: string; metadata: unknown };
type ClientDelRegistro = {
  from(tabella: string): {
    select(colonne: string): {
      eq(c: string, v: string): { eq(c: string, v: string): PromiseLike<{ data: RigaDelRegistro[] | null; error: { message: string } | null }> };
    };
    update(valori: Record<string, unknown>): {
      eq(c: string, v: string): { eq(c: string, v: string): { select(colonne: string): PromiseLike<{ data: unknown[] | null; error: { message: string } | null }> } };
    };
  };
};

export async function togliINomiDalRegistro(admin: Admin, userId: string): Promise<{ ripulite: number; guasti: string[] }> {
  const db = admin as unknown as ClientDelRegistro;
  let ripulite = 0;
  const guasti: string[] = [];
  for (const tabella of REGISTRI_DELLE_AZIONI) {
    try {
      const { data, error } = await db.from(tabella).select('id, metadata').eq('target_table', 'profiles').eq('target_id', userId);
      if (error) {
        guasti.push(`${tabella}: ${error.message}`);
        continue;
      }
      for (const riga of data ?? []) {
        const m = riga.metadata;
        if (!m || typeof m !== 'object' || Array.isArray(m)) continue;
        const prima = m as Record<string, unknown>;
        if (!CHIAVI_PERSONALI_DEL_REGISTRO.some((k) => k in prima)) continue;
        const dopo = Object.fromEntries(
          Object.entries(prima).filter(([k]) => !(CHIAVI_PERSONALI_DEL_REGISTRO as readonly string[]).includes(k)),
        );
        const { data: scritte, error: errScrittura } = await db
          .from(tabella)
          .update({ metadata: dopo })
          .eq('id', riga.id)
          .eq('metadata', JSON.stringify(prima))
          .select('id');
        if (errScrittura) guasti.push(`${tabella} ${riga.id}: ${errScrittura.message}`);
        else if (scritte && scritte.length > 0) ripulite += 1;
        else guasti.push(`${tabella} ${riga.id}: la riga è cambiata nel frattempo`);
      }
    } catch (e) {
      guasti.push(`${tabella}: ${e instanceof Error ? e.message : 'errore'}`);
    }
  }
  if (guasti.length > 0) {
    logger.warn('[cancellazione] nomi e motivi non tolti dal registro delle azioni', { userId, guasti });
  }
  return { ripulite, guasti };
}

/**
 * Toglie l'iscrizione alla newsletter, che vive per indirizzo email e non per
 * profilo. L'email va letta PRIMA di cancellare l'utente: dopo non esiste più.
 *
 * 26/11/2026 (R24-015) — SE L'EMAIL NON SI LEGGE, LA NEWSLETTER NON È RIPULITA.
 * L'errore della lettura si buttava via: con la lettura caduta l'email valeva
 * null, si usciva come per un utente senza email, senza una riga nel registro,
 * e poi l'account si cancellava lasciando l'indirizzo iscritto per sempre (dopo
 * la cancellazione non c'è più niente che lo ritrovi). Adesso ogni pulizia non
 * riuscita torna a chi chiama come una riga che sopravvive: la cancellazione si
 * ferma prima del passo irreversibile (②bis), la notte è rossa e si riprova.
 */
export async function togliDallaNewsletter(admin: Admin, userId: string): Promise<PuliziaNonRiuscita | null> {
  const nonRiuscita = (errore: string): PuliziaNonRiuscita => ({
    tabella: 'newsletter_subscribers', colonna: 'email', sopravvive: true, errore,
  });
  try {
    // Il client vero ha sempre getUserById: uno senza (ridotto, finto) non può leggere l'email e si va
    // avanti come prima, ma lo si scrive. La lettura che cade davvero (errore o eccezione) ferma sotto.
    if (typeof admin.auth?.admin?.getUserById !== 'function') {
      logger.warn('[cancellazione] lettura email per la newsletter non disponibile su questo client', { userId });
      return null;
    }
    const { data: utenteAuth, error: erroreLettura } = await admin.auth.admin.getUserById(userId);
    // L'utente di accesso già cancellato (giro precedente o cancellazione parallela):
    // la newsletter è stata ripulita prima di cancellarlo, non c'è niente da togliere.
    // Stessa regola del «già chiuso» del passo ③.
    const utenteGiaTolto = !!erroreLettura && (
      (erroreLettura as { code?: string }).code === 'user_not_found' ||
      ((erroreLettura as { status?: number }).status === 404 && /^user not found$/i.test(String(erroreLettura.message ?? '').trim()))
    );
    if (utenteGiaTolto) return null;
    if (erroreLettura) {
      logger.warn('[cancellazione] lettura email per la newsletter fallita', { userId, err: erroreLettura.message });
      return nonRiuscita(`email non letta (${erroreLettura.message})`);
    }
    const emailUtente = utenteAuth?.user?.email ?? null;
    if (!emailUtente) return null;
    // L'email si legge qui una volta sola: serve anche per gli inviti mai accettati (vedi sotto).
    const inviti = await togliGliInvitiNonAccettati(admin, emailUtente, userId);
    // 27/11/2026 (R08-003) — L'INDIRIZZO È UN INDIRIZZO, NON UN MODELLO. `ilike` legge `_` e `%` come
    // jolly (e PostgREST legge `*` come `%`): chi cancellava mario_rossi@x.it disiscriveva anche
    // mario.rossi@x.it. Si confronta senza maiuscole ma lettera per lettera: `\`, `%` e `_` si
    // neutralizzano. Un indirizzo con `*` o `\` nella lista non può esserci (newsletter_subscribers_email_format,
    // migrations/109), e `*` non si può neutralizzare: lì non c'è niente da togliere.
    if (/[*\\]/.test(emailUtente)) return inviti;
    const soloQuesta = emailUtente.replace(/[%_]/g, (jolly) => `\\${jolly}`);
    const { error } = await admin.from('newsletter_subscribers').delete().ilike('email', soloQuesta);
    if (error) {
      logger.warn('[cancellazione] newsletter non ripulita', { userId, err: error.message });
      return nonRiuscita(error.message);
    }
    return inviti;
  } catch (e) {
    logger.warn('[cancellazione] lettura email per la newsletter fallita', { userId, e });
    return nonRiuscita(`email non letta (${e instanceof Error ? e.message : 'errore'})`);
  }
}

/**
 * 4/12/2026 — GLI INVITI MAI ACCETTATI (migrations/999zq, collaboratori_del_negozio).
 *
 * Un negozio invita una persona nel suo pannello scrivendo la sua email. Finché la persona non accetta,
 * la riga ha solo l'email e nessun legame col suo account: quando la persona chiede di essere cancellata,
 * la cascata del database non la trova e l'email resterebbe nel pannello del negozio per sempre. Qui la
 * si cerca per email (la tabella le tiene minuscole e senza spazi) e la si toglie.
 *
 * Finché la migrazione non è applicata la tabella non c'è: niente da togliere. Una pulizia non riuscita
 * torna a chi chiama, come quella della newsletter: dopo, con l'account già chiuso, l'email non si
 * ritroverebbe più. Secondo collaudo, 4/12 notte: prima si scriveva nel registro e basta, e il commento
 * diceva «nessuna schermata crea inviti», che non è più vero (app/seller/persone).
 */
export async function togliGliInvitiNonAccettati(admin: Admin, email: string, userId: string): Promise<PuliziaNonRiuscita | null> {
  const indirizzo = email.trim().toLowerCase();
  if (!indirizzo) return null;
  const nonRiuscita = (errore: string): PuliziaNonRiuscita => ({
    tabella: 'collaboratori_del_negozio', colonna: 'email', sopravvive: true, errore,
  });
  try {
    const { error } = await admin
      .from('collaboratori_del_negozio')
      .delete()
      .eq('email', indirizzo)
      .is('collaboratore_id', null);
    if (error && !tabellaNonAncoraCreata(error)) {
      logger.warn('[cancellazione] inviti non accettati non tolti', { userId, err: error.message });
      return nonRiuscita(error.message);
    }
    return null;
  } catch (e) {
    // Il client di Supabase non lancia sugli errori di rete: li restituisce in `error`, qui sopra. Un
    // lancio è un client ridotto o finto, senza la tabella: si annota e si va avanti, come prima.
    logger.warn('[cancellazione] inviti non accettati non tolti', { userId, e });
    return null;
  }
}

/**
 * I dati di verifica identità e di pagamento: si azzerano SUBITO.
 *
 * Sono carta d'identità, codice fiscale, IBAN. Nessuno li vede a video, quindi
 * toglierli non rompe niente per chi sta ancora usando il sito: si tolgono
 * prima, e se poi la cancellazione dell'account non riesce almeno questi non
 * sono più lì.
 */
export async function anonimizzaDatiSensibili(
  admin: Admin,
  userId: string,
  opzioni: { tieniIdDelControllo?: boolean } = {},
): Promise<{ ok: boolean; errore?: string }> {
  // R01-015 — Se la scheda presso il fornitore non si è tolta, l'id del controllo resta: è l'unico
  // filo per ritrovarla la notte dopo (vedi `togliLaSchedaDalFornitoreKyc`).
  const campi: Record<string, unknown> = { ...CAMPI_KYC_DA_AZZERARE };
  if (opzioni.tieniIdDelControllo) delete campi.kyc_provider_check_id;
  const { error } = await admin.from('profiles').update(campi).eq('id', userId);
  if (error) {
    logger.warn('[cancellazione] dati di verifica identità non tutti azzerati', { userId, err: error.message });
    return { ok: false, errore: error.message };
  }
  return { ok: true };
}

/**
 * 28/11/2026 (R01-015, onda 2) — LA SCHEDA DELLA VERIFICA D'IDENTITÀ PRESSO IL FORNITORE.
 *
 * Con Onfido acceso, la verifica apre da loro una scheda con nome, email, data di nascita, foto del
 * documento e selfie. Alla cancellazione dell'account si azzerava l'id del controllo sul profilo e la
 * scheda restava là, senza più il filo per ritrovarla. Adesso si toglie PRIMA, dall'id del controllo
 * (`kyc_provider_check_id`), come il cliente su Stripe: se non si riesce, l'id resta sul profilo, la
 * cancellazione si ferma al ②bis (riga che sopravvive) e la notte dopo si riprova.
 * I fornitori senza dati fuori da noi (prova, revisione a mano) non hanno `cancellaScheda`: niente da fare.
 */
export async function togliLaSchedaDalFornitoreKyc(admin: Admin, userId: string): Promise<PuliziaNonRiuscita | null> {
  const provider = getKycProvider();
  if (typeof provider.cancellaScheda !== 'function') return null;
  const nonRiuscita = (errore: string): PuliziaNonRiuscita => ({
    tabella: 'scheda della verifica d\'identità presso il fornitore',
    colonna: 'kyc_provider_check_id',
    sopravvive: true,
    errore,
  });
  try {
    const { data, error } = await admin.from('profiles').select('kyc_provider_check_id').eq('id', userId);
    if (error) {
      logger.error('[cancellazione] id del controllo KYC non letto', { userId, err: error.message });
      return nonRiuscita(`id del controllo non letto (${error.message})`);
    }
    const checkId = (data?.[0] as { kyc_provider_check_id?: string | null } | undefined)?.kyc_provider_check_id ?? null;
    if (!checkId) return null;
    const esito = await provider.cancellaScheda(checkId);
    if (esito === 'fallita') {
      logger.error('[cancellazione] scheda KYC presso il fornitore non tolta: si riprova', { userId, checkId });
      return nonRiuscita('scheda non tolta dal fornitore');
    }
    return null;
  } catch (e) {
    return nonRiuscita(e instanceof Error ? e.message : 'errore');
  }
}

/**
 * I dati di vetrina e anagrafica: si azzerano SOLO DOPO che l'account è
 * sparito davvero.
 *
 * 3/9/2026 — IL PROFILO SVUOTATO CON L'ACCOUNT ANCORA VIVO.
 *
 * Questo passo era il primo della catena, e l'ultimo — la cancellazione vera
 * dell'account — non riusciva mai per chi avesse almeno un ordine. Risultato:
 * Maria Rossi chiedeva di sparire, sette giorni dopo il suo profilo era vuoto
 * e il suo account funzionava ancora; per un negozio spariva il nome mentre la
 * vetrina restava online. E siccome la richiesta restava aperta, la notte dopo
 * si riprovava, si rifalliva, e nessuno se ne accorgeva.
 *
 * Adesso questa riga si scrive solo dopo che `deleteUser` ha detto di sì. Se
 * la cancellazione non riesce, la persona resta con un account intero e la
 * richiesta viene ritentata: non le abbiamo tolto niente a metà.
 *
 * 28/11/2026 (onda3 R04-003) — Il motivo per cui il ③ falliva era il guardiano
 * degli ordini: lo stacco `user_id`/`seller_id`/`rider_id`/`cash_collected_by`
 * = NULL fatto dalla cascata di Auth non porta né token né spia, e veniva
 * respinto. Adesso i guardiani di ordini e profili lasciano passare quello
 * stacco, e solo quello (migrations/999u_lo_stacco_alla_cancellazione_
 * passa_i_guardiani.sql, prova tests/sql/rls/onda3-r04-chi-ha-un-ordine-si-cancella).
 *
 * Nota: la riga del profilo punta a `auth.users` con ON DELETE CASCADE
 * (migrations/001), quindi cancellato l'utente questa riga di solito non
 * esiste più e l'aggiornamento non tocca nulla. Resta qui come rete: se un
 * giorno quel vincolo cambiasse, i dati non rimarrebbero comunque in chiaro.
 */
export async function anonimizzaProfilo(admin: Admin, userId: string): Promise<{ ok: boolean; errore?: string }> {
  const { error } = await admin.from('profiles').update(CAMPI_PROFILO_DA_AZZERARE).eq('id', userId);
  if (error) return { ok: false, errore: error.message };
  return { ok: true };
}

/**
 * La cassa contanti di un fattorino: quanto ha incassato per le consegne e non
 * ha ancora versato.
 *
 * 3/9/2026 — CANCELLARE IL FATTORINO CANCELLAVA IL SUO DEBITO.
 *
 * `cod_reconciliations` è il registro della cassa: una riga per ogni giornata,
 * con quanto è entrato in contanti e se è stato versato. Quella riga punta
 * all'utente con ON DELETE CASCADE, cioè sparisce insieme a lui. Un fattorino
 * con 120 euro incassati il sabato che chiedeva la cancellazione la domenica,
 * sette giorni dopo non risultava più dovere niente a nessuno: nessun ammanco,
 * nessun sollecito, i soldi semplicemente non erano mai esistiti.
 *
 * Qui la cancellazione si ferma prima di toccare qualunque cosa. Non è un no
 * per sempre: appena il versamento è registrato, la notte dopo riparte da sola.
 * I contanti di altri sono soldi altrui, e un obbligo di legge a cancellare non
 * cancella un debito (art. 17.3 GDPR: conservazione per obblighi contabili e
 * per far valere un diritto).
 *
 * Se il controllo non riesce, la risposta è «fermati». Su una cassa, non
 * sapere vale quanto sapere di sì: il rischio di rinviare una cancellazione di
 * un giorno è piccolo, quello di cancellare per sbaglio la prova di un debito
 * non si ripara.
 */
/**
 * 8/9/2026 — UN BOOLEANO SOLO PER DUE DOMANDE DIVERSE.
 *
 * `bloccante` diceva «fermati» e basta. Ma i motivi per fermarsi sono due, e
 * non si assomigliano per niente:
 *
 *  · `da_versare`      — ho guardato il registro e i contanti ci sono davvero.
 *                        È la regola che funziona: si rinvia, e si ripete ogni
 *                        notte finché il fattorino non versa.
 *  · `non_verificabile` — il registro non l'ho potuto leggere (permesso
 *                        revocato, vista cambiata, rete caduta). Ci si ferma
 *                        lo stesso — su una cassa «non lo so» vale quanto
 *                        «sì» — ma questo è un GUASTO, e un guasto non ha il
 *                        permesso di tacere.
 *
 * Il difetto vero stava a valle: chi riceveva `bloccante: true` doveva
 * indovinare il perché, sceglieva «contanti da versare», e il giro notturno
 * contava un rinvio legittimo. Bastava un permesso negato su
 * `cod_reconciliations` perché NESSUNA cancellazione venisse più onorata,
 * mentre la notte rispondeva «tutto a posto».
 */
export type EsitoCassa = 'libera' | 'da_versare' | 'non_verificabile';

export type CassaContanti = {
  /** La cancellazione va fermata? */
  bloccante: boolean;
  /** PERCHÉ ci si ferma: la domanda che `bloccante` da solo non sapeva più dire. */
  esito: EsitoCassa;
  /** Quanto risulta ancora da versare, in centesimi. */
  centesimi: number;
  /** Quante giornate di cassa sono ancora aperte. */
  giornate: number;
  /** La spiegazione, in parole che leggono sia la persona sia l'amministratore. */
  motivo: string;
};

/**
 * 28/11/2026 (R08-004, R08-005, R08-006, onda 2) — I CONTANTI SI CONTANO DAGLI ORDINI, NON DALLA RIGA DEL GIORNO.
 *
 * La guardia leggeva solo il registro delle giornate: aperta se `remitted_at` è vuoto, cifra
 * `collected_cents`, cioè TUTTO l'incassato del giorno. Due sbagli, uno per verso:
 *
 *  · versa alle 15, incassa ancora alle 18: la riga del giorno ha `remitted_at` pieno, i contanti delle
 *    18 per il registro non esistono e l'account si cancellava con quei soldi in tasca (R08-006);
 *  · giornata riaperta (`remitted_at` svuotato dopo il versamento): la frase diceva «non ancora versati»
 *    anche i contanti già versati, con la cifra gonfiata (R08-004, R08-005).
 *
 * Adesso il conto lo fa il database in una sola lettura (`cassa_da_versare_del_fattorino`, migrazione
 * 999n): gli ordini in contanti consegnati e non ancora rimessi — e quelli ancora in strada coi
 * contanti già dichiarati incassati (N-003) —, più i rimborsati coi contanti
 * ancora in mano (le regole della pagina Rimesse contanti), e le giornate che il registro dice ancora
 * aperte. Una giornata che il registro tiene aperta ferma la cancellazione come prima: si ferma in più
 * casi, mai in meno. Finché la funzione non è applicata si legge il registro come prima.
 */
const FUNZIONE_DELLA_CASSA = 'cassa_da_versare_del_fattorino';

/** La funzione non c'è (ancora): PostgREST risponde PGRST202, PostgreSQL 42883 col suo nome. */
function funzioneDellaCassaAssente(e: { code?: string; message?: string }): boolean {
  return e.code === 'PGRST202' || (e.code === '42883' && (e.message ?? '').includes(FUNZIONE_DELLA_CASSA));
}

/**
 * La frase del rinvio: la stessa, chiunque abbia fatto il conto.
 *
 * 28/11/2026 (N-005, onda 3) — Una giornata che il registro tiene aperta senza contanti in tasca (un
 * ammanco da chiarire, una giornata mai chiusa) ferma la cancellazione, giustamente, ma la frase diceva
 * «risultano 0,00 € di contanti … non ancora versati»: una cifra falsa come ragione. Senza contanti la
 * frase dice quello che c'è davvero, la giornata di cassa da chiudere; la cifra compare solo quando c'è.
 */
function cassaDaVersare(centesimi: number, giornate: number): CassaContanti {
  const quante = `${giornate} ${giornate === 1 ? 'giornata' : 'giornate'} di cassa`;
  if (!(centesimi > 0)) {
    return {
      bloccante: true,
      esito: 'da_versare',
      centesimi: 0,
      giornate,
      motivo:
        `Cancellazione rinviata: ${giornate === 1 ? 'risulta ancora aperta' : 'risultano ancora aperte'} ` +
        `${quante} contanti da chiudere con l’amministrazione. ` +
        `Appena ${giornate === 1 ? 'è chiusa' : 'sono chiuse'} la cancellazione riparte da sola.`,
    };
  }
  const euro = (centesimi / 100).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return {
    bloccante: true,
    esito: 'da_versare',
    centesimi,
    giornate,
    motivo:
      `Cancellazione rinviata: risultano ${euro} € di contanti incassati alle consegne e non ancora versati ` +
      `(${quante}). ` +
      `Appena il versamento è registrato la cancellazione riparte da sola.`,
  };
}

export async function contantiAncoraDaVersare(admin: Admin, userId: string): Promise<CassaContanti> {
  const nonVerificabile = (perche: string): CassaContanti => ({
    bloccante: true,
    esito: 'non_verificabile',
    centesimi: 0,
    giornate: 0,
    motivo: `Non siamo riusciti a controllare la cassa contanti, quindi la cancellazione è rinviata: ${perche}`,
  });

  try {
    const { data: conto, error: errConto } = await admin.rpc(FUNZIONE_DELLA_CASSA, { p_rider: userId });
    if (errConto && !funzioneDellaCassaAssente(errConto)) return nonVerificabile(errConto.message);
    if (!errConto) {
      const c = (conto ?? null) as { centesimi?: unknown; giornate?: unknown } | null;
      const centesimi = Number(c?.centesimi);
      const giornate = Number(c?.giornate);
      // Una risposta che non si legge vale quanto un registro che non si legge: ci si ferma.
      if (!Number.isFinite(centesimi) || !Number.isInteger(giornate) || giornate < 0) {
        return nonVerificabile('il conto della cassa non si legge');
      }
      if (giornate === 0) return { bloccante: false, esito: 'libera', centesimi: 0, giornate: 0, motivo: '' };
      return cassaDaVersare(centesimi, giornate);
    }
    logger.warn('[cancellazione] conto della cassa dagli ordini non disponibile (migrazione da applicare): leggo il registro', { userId });
  } catch (e) {
    return nonVerificabile(e instanceof Error ? e.message : 'errore');
  }

  let data: unknown;
  try {
    const risposta = await admin
      .from('cod_reconciliations')
      .select('for_date, collected_cents, status, remitted_at')
      .eq('rider_id', userId);
    if (risposta.error) return nonVerificabile(risposta.error.message);
    data = risposta.data;
  } catch (e) {
    return nonVerificabile(e instanceof Error ? e.message : 'errore');
  }

  const righe = (data ?? []) as Array<{
    for_date: string;
    collected_cents: number | null;
    status: string | null;
    remitted_at: string | null;
  }>;

  // Aperta = i contanti non risultano versati, e o c'è del denaro incassato o
  // la giornata non quadra (un ammanco da chiarire).
  const aperte = righe.filter(
    (r) => r.remitted_at == null && ((r.collected_cents ?? 0) > 0 || r.status === 'MISMATCH'),
  );
  if (aperte.length === 0) return { bloccante: false, esito: 'libera', centesimi: 0, giornate: 0, motivo: '' };

  return cassaDaVersare(aperte.reduce((somma, r) => somma + (r.collected_cents ?? 0), 0), aperte.length);
}

/**
 * 6/9/2026 — I DATI NON STANNO SOLO A CASA NOSTRA.
 *
 * Chi ha pagato un abbonamento ha un cliente su Stripe, con nome, email,
 * indirizzo di fatturazione e lo storico dei pagamenti. Il filo che lo collega
 * a noi è una colonna sola, `profiles.stripe_customer_id`, e la cancellazione
 * la buttava via insieme al profilo: su Stripe restava tutto, sotto un codice
 * che noi non conoscevamo più. Il fornaio che chiude l'account a settembre
 * restava cliente attivo là, e se il giorno dopo avesse scritto «cancellate
 * anche là» non avremmo più avuto il modo di trovarlo.
 *
 * La cancellazione (art. 17) va estesa a chi tiene una copia dei dati, e va
 * estesa PRIMA del passo irreversibile: dopo, il riferimento non c'è più.
 *
 * PERCHÉ `customers.del` E NON UNO SVUOTAMENTO DEI CAMPI: cancellare il
 * cliente su Stripe toglie i suoi dati personali e i metodi di pagamento, ma
 * lascia in piedi pagamenti e fatture, che vanno conservati per obbligo
 * fiscale. Chiude anche gli abbonamenti aperti, che è esattamente quello che
 * si vuole per un account che se ne va.
 *
 * SE NON RIESCE, NON SI VA AVANTI. Un errore di rete qui e un `deleteUser`
 * subito dopo lasciano il dato su Stripe e buttano via la chiave per
 * raggiungerlo: il buco diventa impossibile da chiudere. Meglio un giorno di
 * ritardo e la richiesta riprovata stanotte.
 */
export async function propagaLaCancellazioneAStripe(
  admin: Admin,
  userId: string,
): Promise<{ ok: true } | { ok: false; errore: string }> {
  const { data, error } = await admin.from('profiles').select('stripe_customer_id, stripe_account_id').eq('id', userId);
  if (error) {
    // Non sappiamo se c'è un cliente là fuori. Andare avanti al buio
    // significherebbe scegliere di non poterlo più sapere.
    logger.error('[cancellazione] codice cliente Stripe non letto', { userId, err: error.message });
    return { ok: false, errore: `il codice del cliente Stripe non è stato letto (${error.message})` };
  }
  const riga = data?.[0] as { stripe_customer_id?: string | null; stripe_account_id?: string | null } | undefined;
  const clienteStripe = riga?.stripe_customer_id;

  // 5/11/2026 — IL CONTO COLLEGATO (Stripe Connect) DI NEGOZI E FATTORINI.
  // Si leggeva solo il cliente dell'abbonamento: il codice del conto collegato, che vive solo
  // sul profilo, spariva con lui. Adesso si annota prima del passo irreversibile (se non si
  // riesce ad annotarlo ci si ferma); la chiusura resta a mano (vedi annotaIlContoCollegato).
  const contoCollegato = riga?.stripe_account_id;
  if (contoCollegato) {
    const annotato = await annotaIlContoCollegato(admin, userId, contoCollegato);
    if (!annotato.ok) return annotato;
  }

  // 24/11/2026 (collaudo) — L'ABBONAMENTO DEI SERVIZI HA UN CLIENTE STRIPE SUO, e la sua riga sparisce
  // col profilo (ON DELETE CASCADE): senza questa lettura chi chiudeva l'account continuava a pagare
  // 300, 500 o 999 euro al mese, e noi perdevamo il filo per ritrovarlo. Si legge prima del passo
  // irreversibile; la tabella che non c'è ancora (migrazione 706) vale «nessun abbonamento».
  const { data: servizi, error: erroreServizi } = await admin
    .from('abbonamenti_servizi')
    .select('stripe_customer_id')
    .eq('seller_id', userId);
  if (erroreServizi && !['42P01', 'PGRST205'].includes(String((erroreServizi as { code?: string }).code))) {
    logger.error('[cancellazione] abbonamenti dei servizi non letti', { userId, err: erroreServizi.message });
    return { ok: false, errore: `gli abbonamenti dei servizi non sono stati letti (${erroreServizi.message})` };
  }
  const clienti = [...new Set([
    clienteStripe,
    ...((erroreServizi ? [] : (servizi ?? [])) as { stripe_customer_id?: string | null }[]).map((r) => r.stripe_customer_id),
  ].filter((c): c is string => !!c))];

  if (clienti.length === 0) return { ok: true };

  if (!isStripeConfigured()) {
    logger.error('[cancellazione] cliente Stripe da cancellare ma Stripe non è configurato', { userId });
    return { ok: false, errore: 'Stripe non è configurato e il cliente collegato non può essere cancellato' };
  }

  for (const cliente of clienti) {
    try {
      // Cancellare il cliente chiude anche i suoi abbonamenti aperti (vedi sopra).
      await getStripe().customers.del(cliente);
      logger.info('[cancellazione] cliente Stripe cancellato', { userId });
    } catch (err) {
      // Su Stripe non c'è già più: la promessa è mantenuta, si tira dritto.
      const codice = (err as { code?: string })?.code;
      if (codice === 'resource_missing') continue;
      const messaggio = err instanceof Error ? err.message : 'errore sconosciuto';
      logger.error('[cancellazione] cliente Stripe non cancellato', { userId, err: messaggio });
      return { ok: false, errore: `il cliente su Stripe non è stato cancellato (${messaggio})` };
    }
  }
  return { ok: true };
}

/**
 * 13/11/2026 (R14-007) — L'identificativo di una riga del registro ricavato da
 * una chiave: la stessa chiave dà sempre lo stesso UUID (versione 5, variante
 * RFC 4122), quindi la seconda scrittura della stessa cosa sbatte sulla chiave
 * primaria invece di diventare una riga doppia. Stessa costruzione di
 * `identificativoAvviso` (lib/privacy/avvisi-a-chi-aspetta.ts), con un suo prefisso.
 */
function identificativoDaChiave(chiave: string): string {
  const b = createHash('sha256').update(`mycity:cancellazione-account:${chiave}`).digest();
  const byte = Buffer.from(b.subarray(0, 16));
  byte[6] = (byte[6] & 0x0f) | 0x50;
  byte[8] = (byte[8] & 0x3f) | 0x80;
  const h = byte.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Vero quando il database ha rifiutato perché la riga c'è già. */
function eUnDoppione(messaggio: string): boolean {
  return /duplicate key|23505|already exists/i.test(messaggio);
}

async function annotaIlContoCollegato(
  admin: Admin,
  userId: string,
  conto: string,
): Promise<{ ok: true } | { ok: false; errore: string }> {
  // Non si chiude da qui: il saldo del conto non vede i pagamenti al negozio ancora trattenuti
  // dalla piattaforma (payout HELD), e chiuderlo prima di deleteUser renderebbe irreversibile un
  // passo che dopo può ancora fallire. Si scrive il codice dove resta anche dopo la cancellazione,
  // così chi gestisce i pagamenti lo chiude a mano quando i conti col negozio sono chiusi.
  // 13/11/2026 (R14-007) — Con un identificativo ricavato da persona e conto: due cancellazioni
  // dello stesso account partite insieme (o una ritentata la notte dopo) scrivevano due righe
  // «conto da chiudere» per lo stesso conto. La seconda adesso trova la prima e va avanti.
  const { error } = await (admin.from('audit_logs') as unknown as {
    insert(r: Record<string, unknown>[]): PromiseLike<{ error: { message: string } | null }>;
  }).insert([{
    id: identificativoDaChiave(`conto-stripe-da-chiudere:${userId}:${conto}`),
    actor_id: null,
    // CUC-R17-003 — Lo stesso nome che la potatura notturna lascia stare (i dettagli col codice restano).
    action: AZIONE_CONTO_STRIPE_DA_CHIUDERE,
    target_table: 'profiles',
    target_id: userId,
    metadata: { conto },
  }]);
  if (error && !eUnDoppione(error.message)) {
    logger.error('[cancellazione] codice del conto Stripe collegato non annotato', { userId, err: error.message });
    return { ok: false, errore: `il codice del conto Stripe collegato non è stato annotato (${error.message})` };
  }
  logger.warn('[cancellazione] conto Stripe collegato da chiudere a mano', { userId, conto });
  await avvisaDelContoDaChiudere(admin, userId, conto);
  return { ok: true };
}

/**
 * 28/11/2026 (onda3 R17-003) — IL CONTO DA CHIUDERE A MANO, MA NESSUNO LO SAPEVA.
 *
 * Il codice del conto collegato finiva nel registro delle azioni e basta: nessuna pagina lo mostrava,
 * nessuno riceveva niente, e il conto del fornaio che se n'era andato restava aperto e collegato alla
 * piattaforma (con un eventuale saldo senza più un proprietario visibile da noi). Adesso ogni
 * amministratore riceve un avviso nella campanella con il codice e cosa fare. Uno per conto e per
 * amministratore: l'identificativo viene dalla chiave, una cancellazione ripetuta non ne scrive un
 * altro. Non ferma la cancellazione: il registro delle azioni (qui sopra) resta la traccia che conta;
 * un avviso non scritto si dice nei log.
 */
async function avvisaDelContoDaChiudere(admin: Admin, userId: string, conto: string): Promise<void> {
  try {
    const { data: amministratori, error } = await admin.from('profiles').select('id').eq('role', 'admin').limit(10);
    if (error) throw new Error(error.message);
    const righe = ((amministratori ?? []) as Array<{ id?: string | null }>)
      .filter((a): a is { id: string } => typeof a.id === 'string' && a.id.length > 0)
      .map((a) => ({
        id: identificativoDaChiave(`conto-stripe-da-chiudere:avviso:${userId}:${conto}:${a.id}`),
        user_id: a.id,
        category: 'system',
        title: 'Conto Stripe collegato da chiudere',
        body:
          `Un account di negozio o di fattorino è stato cancellato (${userId.slice(0, 8)}), ma il suo conto ` +
          `Stripe collegato ${conto} resta aperto: da qui non si chiude. Quando i suoi pagamenti sono tutti ` +
          'rilasciati e il saldo è a zero, chiudilo dalla dashboard di Stripe, nella sezione Connect.',
        link: '/admin/payouts',
      }));
    if (righe.length === 0) {
      logger.error('[cancellazione] nessun amministratore a cui dire del conto Stripe da chiudere', { userId, conto });
      return;
    }
    const { error: erroreAvviso } = await (admin.from('notifications') as unknown as {
      insert(r: Record<string, unknown>[]): PromiseLike<{ error: { message: string } | null }>;
    }).insert(righe);
    if (erroreAvviso && !eUnDoppione(erroreAvviso.message)) throw new Error(erroreAvviso.message);
  } catch (e) {
    logger.error('[cancellazione] avviso del conto Stripe da chiudere non scritto: resta il registro delle azioni', {
      userId, conto, err: e instanceof Error ? e.message : 'errore',
    });
  }
}

/**
 * 5/12/2026 (R15-002) — L'ORDINE ANCORA DA CONSEGNARE TRATTIENE LA CANCELLAZIONE DEL CLIENTE.
 *
 * Il passo ② azzera nome, telefono, indirizzo, note e coordinate di consegna su TUTTI gli ordini della
 * persona (la voce `orders` di TABELLE_CON_DATI_PERSONALI), senza guardare lo stato. Maria chiede di
 * cancellarsi, nei sette giorni d'attesa ordina il pane per domattina, e alle 5 il giro notturno
 * svuotava anche quell'ordine e chiudeva l'account: il fattorino aveva il pane e non sapeva più dove
 * portarlo né chi chiamare. La rotta dell'amministratore faceva lo stesso, subito.
 *
 * La regola è quella con cui la migrazione 572 trattiene il negozio: aperto = né consegnato né annullato
 * (uno stato vuoto vale NEW) e pagato (PAID, PARTIALLY_REFUNDED) o in contanti, che si pagano alla
 * consegna. Un carrello mai pagato non ferma niente. Finché c'è un ordine così la cancellazione non
 * comincia nessun passo: è un rinvio, come la cassa del fattorino, e la prima notte dopo la consegna
 * (o l'annullo) riparte da sola. Se gli ordini non si leggono ci si ferma lo stesso, ma come guasto:
 * andare avanti alla cieca toglierebbe l'indirizzo proprio all'ordine in strada.
 */
const CONSEGNE_CHIUSE: readonly string[] = ['DELIVERED', 'CANCELED'];
const PAGAMENTI_DI_UN_ORDINE_APERTO: readonly string[] = ['PAID', 'PARTIALLY_REFUNDED'];

type OrdineDelCliente = {
  delivery_status?: string | null;
  payment_method?: string | null;
  payment_status?: string | null;
};

function ordineDaConsegnare(o: OrdineDelCliente): boolean {
  return (
    !CONSEGNE_CHIUSE.includes(o.delivery_status ?? 'NEW') &&
    (o.payment_method === 'cod' || PAGAMENTI_DI_UN_ORDINE_APERTO.includes(String(o.payment_status ?? '')))
  );
}

async function ordiniAncoraDaConsegnare(admin: Admin, userId: string): Promise<{ aperti: number } | { errore: string }> {
  try {
    const { data, error } = await admin
      .from('orders')
      .select('id, delivery_status, payment_method, payment_status')
      .eq('user_id', userId);
    if (error) return { errore: error.message };
    return { aperti: ((data ?? []) as unknown as OrdineDelCliente[]).filter(ordineDaConsegnare).length };
  } catch (e) {
    return { errore: e instanceof Error ? e.message : 'errore' };
  }
}

export type EsitoCancellazione = {
  ok: boolean;
  errore?: string;
  /** Perché non si è fatto, quando la ragione non è un guasto ma una regola. */
  motivo?: 'cassa_da_versare' | 'ordini_aperti_del_cliente';
  /**
   * 13/11/2026 (R14-007, R14-015) — L'account l'aveva già chiuso un'altra
   * cancellazione partita insieme a questa: la promessa è mantenuta, ma il passo
   * irreversibile non l'ha fatto questa chiamata (chi chiama non lo registra due volte).
   */
  giaCancellato?: boolean;
  /**
   * 26/11/2026 (R24-006) — Non fatta perché la scadenza data da chi chiama era passata: non si è
   * cominciato nessun passo dopo quella scadenza. Non è un guasto né un rinvio deciso da noi: il
   * giro notturno la tratta come una richiesta non presa in carico, che riparte la notte dopo.
   */
  tempoFinito?: true;
  fileRimossi: number;
  erroriFile: string[];
};

/**
 * La cancellazione completa di un account, nell'ordine giusto.
 *
 * L'ordine non è un dettaglio, ed è dove questa funzione si era rotta due
 * volte. La regola, adesso, è una sola frase: **prima si tolgono le cose che
 * dopo non si ritrovano più, poi si chiude l'account, e solo alla fine si
 * svuota il profilo.**
 *
 * ① Ciò che deve sopravvivere alla cancellazione (i contanti da versare) la
 *    ferma prima che parta: non si distrugge il registro di un debito.
 * ② I dati che si raggiungono SOLO passando dal legame con la persona — le
 *    recensioni, il buono regalo, l'iscrizione alla newsletter, le foto della
 *    consegna che stanno nella cartella del fattorino — vanno tolti finché
 *    quel legame esiste. Dopo la cancellazione quelle colonne valgono NULL e
 *    nessuno le ritrova più: è per questo che «prima cancella, poi pulisci»
 *    sarebbe stata la riparazione peggiore del difetto.
 * ②bis Se una di quelle pulizie NON è riuscita, ci si ferma prima del ③. È la
 *    stessa regola vista dall'altro verso: il senso del ② è che dopo non si
 *    ritrova più niente, quindi andare avanti su una pulizia fallita renderebbe
 *    permanente un guasto di stanotte. Si riprova domani.
 * ②ter I responsabili esterni che tengono una copia (Stripe). Anche loro
 *    prima del ③, e per la stessa ragione: dopo, il codice che li collega alla
 *    persona non esiste più.
 * ③ La cancellazione dell'account: il passo che può fallire.
 * ④ Il profilo (nome, indirizzo, nome del negozio) solo se il ③ è riuscito.
 */
/**
 * Quale motivo di rinvio corrisponde a ogni esito della cassa.
 *
 * `null` vuol dire «questo non è un rinvio deciso da noi: è un guasto». Il giro
 * notturno (`lib/cron-cancellazioni.ts`) conta fra i rinvii SOLO ciò che porta
 * un motivo che conosce; senza motivo finisce fra i guasti, sveglia un
 * amministratore e rende rossa la notte. È il verso giusto in cui sbagliare.
 *
 * È scritto come `Record<EsitoCassa, …>` apposta: il giorno in cui qualcuno
 * aggiunge un quarto esito, TypeScript non lo lascia passare finché non ha
 * detto in che categoria cade. La categoria non si indovina più a valle — che
 * è esattamente il modo in cui questo difetto era nato.
 */
const MOTIVO_PER_ESITO_CASSA: Record<EsitoCassa, 'cassa_da_versare' | null> = {
  libera: null,
  da_versare: 'cassa_da_versare',
  non_verificabile: null,
};

export async function cancellaAccount(
  admin: Admin,
  userId: string,
  opzioni: { scadenza?: number } = {},
): Promise<EsitoCancellazione> {
  // 26/11/2026 (R24-006) — LA CANCELLAZIONE HA UN TEMPO SUO. Il giro notturno dà una scadenza (in
  // millisecondi, come Date.now()) e smette di aspettare quando passa: da lì l'account per lui è
  // rimandato alla notte dopo. Qui, passata la scadenza, non si comincia un passo nuovo, così niente
  // succede alle sue spalle — tanto meno il passo irreversibile (③). Senza scadenza (l'amministratore)
  // tutto come prima. Fermarsi fra un passo e l'altro è sicuro: è lo stesso punto in cui si ferma un
  // guasto, e la notte dopo si riprende da capo.
  const fuoriTempo = (fileRimossi = 0, erroriFile: string[] = []): EsitoCancellazione | null =>
    opzioni.scadenza !== undefined && Date.now() >= opzioni.scadenza
      ? {
          ok: false,
          tempoFinito: true,
          errore: 'Il tempo del giro è finito prima che la cancellazione fosse completa: si riprova.',
          fileRimossi,
          erroriFile,
        }
      : null;
  let fermo: EsitoCancellazione | null;

  // ① Prima di toccare qualsiasi cosa: i soldi degli altri.
  const cassa = await contantiAncoraDaVersare(admin, userId);
  if (cassa.bloccante) {
    const motivo = MOTIVO_PER_ESITO_CASSA[cassa.esito] ?? undefined;
    if (motivo) {
      logger.error('[cancellazione] rinviata: cassa contanti ancora aperta', {
        userId, centesimi: cassa.centesimi, giornate: cassa.giornate,
      });
    } else {
      // 8/9/2026 — IL GUASTO CHE ARRIVAVA TRAVESTITO DA REGOLA.
      //
      // Qui si usciva con `motivo: 'cassa_da_versare'` anche quando il registro
      // della cassa non si era potuto LEGGERE. Il giro notturno lo contava fra
      // i rinvii legittimi, non svegliava nessuno e scriveva il battito: un
      // permesso revocato su `cod_reconciliations` fermava TUTTE le
      // cancellazioni, e la notte rispondeva «tutto a posto».
      logger.error('[cancellazione] fermata: la cassa contanti non si e potuta controllare', {
        userId, esito: cassa.esito,
      });
    }
    return { ok: false, motivo, errore: cassa.motivo, fileRimossi: 0, erroriFile: [] };
  }

  // ①bis R15-002 — L'ordine ancora da consegnare: anche lui prima di toccare qualsiasi cosa (vedi sopra
  // `ordiniAncoraDaConsegnare`). Vale per tutte e due le strade, il giro notturno e l'amministratore.
  const ordini = await ordiniAncoraDaConsegnare(admin, userId);
  if ('errore' in ordini) {
    logger.error('[cancellazione] fermata: gli ordini del cliente non si sono potuti controllare', { userId, err: ordini.errore });
    return {
      ok: false,
      errore: `Non siamo riusciti a controllare gli ordini ancora da consegnare, quindi la cancellazione è rinviata: ${ordini.errore}`,
      fileRimossi: 0,
      erroriFile: [],
    };
  }
  if (ordini.aperti > 0) {
    logger.warn('[cancellazione] rinviata: ordini del cliente ancora da consegnare', { userId, aperti: ordini.aperti });
    return {
      ok: false,
      motivo: 'ordini_aperti_del_cliente',
      errore:
        `Cancellazione rinviata: ${ordini.aperti === 1 ? 'c’è ancora un ordine' : `ci sono ancora ${ordini.aperti} ordini`} ` +
        `da consegnare, e senza indirizzo e telefono il fattorino non saprebbe dove ${ordini.aperti === 1 ? 'portarlo' : 'portarli'}. ` +
        `Appena ${ordini.aperti === 1 ? 'è consegnato o annullato' : 'sono consegnati o annullati'} la cancellazione riparte da sola.`,
      fileRimossi: 0,
      erroriFile: [],
    };
  }

  // ② I documenti d'identità e l'IBAN non aspettano: non si vedono a video,
  // toglierli non lascia nessuno con un account a metà.
  if ((fermo = fuoriTempo())) return fermo;
  const schedaKyc = await togliLaSchedaDalFornitoreKyc(admin, userId);
  await anonimizzaDatiSensibili(admin, userId, { tieniIdDelControllo: !!schedaKyc });

  if ((fermo = fuoriTempo())) return fermo;
  const puliziaFallita = await anonimizzaTestoLibero(admin, userId);
  // R01-015 — La scheda rimasta dal fornitore ferma la cancellazione al ②bis, come le righe che sopravvivono.
  if (schedaKyc) puliziaFallita.push(schedaKyc);
  if ((fermo = fuoriTempo())) return fermo;
  // R24-015 — Una newsletter non ripulita ferma la cancellazione al ②bis, come le righe che sopravvivono.
  const newsletter = await togliDallaNewsletter(admin, userId);
  if (newsletter) puliziaFallita.push(newsletter);
  // CUC-R02-006 — Nome e motivo libero tolti dal registro delle azioni (non ferma niente: vedi lì).
  await togliINomiDalRegistro(admin, userId);

  if ((fermo = fuoriTempo())) return fermo;
  const file = await cancellaFilePersonali(admin, userId);
  if (file.errori.length > 0) {
    logger.warn('[cancellazione] file personali non tutti rimossi', { userId, errori: file.errori });
  }

  // Le prove di consegna stanno nella cartella del fattorino: si arriva a
  // quelle di questa persona solo passando dai suoi ordini (R058).
  if ((fermo = fuoriTempo(file.rimossi, file.errori))) return fermo;
  const prove = await cancellaProveDiConsegna(admin, userId);
  if (prove.errori.length > 0) {
    logger.warn('[cancellazione] prove di consegna non tutte rimosse', { userId, errori: prove.errori });
  }

  // ②bis Se una riga che SOPRAVVIVE non si è lasciata ripulire, ci si ferma
  // qui. Cancellare adesso l'account vorrebbe dire lasciare quei dati in
  // chiaro e senza più il legame che li ritrova: un guasto di stanotte
  // diventerebbe una cosa che non si ripara più. Non c'è nessun `motivo`
  // apposta: per il giro notturno questo è un GUASTO, quindi la notte diventa
  // rossa, qualcuno viene svegliato e domani si riprova (lib/cron-cancellazioni.ts).
  // Le tabelle che spariscono con l'utente non fermano niente: la riga se ne
  // va comunque insieme a lui.
  // 5/11/2026 — Lo stesso vale per i file: se l'elenco o la rimozione dei documenti
  // d'identità, del selfie o delle prove di consegna non riesce, dopo deleteUser la riga
  // del profilo coi loro percorsi sparisce e i file restano nel secchio per sempre. Ci si
  // ferma, la notte diventa rossa e si riprova (stesso trattamento della pulizia qui sotto).
  const fileRimasti = [...file.errori, ...prove.errori];
  if (fileRimasti.length > 0) {
    logger.error('[cancellazione] fermata: file personali non rimossi', { userId, errori: fileRimasti });
    return {
      ok: false,
      errore:
        'L\'account non è stato cancellato: alcuni file personali (documenti, foto) non si sono potuti ' +
        'togliere. Cancellarlo adesso li lascerebbe nello storage senza più il legame con la persona. Si riprova.',
      fileRimossi: file.rimossi + prove.rimossi,
      erroriFile: fileRimasti,
    };
  }

  const perseSeAndiamoAvanti = puliziaFallita.filter((f) => f.sopravvive);
  if (perseSeAndiamoAvanti.length > 0) {
    const elenco = perseSeAndiamoAvanti.map((f) => `${f.tabella}: ${f.errore}`).join('; ');
    logger.error('[cancellazione] fermata: dati che sopravvivono non ripuliti', { userId, elenco });
    return {
      ok: false,
      errore:
        `L'account non è stato cancellato: prima non siamo riusciti a togliere i dati personali che ` +
        `restano anche dopo (${elenco}). Cancellarlo adesso li lascerebbe in chiaro e senza più nessun ` +
        `legame con la persona. Si riprova.`,
      fileRimossi: file.rimossi + prove.rimossi,
      erroriFile: [...file.errori, ...prove.errori],
    };
  }

  // ②ter Chi tiene una copia dei dati fuori da qui. Va fatto adesso: dopo il
  // ③ la riga del profilo non c'è più, e con lei il codice del cliente Stripe.
  if ((fermo = fuoriTempo(file.rimossi + prove.rimossi))) return fermo;
  const fuori = await propagaLaCancellazioneAStripe(admin, userId);
  if (!fuori.ok) {
    return {
      ok: false,
      errore:
        `L'account non è stato cancellato: ${fuori.errore}. Cancellarlo adesso lascerebbe quei dati ` +
        'su Stripe senza più il codice per ritrovarli. Si riprova.',
      fileRimossi: file.rimossi + prove.rimossi,
      erroriFile: [...file.errori, ...prove.errori],
    };
  }

  // ②quater 28/11/2026 (onda3 R04-004) — L'ABBONAMENTO IN CONTANTI SI FERMA, COME QUELLO STRIPE.
  // Cancellare il cliente Stripe (qui sopra) chiude i suoi abbonamenti; quello in contanti (migrazione
  // 999) restava «in corso», e Admin → Preventivi col link continuava a dire «pagina sbloccata ·
  // contanti da ritirare» per chi aveva chiesto di andarsene, finché la cancellazione non finiva (e
  // per sempre se si fermava). Si ferma, non si cancella: la riga passa a `canceled` (fermaInContanti,
  // la stessa del pulsante di Admin). Non ferma la cancellazione: dopo il ③ la riga se ne va comunque
  // con il profilo (ON DELETE CASCADE, migrazione 706), quindi un guasto qui non lascia dati in giro.
  if ((fermo = fuoriTempo(file.rimossi + prove.rimossi))) return fermo;
  try {
    const fermate = await fermaInContanti(admin, userId);
    if (fermate === null) logger.warn('[cancellazione] abbonamento in contanti non fermato', { userId });
    else if (fermate > 0) logger.info('[cancellazione] abbonamento in contanti fermato', { userId, fermate });
  } catch (e) {
    logger.warn('[cancellazione] abbonamento in contanti non fermato', { userId, err: e instanceof Error ? e.message : 'errore' });
  }

  // ③ Il passo che può fallire. Fin qui non abbiamo toccato niente di ciò che
  // la persona vede: se va male, il suo account resta intero e la richiesta
  // viene ritentata.
  if ((fermo = fuoriTempo(file.rimossi + prove.rimossi))) return fermo;
  const { error: errAuth } = await admin.auth.admin.deleteUser(userId);
  // 13/11/2026 (R14-007, R14-015) — «Utente non trovato» vuol dire che l'account non c'è già
  // più: l'ha chiuso un'altra cancellazione dello stesso account partita insieme a questa (due
  // giri notturni, due clic dell'amministratore). Era un «non cancellato»: l'amministratore
  // leggeva un errore falso, e la notte svegliava qualcuno per una cancellazione riuscita. Non
  // è un guasto: si va avanti col ④ (che si può ripetere) e si dice che l'ha fatto un altro.
  // 21/11/2026 (R03-015) — Solo il «utente non trovato» del servizio di accesso: un 404 qualsiasi
  // (un gateway, un indirizzo sbagliato) non dice che l'account è chiuso, e resta un guasto.
  const giaChiuso = !!errAuth && (
    (errAuth as { code?: string }).code === 'user_not_found' ||
    ((errAuth as { status?: number }).status === 404 && /^user not found$/i.test(String(errAuth.message ?? '').trim()))
  );
  if (errAuth && !giaChiuso) {
    return {
      ok: false,
      errore: `L'account non è stato cancellato: ${errAuth.message}`,
      fileRimossi: file.rimossi + prove.rimossi,
      erroriFile: [...file.errori, ...prove.errori],
    };
  }

  // ④ L'account non c'è più: adesso il profilo può sparire.
  const profilo = await anonimizzaProfilo(admin, userId);
  if (!profilo.ok) {
    logger.error('[cancellazione] account cancellato ma profilo non ripulito', { userId, err: profilo.errore });
  }

  if (giaChiuso) logger.info('[cancellazione] account gia chiuso da una cancellazione parallela', { userId });

  return {
    ok: true,
    ...(giaChiuso ? { giaCancellato: true } : {}),
    fileRimossi: file.rimossi + prove.rimossi,
    erroriFile: [...file.errori, ...prove.errori],
  };
}
