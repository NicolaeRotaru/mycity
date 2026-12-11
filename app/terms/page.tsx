import Link from 'next/link';
import { CANONE_NEGOZI, COMMISSIONE_DEL_PERCENTO, IVA_SULLA_COMMISSIONE } from '@/app/seller/earnings/commissione';
import { indirizzoContatto } from '@/lib/contatti-pubblici';
import { TERMINI_IN_VIGORE_DAL, VERSIONE_TESTI_LEGALI } from '@/lib/legal/versione';
import { metodiAlCheckout } from '@/lib/promesse-pubbliche';
import { LegalLayout, LegalSection } from '@/components/ui/LegalLayout';
import { nomePubblico, rigaIdentita, segnalaDatiMancanti, titolare } from '@/lib/legal/titolare';
import { paragrafiConsegne, paragrafoDelRifiuto } from '@/lib/legal/promessa-cliente-assente';

export const metadata = {
  title: 'Termini di servizio · MyCity',
  description: 'Termini e condizioni d\'uso del marketplace MyCity.',
  alternates: { canonical: '/terms' },
  openGraph: {
    title: 'Termini di servizio · MyCity',
    description: 'Termini e condizioni d\'uso del marketplace MyCity.',
    type: 'website',
    locale: 'it_IT',
    siteName: 'MyCity',
    url: '/terms',
    // 5/11/2026 — Un openGraph proprio sostituisce quello del sito: senza `images` il link in chat usciva senza copertina.
    images: ['/opengraph-image'],
  },
};

// 31/10/2026 (ondata 6) — Il numero che si accetta e quello che si legge sono lo stesso.
const VERSION = /terms-([\d.]+)/.exec(VERSIONE_TESTI_LEGALI)?.[1] ?? VERSIONE_TESTI_LEGALI;
const EFFECTIVE_DATE = TERMINI_IN_VIGORE_DAL;

const TOC = [
  { id: 'premesse', label: '1 · Premesse e definizioni' },
  { id: 'natura', label: '2 · Natura del Servizio' },
  { id: 'registrazione', label: '3 · Registrazione e account' },
  { id: 'ordini', label: '4 · Ordini e contratto' },
  { id: 'pagamenti', label: '5 · Pagamenti' },
  { id: 'consegne', label: '6 · Consegne' },
  { id: 'recesso', label: '7 · Diritto di recesso' },
  { id: 'garanzia', label: '8 · Garanzia di conformità' },
  { id: 'venditori', label: '9 · Obblighi dei Venditori' },
  { id: 'rider', label: '10 · Obblighi dei Rider' },
  { id: 'contenuti-utenti', label: '11 · Contenuti utenti' },
  { id: 'condotte-proibite', label: '12 · Condotte proibite' },
  { id: 'responsabilita', label: '13 · Limitazione di responsabilità' },
  { id: 'cessazione', label: '14 · Sospensione e cessazione' },
  { id: 'modifiche', label: '15 · Modifiche ai Termini' },
  { id: 'odr', label: '16 · Risoluzione controversie' },
  { id: 'legge', label: '17 · Legge e foro competente' },
  { id: 'contatti', label: '18 · Contatti' },
];

export default function TermsPage() {
  const chiSiamo = titolare();
  // 1/11/2026 (ondata 5) — «gestita da» nomina la persona; la riga d'identita' non la ripete.
  const identita = rigaIdentita({ ...chiSiamo, gestore: null });
  segnalaDatiMancanti(chiSiamo);
  // 31/10/2026 (ondata 6) — Il modulo di recesso aveva per destinatario «MyCity», un marchio,
  // senza un indirizzo a cui scrivere. Finché manca la casella dei resi, la casella pubblica.
  const destinatarioRecesso = nomePubblico(chiSiamo);
  const emailRecesso = chiSiamo.emailResi ?? indirizzoContatto('info');
  const conCarta = metodiAlCheckout().includes('carta-adesso');

  return (
    <LegalLayout
      title="Termini di servizio"
      active="/terms"
      meta={<>Versione {VERSION} — in vigore dal {EFFECTIVE_DATE}</>}
      summary="MyCity mette in contatto te e i negozi di Piacenza: paghi alla consegna, hai 14 giorni per il recesso e i tuoi dati restano tuoi. Il contratto di vendita si conclude direttamente con il negozio."
      toc={TOC}
    >
      <LegalSection id="premesse" heading="1. Premesse e definizioni">
        <p>
          I presenti Termini di Servizio (&quot;<strong>Termini</strong>&quot;) regolano l&apos;utilizzo
          della piattaforma MyCity (il &quot;<strong>Servizio</strong>&quot;), gestita da
          <strong> {nomePubblico(chiSiamo)}</strong>
          {identita ? <> — {identita}</> : null} (di seguito &quot;MyCity&quot;, &quot;noi&quot;).
        </p>
        <p>
          <strong>Definizioni:</strong> &quot;<strong>Acquirente</strong>&quot; o &quot;<strong>Utente</strong>&quot;
          è la persona fisica o giuridica che acquista tramite il Servizio;
          &quot;<strong>Venditore</strong>&quot; è il professionista titolare di partita IVA che
          offre i propri prodotti tramite il Servizio; &quot;<strong>Rider</strong>&quot; è il
          soggetto, autonomo o parasubordinato, che esegue le consegne;
          &quot;<strong>Contenuti</strong>&quot; sono tutti i dati pubblicati sulla piattaforma.
        </p>
        <p>
          Accedendo o utilizzando il Servizio dichiari di aver letto, compreso e accettato i
          presenti Termini, l&apos;<Link href="/privacy" className="text-primary-700 underline">Informativa
          sulla privacy</Link> e la <Link href="/cookies" className="text-primary-700 underline">Cookie
          policy</Link>.
        </p>
      </LegalSection>

      <LegalSection id="natura" heading="2. Natura del Servizio (P2B Regulation)">
        <p>
          MyCity è un servizio di intermediazione online ai sensi del Regolamento (UE) 2019/1150
          (&quot;P2B Regulation&quot;): mette in contatto Acquirenti e Venditori e facilita pagamenti
          e consegne. <strong>Il contratto di compravendita si conclude direttamente tra Acquirente
          e Venditore</strong>; MyCity non è parte di tale contratto e non è proprietario dei beni
          venduti.
        </p>
        {/* 5/11/2026 — Dichiarava quattro criteri (rilevanza, distanza, voto del Venditore,
            disponibilità e orari): il codice ne usa uno. Con una ricerca ordina per pertinenza
            del testo (search_products_smart), senza ricerca mostra i più recenti
            (lib/queries/griglia-prodotti.ts). Distanza, voto e orari sono filtri scelti da chi
            cerca, non l'ordine predefinito. */}
        <p>
          <strong>Ranking dei risultati di ricerca</strong> e visibilità dei prodotti: (a) quando
          cerchi una parola, i prodotti sono ordinati per rilevanza del testo rispetto alla ricerca;
          (b) senza una ricerca, compaiono prima i prodotti pubblicati più di recente; (c) puoi
          ordinare i risultati anche per prezzo, e restringerli con i filtri; (d) gli eventuali spazi
          a pagamento sono separati dai risultati e segnalati come &quot;Sponsorizzato&quot;.
        </p>
        <p>
          <strong>Importanza relativa dei parametri</strong> (art. 5 P2B): per i risultati{' '}
          <em>organici</em> conta la rilevanza rispetto alla ricerca e, senza ricerca, la data di
          pubblicazione. I contenuti{' '}
          <em>sponsorizzati</em> NON alterano l&apos;ordine dei risultati organici: appaiono in spazi
          separati ed etichettati &quot;Sponsorizzato&quot;, e il pagamento influenza solo quegli
          spazi dedicati, mai il posizionamento organico. Nessun parametro consente a un Venditore di
          ottenere un posizionamento organico migliore tramite pagamento diretto a MyCity.
        </p>
      </LegalSection>

      <LegalSection id="registrazione" heading="3. Registrazione e account">
        <p>
          Per utilizzare il Servizio devi avere almeno <strong>18 anni</strong> e creare un account
          fornendo dati veritieri, completi e aggiornati. Sei responsabile della riservatezza delle
          credenziali e di ogni attività svolta tramite il tuo account.
        </p>
        <p>
          <strong>Verifica email</strong> obbligatoria. Per Venditori e Rider è inoltre richiesta
          la <strong>verifica KYC</strong> (documento d&apos;identità, codice fiscale, P.IVA se
          applicabile, IBAN, assicurazione RC per i Rider).
        </p>
        {/* 22/8/2026 — Le caselle stavano scritte dentro il testo, su un
            dominio che non e' quello di produzione: chi scriveva non riceveva
            mai risposta. Adesso vengono dalla configurazione, e se non c'e' la
            riga non si stampa. */}
        {chiSiamo.emailSicurezza && (
          <p>
            Devi avvisarci immediatamente di ogni uso non autorizzato del tuo account scrivendo a{' '}
            <a href={`mailto:${chiSiamo.emailSicurezza}`} className="text-primary-700 underline">{chiSiamo.emailSicurezza}</a>.
          </p>
        )}
      </LegalSection>

      <LegalSection id="ordini" heading="4. Ordini e formazione del contratto">
        <p>
          {/* 5/11/2026 — Diceva «proposta di acquisto irrevocabile», ma il sito lascia annullare
              l'ordine finché il Venditore non lo accetta (dettaglio dell'ordine, stato «nuovo»). */}
          L&apos;invio dell&apos;ordine costituisce proposta di acquisto: finché il Venditore non
          l&apos;ha accettata puoi annullarla dal dettaglio dell&apos;ordine. Il contratto
          si perfeziona con l&apos;accettazione del Venditore (che può rifiutare per indisponibilità
          o motivi giustificati). Se il Venditore rifiuta, o non conferma l&apos;ordine in tempo,
          l&apos;ordine è annullato. {paragrafoDelRifiuto()}
        </p>
        {/* 30/10/2026 — Prima qui il §4 prometteva di rendere tutto il pagato: con la regola
            consegna.negozio-che-rifiuta (firmata da Nicola il 30/10) in un carrello con più negozi
            l'ordine che se ne va rende la merce e la differenza della consegna, non tutto
            (pane 15 € + frutta 12 €, consegna 4 €: tornano 16 € su 18). Prova coi centesimi:
            tests/unit/se-un-negozio-rifiuta-la-consegna-si-rifa-sui-negozi-rimasti.test.ts.
            Il testo lo genera `paragrafoDelRifiuto()` (lib/legal/promessa-cliente-assente.ts), e
            i-termini-dicono-quello-che-l-annullo-rende-davvero.test.ts lo confronta coi rimborsi veri. */}
        <p>
          {/* 5/11/2026 — Diceva «in base a peso, distanza e modalità»: il peso il conto non lo
              conosce e la distanza non cambia il prezzo. Le regole stanno nella pagina Spedizioni. */}
          I prezzi sono comprensivi di IVA. Le spese di consegna sono mostrate al checkout prima
          della conferma e seguono le regole della pagina{' '}
          <Link href="/shipping" className="text-primary-700 underline">Spedizioni</Link>.
        </p>
      </LegalSection>

      <LegalSection id="pagamenti" heading="5. Pagamenti">
        {/* 31/10/2026 (ondata 6) — Prometteva carte, Apple Pay, Google Pay, «Stripe, S.A.» e un
            incasso «in custodia» fino a 14 giorni. Al lancio si paga in contanti alla consegna; la
            carta compare solo quando la cassa la offre (fatti pagamenti.al-lancio e
            pagamenti.bonifico-contanti-al-negozio). Il testo segue i metodi del checkout. */}
        <p>
          Modalità accettate: {conCarta ? <>pagamento in contanti alla consegna oppure con carta di credito o debito al momento dell&apos;ordine</> : <>pagamento in contanti alla consegna</>}.
          Si può pagare solo con i metodi proposti al momento dell&apos;ordine.
        </p>
        {/* 26/11/2026 — Diceva che il Rider consegna i contanti a MyCity: in realtà se ne tiene
            prima il compenso della consegna e versa il resto (compensoDalContante in lib/shipping.ts). */}
        <p>
          I contanti li riceve il Rider alla consegna: ne trattiene il proprio compenso per la
          consegna e consegna il resto a MyCity.{' '}
          {/* 27/11/2026 — Non diceva cosa succede quando il contante non copre il compenso (credito
              MyCity scalato dal totale): il Rider se ne tiene solo quanto ha in mano e il resto gli
              arriva per bonifico (compensoDalContante → residuoDovutoCents in lib/shipping.ts). */}
          Se il contante da pagare alla consegna è meno del compenso del Rider (per esempio perché
          l&apos;Acquirente ha usato il credito MyCity, anche fino ad azzerare il totale), il Rider
          trattiene solo il contante che riceve e la parte di compenso che manca gliela versa MyCity
          con un bonifico, come gli altri compensi. MyCity versa al
          Venditore quanto gli spetta, al netto della commissione di servizio, con un bonifico
          <strong> ogni lunedì</strong> per le consegne della settimana precedente.
        </p>
        {conCarta && (
          <p>
            I pagamenti con carta sono gestiti da Stripe Payments Europe Ltd., fornitore di servizi
            di pagamento autorizzato: MyCity non vede né conserva i dati della carta. La parte del
            Venditore, al netto della commissione di servizio, gli viene trasferita dopo la
            conferma di consegna.
          </p>
        )}
        {/* 26/11/2026 — Mandava a chiedere al Venditore la fattura «dell'ordine», consegna
            compresa. Ma la consegna («Consegna MyCity») la incassa MyCity, non il negozio: il
            Venditore non la può documentare. Qui si dice chi incassa cosa, senza promettere un
            documento per la consegna che oggi non nasce (quello lo decide Nicola). */}
        <p>
          <strong>Documenti fiscali</strong>: MyCity è un intermediario e <strong>non emette
          fatture</strong> per i prodotti. Ogni adempimento fiscale relativo alla vendita dei
          prodotti (ricevuta, fattura, ecc.) è di esclusiva responsabilità del Venditore, secondo
          la normativa applicabile. L&apos;Acquirente che necessiti di una fattura per i prodotti
          deve richiederla direttamente al Venditore. Le spese di consegna invece le incassa
          MyCity, non il Venditore: non fanno parte della vendita del negozio e il Venditore non
          le documenta. Per le spese di consegna rivolgiti a MyCity, non al Venditore.
        </p>
      </LegalSection>

      {/* 8/9/2026 — Il §6 non si scrive più a mano. Qui c'era una promessa che il
          sito non sapeva mantenere: tre telefonate e un rimborso al netto della
          consegna, mentre nel codice l'esito «cliente assente» non esiste, i
          tentativi non li registra nessuno e l'annullamento restituisce tutto.
          Adesso il testo lo genera `paragrafiConsegne()` da quello che il codice
          sa fare: la clausola della trattenuta ricompare da sé il giorno in cui
          l'esito, la prova dei tentativi e il rimborso al netto esistono tutti e
          tre. Vedi lib/legal/promessa-cliente-assente.ts. */}
      <LegalSection id="consegne" heading="6. Consegne">
        {paragrafiConsegne().map((testo) => (
          <p key={testo.slice(0, 48)}>{testo}</p>
        ))}
      </LegalSection>

      <LegalSection id="recesso" heading="7. Diritto di recesso (consumatori)">
        <p>
          Ai sensi degli artt. 52 e ss. del D.Lgs. 206/2005 (Codice del Consumo), l&apos;Acquirente
          che agisce come consumatore ha diritto di recedere dal contratto entro{' '}
          <strong>14 giorni</strong> dalla consegna, senza necessità di motivare la richiesta.
        </p>
        <p className="max-w-aurea">
          {/* R04-001 — Il calcolo (lib/ordini/termine-del-recesso.ts) sposta già la scadenza: il testo lo dice.
              Testo legale: da guardare all'unione. */}
          Se l&apos;ultimo di questi giorni cade di sabato, di domenica o in un giorno festivo a
          Piacenza (le feste nazionali, il lunedì dell&apos;Angelo e il 4 luglio, Sant&apos;Antonino),
          il termine finisce con la fine del primo giorno lavorativo successivo.
        </p>
        <p>
          {/* 31/10/2026 (ondata 6) — Fatto legale.recesso-esclusi: i freschi e il fatto su ordinazione,
              detti con i nomi che il cliente riconosce. */}
          Sono esclusi dal recesso, ai sensi dell&apos;art. 59 Cod. Cons.: prodotti deperibili
          (pane, dolci, salumi, latticini e gli altri freschi), prodotti fatti su ordinazione,
          prodotti confezionati su misura o personalizzati, prodotti sigillati (per igiene) aperti
          dopo la consegna, beni che dopo la consegna risultino mescolati con altri beni in modo
          non separabile, contenuti digitali forniti su supporto non materiale dopo l&apos;avvio
          dell&apos;esecuzione.
        </p>
        <p>
          Per esercitare il recesso usa il flusso &quot;Richiedi reso&quot; nel dettaglio ordine
          {' '}o scrivi a <a href={`mailto:${emailRecesso}`} className="text-primary-700 underline">{emailRecesso}</a>.
          Le spese di restituzione sono a carico dell&apos;Acquirente salvo prodotto difettoso o
          errore del Venditore.
        </p>
        <p>
          {/* 17/10/2026 — Diceva «entro 14 giorni dalla ricezione della merce restituita»,
              mentre FAQ e pagina Resi dicono «da quando ci comunichi il recesso»: il contratto
              e la FAQ davano due scadenze diverse per lo stesso rimborso. Per il Codice del
              Consumo (art. 56) i 14 giorni partono dal recesso; la merce indietro, o la prova
              della spedizione, è solo la ragione per cui possiamo aspettare (comma 3). Le
              stesse parole della FAQ, che rilegge il legale. */}
          Il rimborso è effettuato entro 14 giorni da quando ci comunichi il recesso, con lo
          stesso mezzo di pagamento usato per l&apos;acquisto. Possiamo aspettare di avere indietro
          la merce, o la prova che l&apos;hai spedita.
          {/* 17/10/2026 — Decisione di Nicola («Semplifica»): i contanti tornano con un
              bonifico fatto a mano, l'IBAN lo chiede l'email del rimborso. Senza costi per
              il consumatore: è la condizione dell'art. 56, comma 1, per un mezzo diverso.
              Testo legale: lo rilegge il legale prima dell'unione. */}{' '}
          Per gli ordini pagati in contanti alla consegna, il rimborso avviene con bonifico bancario,
          senza costi a tuo carico, sul conto che ci indichi rispondendo alla nostra email. La parte
          pagata con il credito MyCity torna come credito MyCity.
        </p>

        {/* 22/8/2026 — Il modulo di recesso tipo mancava. L'allegato I, parte B
            del Codice del Consumo dice che il venditore lo deve MOSTRARE, non
            che il consumatore lo deve usare: il pulsante «Richiedi reso» resta
            la strada comoda, questo è il testo che chi vuole può copiare. */}
        <div className="mt-4 rounded-xl border border-cream-300 bg-cream-50 p-4">
          <h3 className="font-semibold text-ink-900 mb-2">Modulo di recesso tipo</h3>
          <p className="text-sm text-ink-600 mb-3">
            Non sei obbligato a usarlo: il modo più veloce resta il pulsante &quot;Richiedi
            reso&quot; nel dettaglio dell&apos;ordine. Se preferisci scrivere, copia questo testo.
          </p>
          {/* 5/11/2026 — Le righe di puntini (59 caratteri senza spazi) allargavano tutta la pagina
              sul telefono: puntini più corti, e si va a capo anche dentro una riga lunga. */}
          <pre className="whitespace-pre-wrap [overflow-wrap:anywhere] max-w-full text-sm text-ink-800 font-mono leading-relaxed">
{`Destinatario: ${destinatarioRecesso}${chiSiamo.indirizzo ? `, ${chiSiamo.indirizzo}` : ''}
Email: ${emailRecesso}

Con la presente notifico il recesso dal mio contratto di vendita
dei seguenti beni:

  ..........................

Ordine n. ..................
Ordinato il ................ / Ricevuto il ........

Nome del consumatore:
..........................
Indirizzo del consumatore:
..........................

Firma (solo se il modulo è inviato su carta):
..........................

Data: ..................`}
          </pre>
        </div>
      </LegalSection>

      <LegalSection id="garanzia" heading="8. Garanzia legale di conformità">
        <p>
          Per i consumatori si applica la <strong>garanzia legale di conformità di 24 mesi</strong>{' '}
          (D.Lgs. 170/2021). In caso di difetto, l&apos;Acquirente ha diritto, a sua scelta, alla
          riparazione o sostituzione gratuita; se non possibili, alla riduzione del prezzo o
          risoluzione del contratto.
        </p>
      </LegalSection>

      <LegalSection id="venditori" heading="9. Obblighi dei Venditori">
        <p>I Venditori si impegnano a:</p>
        <ul className="list-disc list-inside space-y-1">
          <li>pubblicare informazioni veritiere, complete e non ingannevoli;</li>
          <li>rispettare la normativa fiscale ed emettere in proprio la documentazione richiesta (ricevuta/fattura) secondo la legge applicabile;</li>
          <li>garantire la conformità dei prodotti e rispondere della garanzia legale;</li>
          <li>evadere gli ordini entro i tempi indicati o, in caso di impossibilità, annullarli tempestivamente;</li>
          <li>non vendere prodotti contraffatti, illegali o vietati ai minori senza adeguati controlli;</li>
          <li>collaborare nella gestione di dispute, resi e reclami.</li>
        </ul>
        <p>
          {/* 31/10/2026 (ondata 6) — Diceva «IVA esclusa» mentre le pagine del negozio dicevano «IVA
              inclusa» (fatti pricing.commissione e pricing.abbonamento): la percentuale, l'IVA e il
              canone si leggono dalle stesse costanti delle pagine. 28/11/2026 (R13-022): la dicitura
              sull'IVA resta neutra finché il commercialista non conferma il regime. */}
          La <strong>commissione di servizio</strong> trattenuta da MyCity è{' '}
          {COMMISSIONE_DEL_PERCENTO} del subtotale dei prodotti venduti tramite il Servizio,{' '}
          {IVA_SULLA_COMMISSIONE}; non si applica alle spese di spedizione né alla quota di
          consegna. {CANONE_NEGOZI} Eventuali variazioni saranno comunicate con preavviso di 30
          giorni come da art. 15.
        </p>
        {/* 6/9/2026 — I dati dei clienti mancavano dagli obblighi del negozio.
            L'informativa promette all'Acquirente «li condividiamo solo con il
            negozio e il rider necessari al tuo ordine», ma qui, dove il
            Venditore accetta le regole, non c'era una riga che glielo
            imponesse: nessun limite d'uso, nessun divieto di pubblicita' o di
            cessione, nessun obbligo di cancellare. Il negozio ha anche una
            pagina «Clienti» con nome e storico degli ordini. */}
        <p>
          <strong>Dati dei clienti.</strong> Per ogni ordine il Venditore riceve nome,
          telefono e indirizzo dell&apos;Acquirente. Su quei dati è titolare autonomo del
          trattamento e si impegna a: usarli solo per preparare, consegnare e assistere
          quell&apos;ordine, compresi resi, reclami e obblighi di legge (fiscali e
          contabili); non usarli per pubblicità, newsletter o altri messaggi promozionali
          senza un consenso raccolto in proprio; non cederli né comunicarli ad altri,
          salvo obbligo di legge; cancellarli quando non servono più. Il mancato rispetto
          di questi impegni è motivo di sospensione o chiusura dell&apos;account Venditore.
        </p>
      </LegalSection>

      <LegalSection id="rider" heading="10. Obblighi dei Rider">
        <p>
          I Rider operano come lavoratori autonomi o parasubordinati. Devono essere in possesso
          di assicurazione RC, patente di guida valida (se applicabile), idoneità sanitaria (se
          consegnano alimenti), e rispettare il codice della strada e le norme di igiene.
        </p>
        {/* 6/9/2026 — Stessa lacuna del punto 9: il Rider vede il telefono e
            l'indirizzo di casa dell'Acquirente, e fra i suoi obblighi non
            c'era nessuna riga sull'uso di quei dati. */}
        <p>
          <strong>Dati dei clienti.</strong> Per ogni consegna il Rider riceve nome,
          telefono e indirizzo dell&apos;Acquirente. Su quei dati è titolare autonomo del
          trattamento e si impegna a: usarli solo per portare a termine quella consegna e
          per gli obblighi di legge; non contattare l&apos;Acquirente per motivi diversi
          dalla consegna; non usarli per pubblicità e non cederli a nessuno; non
          conservarli sul proprio telefono, in appunti o in fotografie, una volta chiusa
          la consegna. Il mancato rispetto di questi impegni è motivo di sospensione o
          chiusura dell&apos;account Rider.
        </p>
      </LegalSection>

      <LegalSection id="contenuti-utenti" heading="11. Contenuti pubblicati dagli utenti">
        <p>
          Recensioni, foto e domande pubblicate dagli Utenti devono essere veritieri, originali e
          non lesivi di diritti di terzi. MyCity si riserva il diritto di moderare, oscurare o
          rimuovere contenuti contrari ai presenti Termini, alla legge o al buon costume.
        </p>
        <p>
          Pubblicando Contenuti concedi a MyCity una licenza non esclusiva, gratuita e mondiale
          per ospitarli, riprodurli e mostrarli all&apos;interno del Servizio.
        </p>
      </LegalSection>

      <LegalSection id="condotte-proibite" heading="12. Contenuti e condotte proibiti">
        <p>È vietato:</p>
        <ul className="list-disc list-inside space-y-1">
          <li>pubblicare contenuti illegali, contraffatti, offensivi, ingannevoli, discriminatori;</li>
          <li>tentare di aggirare i sistemi di sicurezza o di rate limiting;</li>
          <li>effettuare scraping massivo del catalogo o reverse engineering;</li>
          <li>creare account multipli per ottenere bonus o ingannare il sistema referral;</li>
          <li>utilizzare il Servizio per attività di riciclaggio o finanziamento di attività illecite.</li>
        </ul>
        <p>
          La violazione comporta sospensione o cancellazione dell&apos;account, oltre ad azioni
          legali e segnalazione alle autorità competenti.
        </p>
      </LegalSection>

      <LegalSection id="responsabilita" heading="13. Limitazione di responsabilità">
        <p>
          MyCity fornisce il Servizio &quot;as is&quot; e non garantisce continuità ininterrotta o
          assenza di errori. Nei limiti consentiti dalla legge, MyCity non è responsabile per:
          (a) la qualità, conformità o sicurezza dei prodotti venduti dai Venditori;
          (b) eventuali ritardi nelle consegne; (c) danni indiretti, perdita di profitti o dati
          derivanti dall&apos;uso del Servizio.
        </p>
        <p>
          Resta ferma la responsabilità inderogabile di MyCity per dolo o colpa grave, danni alla
          persona e violazioni dei diritti dei consumatori.
        </p>
      </LegalSection>

      <LegalSection id="cessazione" heading="14. Sospensione e cessazione">
        <p>
          MyCity può sospendere o chiudere il tuo account, dandone comunicazione, in caso di:
          (a) violazione dei Termini; (b) attività sospette di frode; (c) ordini interrogazione di
          autorità competenti. Puoi cancellare il tuo account in qualsiasi momento dalla pagina
          <Link href="/profile/settings" className="text-primary-700 underline"> Impostazioni</Link>.
        </p>
      </LegalSection>

      {/* 22/8/2026 — Prima qui c'era scritto «possiamo modificare i presenti
          Termini in qualsiasi momento» e che continuare a usare il sito vale
          come accettazione. Una clausola così, in un contratto con un
          consumatore, è di quelle che un giudice può dichiarare nulle: non
          dice PERCHÉ le condizioni possono cambiare, e fa valere il silenzio
          come un sì. Adesso i motivi sono elencati, e chi non ci sta se ne va
          senza pagare niente. */}
      <LegalSection id="modifiche" heading="15. Modifiche ai Termini">
        <p>
          Possiamo modificare questi Termini per un motivo <strong>giustificato</strong>: una legge
          nuova o un provvedimento di un&apos;autorità; un cambiamento tecnico o di costo dei
          fornitori da cui dipendiamo (pagamenti, consegne, hosting); l&apos;introduzione di
          funzioni nuove o la chiusura di funzioni esistenti; la correzione di errori materiali.
        </p>
        <p>
          Le modifiche sostanziali te le comunichiamo con <strong>30 giorni</strong> di preavviso,
          via email e con un avviso nel sito, e la comunicazione dice cosa cambia e perché.
        </p>
        <p>
          Se non accetti la modifica <strong>puoi recedere senza costi e senza motivazione</strong>
          entro la data di entrata in vigore, scrivendoci o cancellando l&apos;account dalle
          <Link href="/profile/settings" className="text-primary-700 underline"> Impostazioni</Link>.
          Gli ordini già effettuati restano regolati dalle condizioni in vigore quando li hai fatti.
        </p>
        <p className="text-sm text-ink-600">
          Per i venditori professionali il preavviso di 30 giorni e l&apos;indicazione dei motivi
          sono quelli previsti dal Regolamento europeo 2019/1150 sui rapporti fra piattaforme e
          imprese.
        </p>
      </LegalSection>

      <LegalSection id="odr" heading="16. Se qualcosa non va: reclami e controversie">
        {/* 22/8/2026 — Qui si mandavano i consumatori alla piattaforma ODR
            europea, che la Commissione ha spento il 20 luglio 2025. Un link a
            una pagina morta dentro la sezione «cosa fare se abbiamo un
            problema» è peggio di non avere la sezione: chi ci prova ci sbatte
            contro nel momento in cui è già arrabbiato. */}
        <p>
          <strong>Prima cosa: scrivici.</strong> Quasi tutto si risolve così.
          {chiSiamo.emailReclami ? (
            <>
              {' '}Manda un&apos;email a{' '}
              <a href={`mailto:${chiSiamo.emailReclami}`} className="text-primary-700 underline">{chiSiamo.emailReclami}</a>
              {' '}spiegando cosa è successo e allegando il numero dell&apos;ordine.
            </>
          ) : (
            <> Usa il modulo nella pagina <Link href="/contact" className="text-primary-700 underline">Contatti</Link>, indicando il numero dell&apos;ordine.</>
          )}
          {' '}Ti rispondiamo entro <strong>5 giorni lavorativi</strong>. Se la risposta richiede
          più tempo te lo diciamo, con una data.
        </p>
        <p>
          <strong>Se la risposta non ti soddisfa.</strong> La piattaforma europea di risoluzione
          delle controversie online (ODR) <strong>non è più attiva</strong>: la Commissione europea
          l&apos;ha chiusa il 20 luglio 2025. Restano queste strade, tutte facoltative e nessuna
          obbligatoria prima di rivolgersi a un giudice:
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            la <strong>conciliazione paritetica</strong> davanti a un organismo iscritto
            nell&apos;elenco ADR tenuto dal Ministero delle Imprese e del Made in Italy;
          </li>
          <li>
            la <strong>mediazione civile</strong> presso un organismo iscritto al registro del
            Ministero della Giustizia;
          </li>
          <li>
            una segnalazione all&apos;<strong>Autorità Garante della Concorrenza e del Mercato</strong>
            {' '}(AGCM) o all&apos;associazione dei consumatori che preferisci.
          </li>
        </ul>
        <p className="text-sm text-ink-600">
          MyCity non ha ancora aderito a uno specifico organismo ADR. La legge lo consente: quando
          lo faremo, il nome dell&apos;organismo comparirà qui e te lo comunicheremo.
        </p>
      </LegalSection>

      <LegalSection id="segnalazioni" heading="16-bis. Contenuti illeciti, moderazione e riesame">
        {/* 22/8/2026 — Questa sezione non c'era, e con lei non c'era nemmeno il
            canale. Il regolamento europeo sui servizi digitali chiede tre cose
            a chi ospita contenuti di terzi: un modo per segnalare, un punto di
            contatto dichiarato, e criteri di moderazione con un percorso di
            riesame per chi viene sospeso. Qui ci sono tutte e tre. */}
        <p>
          Su ogni scheda prodotto e su ogni pagina negozio trovi il comando{' '}
          <strong>«Segnala questo contenuto»</strong>. Puoi usarlo anche senza avere un account.
          Ogni segnalazione viene esaminata da una persona: se lasci un recapito ti scriviamo{' '}
          <strong>com&apos;è andata e perché</strong>, anche quando decidiamo di non intervenire.
        </p>
        {/* 5/11/2026 — Senza la variabile NEXT_PUBLIC_TITOLARE_EMAIL_SEGNALAZIONI la riga non si
            stampava, e il riesame più sotto mandava a un punto di contatto «qui sopra» che non
            c'era. Senza casella dedicata il punto di contatto è la pagina contatti. */}
        <p>
          Punto di contatto per utenti e autorità:{' '}
          {chiSiamo.emailSegnalazioni ? (
            <a href={`mailto:${chiSiamo.emailSegnalazioni}`} className="text-primary-700 underline">{chiSiamo.emailSegnalazioni}</a>
          ) : (
            <Link href="/contact" className="text-primary-700 underline">la pagina contatti</Link>
          )}
          . La lingua di comunicazione è l&apos;italiano.
        </p>
        <p>
          <strong>Cosa rimuoviamo.</strong> Prodotti contraffatti o che violano un marchio, prodotti
          vietati o pericolosi, descrizioni ingannevoli su prezzo, origine o disponibilità, contenuti
          offensivi o molesti, recensioni non genuine.
        </p>
        <p>
          <strong>Cosa succede al Venditore.</strong> Le misure sono graduali: avviso, rimozione della
          singola scheda, sospensione della vendita, chiusura del negozio in caso di violazioni gravi o
          ripetute. Ogni misura viene comunicata <strong>per iscritto e motivata</strong>, indicando il
          contenuto e la ragione.
        </p>
        <p>
          <strong>Riesame.</strong> Il Venditore può chiedere il riesame della misura entro{' '}
          <strong>14 giorni</strong> dalla comunicazione, rispondendo alla stessa comunicazione o
          scrivendo al punto di contatto qui sopra. Il riesame è svolto da una persona diversa da chi
          ha deciso e ha esito entro <strong>14 giorni</strong>. Restano impregiudicate le vie
          giudiziarie e la risoluzione stragiudiziale delle controversie.
        </p>
      </LegalSection>

      <LegalSection id="legge" heading="17. Legge applicabile e foro competente">
        <p>
          I presenti Termini sono regolati dalla <strong>legge italiana</strong>. Per le controversie
          con consumatori è competente in via esclusiva il foro del luogo di residenza o domicilio
          del consumatore. Per le controversie con professionisti è competente il <strong>Foro di
          Piacenza</strong>.
        </p>
      </LegalSection>

      <LegalSection id="contatti" heading="18. Contatti">
        <p>
          Per domande sui Termini
          {chiSiamo.emailLegale && (
            <> scrivi a <a href={`mailto:${chiSiamo.emailLegale}`} className="text-primary-700 underline">{chiSiamo.emailLegale}</a> oppure</>
          )}{' '}
          utilizza la <Link href="/contact" className="text-primary-700 underline">pagina contatti</Link>.
        </p>
      </LegalSection>

      {/* 5/11/2026 — Qui c'era un riquadro pubblico «Avviso legale» con una nota interna: il
          documento è un modello di partenza (Cod. Cons., GDPR, P2B Regulation, D.Lgs. 170/2021) e
          prima del lancio va validato da un avvocato esperto in diritto del consumo e marketplace
          digitali. La nota resta qui; la validazione è un passo di Nicola. */}
    </LegalLayout>
  );
}
