import Link from 'next/link';
import { LegalLayout, LegalSection } from '@/components/ui/LegalLayout';
import { altriCanaliDelTitolare, stradaDeiDiritti, titolare } from '@/lib/legal/titolare';
import {
  GIORNI_DOCUMENTI_ISCRIZIONE_A_META,
  MESI_DEI_MESSAGGI_DEI_CONTATTI,
  MESI_DEL_REGISTRO_DELLE_AZIONI,
  MESI_DEL_RIASSUNTO_DI_SORVEGLIANZA,
} from '@/lib/privacy/potature-ritenzione';
import {
  DOVE_CHIEDIAMO_L_IBAN,
  L_AVVISO_A_CHI_PAGA,
  PERCHE_TENIAMO_L_IBAN,
  QUANTO_TENIAMO_L_IBAN,
} from '@/lib/privacy/iban-per-email';

export const metadata = {
  title: 'Informativa sulla privacy · MyCity',
  description: 'Come trattiamo i tuoi dati personali ai sensi del Regolamento UE 2016/679 (GDPR).',
  alternates: { canonical: '/privacy' },
  openGraph: {
    title: 'Informativa sulla privacy · MyCity',
    description: 'Come trattiamo i tuoi dati personali ai sensi del GDPR.',
    type: 'website',
    locale: 'it_IT',
    siteName: 'MyCity',
    url: '/privacy',
    // 5/11/2026 — Un openGraph proprio sostituisce quello del sito: senza `images` il link in chat usciva senza copertina.
    images: ['/opengraph-image'],
  },
};

const VERSION = '2.0';
const EFFECTIVE_DATE = '1 novembre 2026';

const TOC = [
  { id: 'titolare', label: 'Titolare del trattamento' },
  { id: 'dati', label: 'Dati raccolti' },
  { id: 'finalita', label: 'Finalità e conservazione' },
  { id: 'destinatari', label: 'Destinatari dei dati' },
  { id: 'diritti', label: 'I tuoi diritti' },
  { id: 'sicurezza', label: 'Misure di sicurezza' },
  { id: 'data-breach', label: 'Data breach' },
  { id: 'cookie', label: 'Cookie' },
  { id: 'modifiche', label: 'Modifiche' },
  { id: 'attivita-da-visitare', label: 'Le attività che andiamo a trovare' },
];

export default function PrivacyPage() {
  const ownerData = titolare();
  // 27/8/2026 (R053) — dove si scrive per esercitare i propri diritti. Se la
  // casella della privacy non e' configurata, l'indirizzo scritto nel codice
  // non riceve niente: meglio mandare al modulo dei contatti, che qualcuno
  // legge davvero, che promettere una risposta che non arrivera' mai.
  // 27/11/2026 — E il modulo solo se arriva: tutte le sezioni leggono `stradaDeiDiritti`.
  const strada = stradaDeiDiritti(ownerData);
  // 28/11/2026 (onda 3, R02-005) — PEC e posta, quando ci sono, sono canali veri accanto al modulo.
  const altri = altriCanaliDelTitolare(ownerData);
  return (
    <LegalLayout
      title="Informativa sulla privacy"
      active="/privacy"
      meta={
        <>
          Versione {VERSION} — in vigore dal {EFFECTIVE_DATE}
          <br />
          Ai sensi degli artt. 13-14 Reg. UE 2016/679 (GDPR)
          {/* 11/12/2026 — La versione resta 2.0 di proposito: è legata alla riaccettazione degli
              iscritti (lib/legal/versione.ts), e la sezione 10 parla a chi iscritto non è. */}
          <br />
          Ultimo aggiornamento: 11 dicembre 2026 (sezione 10, per le attività che andiamo a trovare)
        </>
      }
      summary="Non vendiamo i tuoi dati a terzi. Li trattiamo solo per erogare il servizio, rispettare gli obblighi di legge e — previo consenso — per il marketing. Li condividiamo con il negozio e il rider del tuo ordine e con i fornitori tecnici elencati nella sezione 4."
      toc={TOC}
    >
      <LegalSection id="titolare" heading="1. Titolare del trattamento">
        <p>
          Il titolare del trattamento è <strong>{ownerData.gestore ? `${ownerData.gestore}, che gestisce ${ownerData.denominazione}` : ownerData.denominazione}</strong>
          {ownerData.indirizzo ? <>, con sede in {ownerData.indirizzo}</> : null}
          {ownerData.partitaIva ? <>, P.IVA {ownerData.partitaIva}</> : null}.
        </p>
        <p>
          <strong>Contatti del Titolare:</strong>{' '}
          {/* 26/11/2026 — Proponeva il modulo dei contatti anche quando non arriva a nessuno
              (senza chiave di servizio e senza inoltro per email). La strada e' quella della
              sezione 5 (`stradaDeiDiritti`): il modulo solo se arriva, se no lo si dice. */}
          {strada.recapito ? (
            <a href={strada.recapito.href} className="text-primary-700 underline">{strada.recapito.testo}</a>
          ) : altri.pec || altri.posta ? null : (
            <>
              in questo momento non abbiamo un canale attivo per scriverci: è un guasto nostro, non
              tuo. Resta il reclamo al Garante (sezione 5).
            </>
          )}
          {/* 26/11/2026 — La PEC, quando c'e', e' un recapito del titolare (art. 13.1.a GDPR):
              i Termini e il piede la stampavano gia', l'informativa no. */}
          {ownerData.pec ? (
            <>
              <br />
              <strong>PEC:</strong>{' '}
              <a href={`mailto:${ownerData.pec}`} className="text-primary-700 underline">{ownerData.pec}</a>
            </>
          ) : null}
          {altri.posta ? (
            <>
              <br />
              <strong>Per posta:</strong> {altri.posta}
            </>
          ) : null}
          {ownerData.emailDpo ? (
            <>
              <br />
              <strong>Responsabile della protezione dei dati (DPO):</strong>{' '}
              <a href={`mailto:${ownerData.emailDpo}`} className="text-primary-700 underline">{ownerData.emailDpo}</a>
            </>
          ) : null}
        </p>
      </LegalSection>

      <LegalSection id="dati" heading="2. Categorie di dati trattati">
        <ul className="list-disc list-inside space-y-1">
          <li><strong>Dati anagrafici e di contatto:</strong> nome, cognome, email, telefono, indirizzo di consegna e di residenza.</li>
          <li><strong>Dati di account:</strong> credenziali (password hashata), data di registrazione, preferenze, log di accesso, indirizzo IP, user-agent.</li>
          {/* 28/11/2026 (onda3 R15-003) — L'elenco era scritto sui documenti caricati, non sui campi dei
              moduli: il modulo del fattorino (app/rider/onboarding) chiede anche data di nascita, codice
              fiscale, mezzo, targa e scadenze di patente e polizza, e la candidatura del negozio
              (app/api/seller/apply) la data di nascita di chi lo gestisce. L'art. 13 GDPR vuole le
              categorie di dati raccolte: qui ci sono tutte, e nella tabella della sezione 3 quanto restano. */}
          <li><strong>Dati di chi gestisce il negozio (Venditori):</strong> nome e cognome e data di nascita, per verificare che abbia almeno 18 anni.</li>
          <li><strong>Dati fiscali (Venditori):</strong> codice fiscale, partita IVA, ragione sociale, sede legale, PEC, codice SDI, IBAN.</li>
          <li><strong>Dati del Rider:</strong> nome e cognome, data di nascita (per verificare che abbia almeno 18 anni), codice fiscale, tipo di mezzo (bici, bici elettrica, scooter o auto), targa se il mezzo è a motore, data di scadenza della patente e della polizza RC (per sapere quando un documento non vale più).</li>
          <li><strong>Documenti d&apos;identità (KYC per Venditori/Rider):</strong> documento di riconoscimento, un selfie da confrontare col documento, patente, certificato HACCP, polizza RC — trattati e conservati con misure di sicurezza rafforzate.</li>
          <li><strong>Dati di transazione:</strong> ordini, importi, metodi di pagamento, ultime 4 cifre della carta (mai il numero completo né il CVV).</li>
          {/* 11/10/2026 (R71) — Chi paga in contanti e restituisce un prodotto
              adesso può chiedere il rimborso con un bonifico, e per farlo ci
              lascia l'IBAN. È un dato nuovo: un trattamento che non compare
              nell'informativa è un trattamento senza informativa. */}
          {/* 16/10/2026 — La riga diceva «raccolto solo nella richiesta di reso,
              conservato sulla richiesta»: per i reclami l'IBAN lo chiediamo per
              email e arriva con un messaggio dai Contatti, e non diceva quanto lo
              teniamo. Adesso dove lo chiediamo e quanto lo teniamo stanno in
              un posto solo, e questa pagina li legge da lì. */}
          {/* 17/10/2026 — Decisione di Nicola («Semplifica»): sul sito non c'è più
              un campo per l'IBAN, lo chiede l'email del rimborso. Le parole stanno
              in lib/privacy/iban-per-email.ts, con quelle dell'avviso a chi paga,
              che porta l'email del cliente. */}
          <li><strong>Dati per il rimborso con bonifico (Acquirenti, solo pagamento alla consegna):</strong> l&apos;IBAN del conto su cui vuoi ricevere il rimborso, usato solo per quel bonifico. Dove lo chiediamo: {DOVE_CHIEDIAMO_L_IBAN} Lo vede MyCity, che fa il bonifico; il Venditore no. Quanto lo teniamo è scritto nella tabella qui sotto. {L_AVVISO_A_CHI_PAGA}</li>
          <li><strong>Dati di geolocalizzazione:</strong> posizione del Rider durante la consegna; indirizzo di consegna; posizione approssimativa dell&apos;Acquirente per la funzione &quot;Vicino a te&quot; (solo previo consenso esplicito).</li>
          <li><strong>Contenuti generati dall&apos;utente:</strong> recensioni, foto, messaggi nelle chat ordine.</li>
          {/* 27/8/2026 (R058) — Mancavano, ed è il dato più intrusivo che
              raccogliamo dopo la posizione del Rider: alla consegna in contanti
              il Rider fotografa i contanti e «il pacco lasciato», che nella
              pratica è l'ingresso di casa del cliente. Un trattamento che non
              compare nell'informativa è un trattamento senza informativa. */}
          <li><strong>Prove di consegna (solo pagamento alla consegna):</strong> fotografia del contante ricevuto, fotografia del pacco consegnato (che può ritrarre l&apos;ingresso dell&apos;abitazione) e firma per ricevuta, scattate dal Rider al momento della consegna.</li>
          {/* 6/9/2026 — LE NOTIFICHE DEL BROWSER NON ERANO DICHIARATE DA NESSUNA
              PARTE. Chi accende gli avvisi ci lascia l'indirizzo del servizio
              push del suo telefono, due chiavi di cifratura e la stringa del
              programma di navigazione: e' l'impronta di un dispositivo, e la
              parola «push» in questa pagina non compariva. Un trattamento che
              non compare nell'informativa e' un trattamento senza informativa. */}
          <li><strong>Iscrizione alle notifiche push:</strong> indirizzo del servizio push del browser (endpoint di Apple, Google o Mozilla), le due chiavi di cifratura del dispositivo e la stringa del programma di navigazione (user-agent) — raccolti solo se attivi le notifiche, e cancellati quando le disattivi o quando il servizio push ci dice che quel dispositivo non esiste più.</li>
          <li><strong>Dati di navigazione:</strong> pagine visitate, click, tempo di permanenza (se attivi i cookie analytics).</li>
          {/* 13/11/2026 (R21-012) — Gli «Ultimi visti» sono legati all'account e non comparivano. */}
          <li><strong>Prodotti che hai guardato («Ultimi visti»):</strong> se hai fatto l&apos;accesso e attivi i cookie analytics, i prodotti che apri e quando, per mostrarteli di nuovo nel riquadro «Ultimi visti».</li>
          {/* 13/11/2026 (R21-007) — Le segnalazioni non comparivano: né come dato raccolto né come
              finalità. Chi segnala può lasciare email e testo anche senza account. */}
          <li><strong>Segnalazioni di contenuti illeciti:</strong> il motivo, il testo che scrivi, se li dai il tuo nome e la dichiarazione di buona fede (vanno in testa al testo) e, se la lasci, la tua email, per scriverti della segnalazione e del suo esito; se hai fatto l&apos;accesso, anche il collegamento al tuo account.</li>
        </ul>
      </LegalSection>

      <LegalSection id="finalita" heading="3. Finalità, basi giuridiche e periodi di conservazione">
        {/* 5/11/2026 — Il contenitore che scorre di lato deve ricevere il fuoco: da
            tastiera le colonne a destra non si leggevano. */}
        <div
          className="overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-700"
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- un contenitore che scorre deve ricevere il fuoco (WCAG 2.1.1, axe scrollable-region-focusable)
          tabIndex={0}
          role="region"
          aria-label="Tabella delle finalità e della conservazione (scorre di lato)"
        >
          <table className="min-w-full border border-cream-300 text-sm">
            <thead className="bg-cream-50">
              <tr>
                <th className="border px-3 py-2 text-left">Finalità</th>
                <th className="border px-3 py-2 text-left">Base giuridica</th>
                <th className="border px-3 py-2 text-left">Conservazione</th>
              </tr>
            </thead>
            <tbody>
              <tr><td className="border px-3 py-2">Creazione e gestione account</td><td className="border px-3 py-2">Esecuzione contratto (art. 6.1.b GDPR)</td><td className="border px-3 py-2">Fino a cancellazione account</td></tr>
              <tr><td className="border px-3 py-2">Esecuzione ordini e consegne</td><td className="border px-3 py-2">Esecuzione contratto</td><td className="border px-3 py-2">10 anni (obblighi fiscali)</td></tr>
              <tr><td className="border px-3 py-2">Fatturazione e contabilità</td><td className="border px-3 py-2">Obbligo di legge (art. 6.1.c)</td><td className="border px-3 py-2">10 anni (art. 2220 c.c.)</td></tr>
              {/* 5/11/2026 — Diceva «10 anni dalla cessazione rapporto»: il sito invece toglie i
                  documenti dei respinti a 90 giorni, quelli delle iscrizioni lasciate a metà a
                  30 e tutti alla cancellazione dell'account (lib/privacy/potature-ritenzione.ts,
                  lib/account/cancellazione.ts). La conservazione dice quello che il codice fa;
                  finalità e base giuridica restano da far rivedere a un legale.
                  13/11/2026 (R21-009) — Diceva anche «antiriciclaggio» e «Obbligo di legge»: un
                  marketplace non risulta fra i soggetti obbligati alla normativa antiriciclaggio, e
                  nessun codice tiene i documenti per quell'obbligo. Finalità e base giuridica sono la
                  bozza del registro dei difetti, da far validare a un legale abilitato. */}
              <tr><td className="border px-3 py-2">Verifica dell&apos;identità di Venditori e Rider (KYC)</td><td className="border px-3 py-2">Esecuzione del contratto (art. 6.1.b) e legittimo interesse alla sicurezza della piattaforma (art. 6.1.f)</td><td className="border px-3 py-2">Fino alla cancellazione dell&apos;account, quando documenti e selfie si cancellano subito; domanda respinta: 90 giorni; iscrizione lasciata a metà: {GIORNI_DOCUMENTI_ISCRIZIONE_A_META} giorni</td></tr>
              {/* 28/11/2026 (onda3 R15-003) — I campi dei moduli d'iscrizione non avevano una riga. Il tempo è
                  quello che fa il codice: stanno sul profilo (profiles) e se ne vanno con l'account
                  (lib/account/cancellazione.ts, poi il profilo cade con l'utente); la potatura dei respinti
                  toglie solo i documenti caricati. Finalità e base giuridica sono una bozza da far validare a
                  un legale abilitato, come le altre righe. */}
              <tr><td className="border px-3 py-2">Iscrizione di Venditori e Rider: dati scritti nel modulo (nome e cognome, data di nascita, codice fiscale; per il Rider anche mezzo, targa e scadenze di patente e polizza RC)</td><td className="border px-3 py-2">Esecuzione del contratto (art. 6.1.b) e legittimo interesse alla sicurezza delle consegne e della piattaforma (art. 6.1.f)</td><td className="border px-3 py-2">Fino alla cancellazione dell&apos;account, anche se la domanda viene respinta (i documenti caricati si cancellano invece nei tempi della riga qui sopra)</td></tr>
              {/* 27/8/2026 (R059) — La riga diceva 12 mesi e il lavoro notturno ne
                  applicava 14, e le righe di accesso non le cancellava mai
                  nessuno. Adesso il codice fa quello che c'è scritto qui, e
                  qui c'è scritto anche cosa succede alla scadenza: non basta
                  togliere l'indirizzo IP, la riga di accesso se ne va. */}
              <tr><td className="border px-3 py-2">Sicurezza, anti-frode</td><td className="border px-3 py-2">Legittimo interesse (art. 6.1.f)</td><td className="border px-3 py-2">12 mesi: dopo, i log di accesso vengono cancellati e l&apos;indirizzo IP azzerato</td></tr>
              {/* 28/11/2026 (onda 3, R02-006) — Il registro delle azioni (audit_logs) non aveva una riga:
                  nessun tempo dichiarato, e i nomi di account cancellati restavano lì. I mesi sono quelli
                  della potatura notturna (MESI_DEL_REGISTRO_DELLE_AZIONI e MESI_DEL_RIASSUNTO_DI_SORVEGLIANZA
                  in lib/privacy/potature-ritenzione.ts). Finalità e base giuridica sono una bozza da far
                  validare a un legale abilitato, come le altre righe. */}
              <tr><td className="border px-3 py-2">Registro delle azioni sul sito (chi ha fatto cosa e quando: approvazioni, sospensioni, documenti caricati, rimborsi)</td><td className="border px-3 py-2">Legittimo interesse a poter rendere conto delle decisioni prese e alla sicurezza della piattaforma (art. 6.1.f)</td><td className="border px-3 py-2">Chi, cosa e quando restano; indirizzo IP, programma di navigazione e dettagli dell&apos;azione vengono azzerati dopo {MESI_DEL_REGISTRO_DELLE_AZIONI} mesi (nella copia di sorveglianza i dettagli dopo {MESI_DEL_RIASSUNTO_DI_SORVEGLIANZA} mesi). Fa eccezione il codice del conto Stripe collegato di un negozio o di un fattorino che ha cancellato l&apos;account: resta finché il conto non viene chiuso, perché senza quel codice non si può chiudere</td></tr>
              <tr><td className="border px-3 py-2">Newsletter e marketing</td><td className="border px-3 py-2">Consenso (art. 6.1.a)</td><td className="border px-3 py-2">Fino a revoca consenso</td></tr>
              <tr><td className="border px-3 py-2">Analytics aggregati</td><td className="border px-3 py-2">Consenso (cookie)</td><td className="border px-3 py-2">14 mesi</td></tr>
              {/* 13/11/2026 (R21-012) — Gli «Ultimi visti» restavano per sempre e anche dopo la revoca.
                  I mesi sono quelli della potatura notturna (MESI_DEGLI_ULTIMI_VISTI in
                  lib/privacy/potature-ritenzione.ts); la cancellazione alla revoca la fa il database
                  quando registra il «no» (migrations/450). La prova riparazione-r21-ultimi-visti li
                  confronta. */}
              <tr><td className="border px-3 py-2">«Ultimi visti» (prodotti che hai guardato)</td><td className="border px-3 py-2">Consenso (cookie analytics)</td><td className="border px-3 py-2">14 mesi dall&apos;ultima volta che hai aperto il prodotto; cancellati subito se togli il consenso ai cookie analytics mentre hai fatto l&apos;accesso</td></tr>
              {/* #75 — La posizione del fattorino durante la consegna veniva
                  raccolta di continuo e non compariva in nessuna riga di questa
                  tabella: nessuna base giuridica dichiarata, nessun tempo di
                  conservazione. È il trattamento più invasivo che facciamo, ed
                  è quello che mancava. */}
              <tr><td className="border px-3 py-2">Posizione del Rider durante la consegna</td><td className="border px-3 py-2">Esecuzione del contratto (art. 6.1.b) e legittimo interesse alla sicurezza e tracciabilità della consegna (art. 6.1.f)</td><td className="border px-3 py-2">Cancellata alla chiusura dell&apos;ordine</td></tr>
              {/* 27/8/2026 (R058) — Le foto della consegna non erano dichiarate da
                  nessuna parte e non le cancellava nessuno. Novanta giorni sono
                  il tempo della quadratura di cassa e di un reclamo: dopo, è la
                  fotografia di una casa e basta. */}
              <tr><td className="border px-3 py-2">Prove di consegna e d&apos;incasso (foto e firma)</td><td className="border px-3 py-2">Legittimo interesse alla prova della consegna e alla quadratura di cassa (art. 6.1.f)</td><td className="border px-3 py-2">90 giorni dalla consegna, o fino alla chiusura della contestazione</td></tr>
              {/* 27/8/2026 (R066) — Il registro dei consensi contiene indirizzo
                  IP e programma di navigazione, e non aveva nessuna riga qui.
                  Il numero di mesi vive ora in un posto solo: la funzione
                  `pota_consent_log` del database (migrations/135). */}
              <tr><td className="border px-3 py-2">Prova del consenso ai cookie (registro consensi)</td><td className="border px-3 py-2">Obbligo di rendere conto del consenso (art. 7.1)</td><td className="border px-3 py-2">La prova resta; indirizzo IP e programma di navigazione azzerati dopo 24 mesi</td></tr>
              {/* 3/9/2026 — I BUONI REGALO NON ERANO DICHIARATI DA NESSUNA PARTE.
                  Chi compra un buono scrive nome, email e un messaggio del
                  DESTINATARIO: una persona che non si è mai iscritta e che di
                  noi non sapeva niente. Le parole «regalo» e «gift» non
                  comparivano in questa pagina, e la tabella non aveva la riga:
                  un trattamento di dati di terzi senza informativa. Adesso c'è
                  scritto anche quando quei dati se ne vanno, e il codice fa
                  quello che c'è scritto (lib/account/cancellazione.ts). */}
              <tr><td className="border px-3 py-2">Buoni regalo — dati del destinatario (nome, email, messaggio)</td><td className="border px-3 py-2">Legittimo interesse a recapitare il regalo a chi è stato indicato (art. 6.1.f)</td><td className="border px-3 py-2">Nome, email e messaggio del destinatario vengono azzerati quando chi ha comprato il buono cancella il proprio account; il credito resta spendibile fino alla scadenza (2 anni). Il destinatario può chiederne la cancellazione in qualsiasi momento: il modo è scritto nell&apos;email che riceve.</td></tr>
              {/* 6/9/2026 — La riga mancava: le push partono da un lavoro
                  automatico ogni cinque minuti (app/api/cron/send-push) e
                  nessuno aveva dichiarato ne' la base giuridica ne' quanto
                  teniamo l'iscrizione. Le due basi sono diverse: lo stato
                  dell'ordine e' il contratto, la promozione e' consenso — ed e'
                  il consenso che l'interruttore in Impostazioni revoca. */}
              <tr><td className="border px-3 py-2">Notifiche push (stato dell&apos;ordine e avvisi di servizio)</td><td className="border px-3 py-2">Esecuzione del contratto (art. 6.1.b)</td><td className="border px-3 py-2">L&apos;iscrizione del dispositivo resta fino alla disattivazione delle notifiche, alla cancellazione dell&apos;account o al primo rifiuto del servizio push</td></tr>
              <tr><td className="border px-3 py-2">Notifiche push promozionali (offerte, gruppi d&apos;acquisto, newsletter)</td><td className="border px-3 py-2">Consenso (art. 6.1.a), revocabile in Impostazioni &gt; Notifiche</td><td className="border px-3 py-2">Fino a revoca del consenso o disiscrizione del dispositivo</td></tr>
              {/* 16/10/2026 — L'IBAN del rimborso non aveva una riga: nessuna base
                  giuridica e nessun tempo di conservazione, e il codice non lo
                  cancellava mai. Adesso la regola è una sola, e la scrivono qui le
                  stesse parole che stanno accanto al codice. */}
              <tr><td className="border px-3 py-2">Rimborso con bonifico (IBAN)</td><td className="border px-3 py-2">{PERCHE_TENIAMO_L_IBAN}</td><td className="border px-3 py-2">{QUANTO_TENIAMO_L_IBAN}</td></tr>
              {/* 5/11/2026 — I messaggi del modulo Contatti non avevano una riga: i 24 mesi
                  comparivano solo dentro la frase sull'IBAN. Il numero è quello della potatura. */}
              <tr><td className="border px-3 py-2">Assistenza clienti (messaggi dal modulo Contatti)</td><td className="border px-3 py-2">Legittimo interesse a rispondere e a tenere traccia delle richieste (art. 6.1.f)</td><td className="border px-3 py-2">{MESI_DEI_MESSAGGI_DEI_CONTATTI} mesi</td></tr>
              {/* 13/11/2026 (R21-010) — La chat col negozio non aveva una riga: né base giuridica né
                  tempo. Il tempo è quello che fa il codice: i messaggi cadono con l'account di chi li
                  ha scritti (messages.sender_id ON DELETE CASCADE, migrazione 026; il testo lo azzera
                  prima lib/account/cancellazione.ts) e l'anteprima della conversazione torna
                  all'ultimo messaggio rimasto (migrazione 215). Una scadenza in mesi non c'è:
                  la sceglie Nicola. */}
              <tr><td className="border px-3 py-2">Chat col negozio (messaggi fra cliente e negozio)</td><td className="border px-3 py-2">Esecuzione del contratto (art. 6.1.b)</td><td className="border px-3 py-2">Ogni messaggio resta finché chi l&apos;ha scritto non cancella il proprio account: allora viene cancellato</td></tr>
              {/* 13/11/2026 (R21-007) — L'email e il testo di chi segnala restavano per sempre, e qui
                  non c'era la riga. I mesi sono quelli della potatura notturna (lib/privacy/potature-ritenzione.ts):
                  la prova riparazione-r21-segnalazioni-email fa girare la potatura e pretende lo stesso numero. */}
              <tr><td className="border px-3 py-2">Segnalazioni di contenuti illeciti (email di contatto, nome se lo dai e testo della segnalazione)</td><td className="border px-3 py-2">Obbligo di legge: ricevere le segnalazioni e comunicarne l&apos;esito (Reg. UE 2022/2065 sui servizi digitali, artt. 16-17; art. 6.1.c GDPR)</td><td className="border px-3 py-2">12 mesi dalla decisione sulla segnalazione: dopo, email e testo vengono cancellati</td></tr>
              <tr><td className="border px-3 py-2">Gestione reclami e contenzioso</td><td className="border px-3 py-2">Legittimo interesse</td><td className="border px-3 py-2">Fino a prescrizione (10 anni)</td></tr>
            </tbody>
          </table>
        </div>
      </LegalSection>

      {/* 13/11/2026 (R21-011) — Il titolo diceva «(sub-responsabili)», ma il negozio non lo è: riceve
          i dati come titolare autonomo, ed è scritto così anche nei Termini (punto 9). */}
      <LegalSection id="destinatari" heading="4. Destinatari dei dati">
        {/* 5/11/2026 — Il riassunto in cima prometteva il negozio e il rider, e qui non
            c'erano: sono i destinatari che ricevono di più.
            13/11/2026 (R21-011) — Mancava in che ruolo li ricevono. Il negozio è titolare autonomo
            (Termini, punto 9). Il ruolo del Rider no: i Termini (punto 10) dicono «titolare
            autonomo», il registro dei difetti «per conto di MyCity»; lo decide Nicola col legale. */}
        <p>
          <strong>Il negozio da cui compri</strong> riceve nome, telefono, indirizzo e note di consegna, solo
          per il tuo ordine. Su questi dati è titolare autonomo del trattamento: li usa per preparare,
          consegnare e assistere quell&apos;ordine, compresi resi, reclami e obblighi fiscali e contabili,
          con gli impegni scritti nei <Link href="/terms" className="text-primary-700 underline">Termini di servizio</Link>.
        </p>
        <p>
          <strong>Il Rider che consegna</strong> riceve gli stessi dati, solo per quella consegna.
        </p>
        <p>
          I tuoi dati sono trattati da fornitori esterni che operano come Responsabili del
          trattamento ex art. 28 GDPR, vincolati da accordo DPA:
        </p>
        <ul className="list-disc list-inside space-y-1">
          {/* 5/11/2026 — Diceva «Stati Uniti»: il database di produzione sta a Parigi (eu-west-3). */}
          <li><strong>Supabase Inc.</strong> (dati ospitati nell&apos;Unione europea, a Parigi; eventuali accessi dagli Stati Uniti coperti da Standard Contractual Clauses) — hosting database, autenticazione, storage.</li>
          <li><strong>Stripe Payments Europe Ltd.</strong> (Irlanda) — gestione pagamenti elettronici, PSP autorizzato.</li>
          <li><strong>Resend Inc.</strong> (Stati Uniti — SCC) — invio email transazionali.</li>
          <li><strong>Cloudflare Inc.</strong> (Stati Uniti — SCC) — CDN, protezione DDoS, CAPTCHA.</li>
          <li><strong>Anthropic PBC</strong> (Stati Uniti — SCC) — funzionalità AI del marketplace: miglioramento descrizioni prodotto, analisi immagini caricate dai venditori, assistente catalogo, riconoscimento vocale prodotto, riassunto recensioni, ricerca per foto. I testi processati possono includere contenuti di schede prodotto e messaggi inviati tramite le funzioni AI; Anthropic non conserva i dati per finalità proprie (accordo API). Dati personali degli acquirenti non vengono inviati ad Anthropic salvo quelli contenuti esplicitamente nelle richieste dell&apos;utente.</li>
          {/* 27/8/2026 (R060) — Mancavano i due fornitori che ricevono i dati
              di OGNI visita, mentre erano dichiarati tre servizi di verifica
              identità che non ricevono niente. Dichiarare chi non tratta e
              tacere chi tratta dice a chi legge che questa pagina è un modello
              copiato — e che tutto il resto va riletto riga per riga. */}
          <li><strong>Vercel Inc.</strong> (Stati Uniti — SCC) — hosting del sito: riceve e registra ogni richiesta, compreso l&apos;indirizzo IP, e conserva i registri tecnici del server.</li>
          {/* 5/11/2026 — Diceva «per pochi minuti, un contatore per indirizzo IP»: le chiavi dei
              contatori contengono anche l'email usata per l'accesso e l'identificativo
              dell'account, e le finestre arrivano a 24 ore (lib/rate-limit.ts). */}
          <li><strong>Upstash Inc.</strong> (Stati Uniti — SCC) — protezione dagli abusi: memorizza, da un minuto fino a 24 ore, contatori legati all&apos;indirizzo IP, all&apos;email usata per accedere o all&apos;identificativo dell&apos;account, per fermare chi tenta troppe richieste di fila.</li>
          <li><strong>Verifica dei documenti d&apos;identità (KYC):</strong> l&apos;esame dei documenti di Venditori e Rider è svolto internamente da MyCity. Se in futuro verrà affidato a un fornitore esterno, il suo nome comparirà qui prima che il primo documento gli venga inviato.</li>
          {/* 27/11/2026 — La verifica del Venditore manda la sua partita IVA al servizio VIES della
              Commissione europea (lib/kyc/providers.ts, viesVatLookup, chiamato da
              app/api/kyc/start-check/route.ts): per una ditta individuale è un dato personale, e
              qui non compariva. */}
          <li><strong>Commissione europea (VIES)</strong> — non è nostro responsabile: è il servizio pubblico dell&apos;Unione europea che controlla le partite IVA nei registri degli Stati membri. Quando un Venditore avvia la verifica del proprio account, il sito manda la sua partita IVA (con il codice del paese) a VIES, che risponde se è valida e attiva e, quando lo Stato lo comunica, a nome di chi è registrata. Per una ditta individuale partita IVA e nome sono dati personali del titolare della ditta.</li>
          {/* 26/11/2026 — Diceva solo «geocoding indirizzi». Ma le mappe del sito (components/DeliveryMap.tsx,
              NearbyStoresMap.tsx, StoreLocationPicker.tsx) scaricano le tessere da tile.openstreetmap.org, e
              «Naviga» del Rider (app/rider/orders/[id]/page.tsx) apre Google Maps con la destinazione. */}
          <li><strong>OpenStreetMap Foundation</strong> (Regno Unito) — ricerca degli indirizzi (geocoding) e immagini delle mappe. Quando si apre una mappa del sito (la consegna del tuo ordine, i negozi vicini a te, la posizione del negozio), il browser scarica le tessere della mappa direttamente dai server di OpenStreetMap: ricevono l&apos;indirizzo IP del dispositivo e la zona mostrata, che può essere quella del tuo indirizzo di consegna o della tua posizione.</li>
          <li><strong>Google Ireland Ltd. / Google LLC (Google Maps)</strong> — non è nostro responsabile: è titolare autonomo, e tratta i dati secondo le proprie regole. Quando il Rider tocca «Naviga», si apre Google Maps con la destinazione della consegna: le coordinate o l&apos;indirizzo dell&apos;Acquirente (o del negozio, per il ritiro). Allo stesso modo, il collegamento alla mappa nella vetrina di un negozio apre Google Maps con l&apos;indirizzo del negozio.</li>
          {/* 27/8/2026 (R055) — La frase diceva «vengono mascherati i campi di
              inserimento»: vero, e insufficiente. Il testo GIA' SCRITTO nella
              pagina finiva nel filmato così com'era, e sulla pagina degli
              ordini di un negoziante quel testo è nome, telefono e indirizzo
              dei suoi clienti. Adesso il codice maschera tutto il testo e
              spegne la registrazione dove compaiono dati di terzi; questa riga
              dice quello che il codice fa davvero. */}
          <li><strong>PostHog Inc.</strong> (Stati Uniti — SCC) — statistiche di utilizzo e registrazione delle sessioni di navigazione (session replay), attiva solo con il consenso ai cookie analitici. Nel filmato tutto il testo e tutti i campi sono oscurati, e la registrazione è disattivata sulle pagine in cui compaiono dati di altre persone (area del negozio, area del Rider, amministrazione, ordini, pagamento, profilo, messaggi); l&apos;identificativo dell&apos;utente viene collegato dopo l&apos;accesso.</li>
          <li><strong>Functional Software Inc. (Sentry)</strong> (Stati Uniti — SCC) — raccolta degli errori dell&apos;applicazione per la diagnosi dei guasti; può includere indirizzo IP e pagina in cui si è verificato l&apos;errore.</li>
          <li><strong>Google Ireland Ltd.</strong> — misurazione del traffico del sito. È attiva solo se la misurazione è configurata nel sito e solo con il consenso ai cookie analitici: se non è configurata, a Google non arriva nulla.</li>
          {/* 17/11/2026 (R32-024) — I video incorporati non erano dichiarati. Si caricano solo al tocco
              (components/store-sections/VideoAlClic.tsx), e al fornitore arriva il sito, non la pagina
              (referrerPolicy strict-origin-when-cross-origin). */}
          <li><strong>Google Ireland Ltd. / Google LLC (YouTube)</strong> e <strong>Vimeo.com, Inc.</strong> (Stati Uniti) — non sono nostri responsabili: per i video incorporati sono titolari autonomi, senza un accordo con MyCity, e il trasferimento negli Stati Uniti segue le loro regole. Video incorporati nelle vetrine dei negozi, in home e nelle pagine informative. Il video si carica solo quando tocchi «Guarda il video»: da quel momento YouTube o Vimeo ricevono il tuo indirizzo IP e il sito da cui guardi, e trattano i dati secondo le proprie regole.</li>
          {/* #76 — Mancavano i due fornitori che ricevono davvero le foto
              caricate dai negozianti. La funzione «togli lo sfondo» manda
              l'immagine a un servizio esterno: quel servizio riceve un dato che
              non e' nostro, e finora non era dichiarato a nessuno. */}
          <li><strong>Kaleido AI GmbH / Canva (remove.bg)</strong> (Austria/Australia — SCC) — rimozione dello sfondo dalle foto prodotto caricate dai venditori. Riceve la sola immagine, su richiesta esplicita del venditore.</li>
          <li><strong>PhotoRoom SAS</strong> (Francia) — alternativa per la rimozione dello sfondo dalle foto prodotto. Riceve la sola immagine, su richiesta esplicita del venditore.</li>
        </ul>
        <p className="text-sm text-ink-500">
          Dei due fornitori per la rimozione dello sfondo ne è attivo uno solo alla
          volta, scelto nella configurazione del sito: entrambi sono elencati perché
          la scelta può cambiare senza modifiche a questa pagina.
        </p>
        <p>
          <strong>Trasferimenti extra-UE:</strong> sono protetti da Standard Contractual Clauses
          adottate dalla Commissione Europea (Decisione 2021/914).
        </p>
      </LegalSection>

      <LegalSection id="diritti" heading="5. Diritti dell&apos;interessato (artt. 15-22 GDPR)">
        <p>Hai diritto di:</p>
        <ul className="list-disc list-inside space-y-1">
          <li><strong>Accedere</strong> ai tuoi dati e ricevere una copia (art. 15);</li>
          <li><strong>Rettificare</strong> dati inesatti o incompleti (art. 16);</li>
          <li><strong>Cancellare</strong> i dati (&quot;diritto all&apos;oblio&quot;) nei casi previsti (art. 17);</li>
          <li><strong>Limitare</strong> il trattamento (art. 18);</li>
          <li><strong>Ricevere</strong> i dati in formato strutturato e leggibile (portabilità, art. 20);</li>
          <li><strong>Opporsi</strong> al trattamento basato sul legittimo interesse o per marketing (art. 21);</li>
          <li><strong>Non essere</strong> sottoposto a decisioni automatizzate con effetti significativi (art. 22).</li>
        </ul>
        {/* 1/11/2026 (ondata 6) — La strada si dice com'è oggi: senza la
            chiave di servizio i pulsanti delle Impostazioni rispondono 503 e
            il modulo dei contatti può non arrivare a nessuno. Vedi
            `stradaDeiDiritti` in lib/legal/titolare.ts. */}
        {strada.pulsantiAttivi ? (
          <p data-diritti="strada">
            Puoi esercitare questi diritti dalla pagina{' '}
            <Link href="/profile/settings" className="text-primary-700 underline">Impostazioni</Link>{' '}
            (nella scheda &quot;Privacy e dati&quot; trovi &quot;Scarica i tuoi dati&quot;, nella scheda
            &quot;Zona pericolosa&quot; &quot;Elimina il tuo account&quot;)
            {/* 5/11/2026 — Senza casella diventava «scrivendo a il modulo dei contatti». */}
            {strada.recapito ? (
              strada.recapito.eUnaCasella ? (
                <>
                  {' '}oppure scrivendo a{' '}
                  <a href={strada.recapito.href} className="text-primary-700 underline">{strada.recapito.testo}</a>
                </>
              ) : (
                <>
                  {' '}oppure scrivendoci dal{' '}
                  <Link href={strada.recapito.href} className="text-primary-700 underline">modulo dei contatti</Link>
                </>
              )
            ) : null}
            .
          </p>
        ) : (
          <p data-diritti="strada">
            In questo momento scaricare i tuoi dati e cancellare l&apos;account dalle Impostazioni non
            funziona in automatico.{' '}
            {strada.recapito ? (
              <>
                Puoi fare la richiesta lo stesso scrivendo{' '}
                {strada.recapito.eUnaCasella ? (
                  <>a <a href={strada.recapito.href} className="text-primary-700 underline">{strada.recapito.testo}</a></>
                ) : (
                  <>dal <Link href={strada.recapito.href} className="text-primary-700 underline">modulo dei contatti</Link></>
                )}
                : ti rispondiamo entro un mese, come prevede la legge.
              </>
            ) : altri.pec || altri.posta ? null : (
              <>
                Non abbiamo ancora una casella email attiva per le richieste sulla privacy: è un guasto
                nostro, non tuo. Resta il diritto di reclamo al Garante, qui sotto.
              </>
            )}
          </p>
        )}
        {/* 28/11/2026 (onda 3, R02-005) — Il secondo canale: la PEC e la posta alla sede, solo se
            esistono (lib/legal/titolare.ts, `altriCanaliDelTitolare`). */}
        {altri.pec || altri.posta ? (
          <p data-diritti="altri-canali">
            Puoi fare la richiesta anche
            {altri.pec ? (
              <>
                {' '}scrivendo alla PEC{' '}
                <a href={`mailto:${altri.pec}`} className="text-primary-700 underline">{altri.pec}</a>
              </>
            ) : null}
            {altri.pec && altri.posta ? ' oppure' : null}
            {altri.posta ? <> per posta a {altri.posta}</> : null}: ti rispondiamo entro un mese, come
            prevede la legge.
          </p>
        ) : null}
        <p>
          Hai diritto di presentare reclamo al{' '}
          <a href="https://www.garanteprivacy.it/" target="_blank" rel="noopener noreferrer" className="text-primary-700 underline">
            Garante per la protezione dei dati personali
          </a>{' '}
          (Piazza Venezia 11, 00187 Roma).
        </p>
      </LegalSection>

      <LegalSection id="sicurezza" heading="6. Misure di sicurezza">
        <p>
          Adottiamo misure tecniche e organizzative idonee a proteggere i dati: trasmissione
          crittografata (TLS 1.3), password hashate con bcrypt, accesso ai dati su base
          need-to-know, log di accesso, Row Level Security a livello database, backup giornalieri
          cifrati, formazione del personale, security headers (HSTS, CSP, X-Frame-Options).
        </p>
      </LegalSection>

      <LegalSection id="data-breach" heading="7. Data breach">
        <p>
          In caso di violazione di dati personali che comporti un rischio elevato per i tuoi
          diritti, ti informeremo senza ingiustificato ritardo e notificheremo l&apos;evento al
          Garante entro 72 ore, ai sensi dell&apos;art. 33 GDPR.
        </p>
      </LegalSection>

      <LegalSection id="cookie" heading="8. Cookie">
        <p>
          Per i dettagli sui cookie usati e su come gestire le preferenze, consulta la nostra{' '}
          <Link href="/cookies" className="text-primary-700 underline">Cookie policy</Link>.
        </p>
      </LegalSection>

      <LegalSection id="modifiche" heading="9. Modifiche all&apos;informativa">
        <p>
          Possiamo aggiornare questa informativa per riflettere modifiche normative o operative.
          {/* 27/11/2026 — Proponeva il modulo dei contatti anche quando non arriva a nessuno.
              La strada e' quella delle sezioni 1 e 5 (`stradaDeiDiritti`): il modulo solo se
              arriva; se no la PEC, se c'e'; se no lo si dice. */}
          {strada.recapito ? (
            <>
              Le versioni precedenti restano consultabili su richiesta scrivendo{' '}
              {strada.recapito.eUnaCasella ? (
                <>a <a href={strada.recapito.href} className="text-primary-700 underline">{strada.recapito.testo}</a></>
              ) : (
                <>dal <Link href={strada.recapito.href} className="text-primary-700 underline">modulo dei contatti</Link></>
              )}
              .
            </>
          ) : ownerData.pec ? (
            <>
              Le versioni precedenti restano consultabili su richiesta scrivendo alla PEC{' '}
              <a href={`mailto:${ownerData.pec}`} className="text-primary-700 underline">{ownerData.pec}</a>.
            </>
          ) : altri.posta ? (
            <>Le versioni precedenti restano consultabili su richiesta scrivendo per posta a {altri.posta}.</>
          ) : (
            <>
              Le versioni precedenti restano consultabili su richiesta, ma in questo momento non
              abbiamo un canale attivo per chiederle: è un guasto nostro, non tuo.
            </>
          )}
        </p>
      </LegalSection>

      {/* 11/12/2026 (t-acb868) — LA FILA DELLE ATTIVITA' NON AVEVA UN'INFORMATIVA.
          Il flusso 16 prende da OpenStreetMap le attivita' entro 5 km da un negozio iscritto, le
          mette in fila con un punteggio e il sito le mostra agli agenti (lib/agenti/clienti.ts,
          docs/agenti/mappa-clienti.md, tabella clienti_da_visitare). Chi ha un'attivita' non ci ha
          dato i dati: e' l'art. 14 GDPR, e la fonte va detta (art. 14.2.f). Qui solo quello che il
          codice fa: le attivita' uscite dalla fila si spengono (in_fila = false), non si cancellano,
          e una durata massima non c'e' ancora. Sta in fondo, come sezione 10, perche' le prove della
          sezione 9 leggono la pagina da «9. Modifiche» alla fine: per questo i recapiti qui sono un
          rimando alle sezioni 1 e 5, non un secondo modulo dei contatti. Bozza da far validare a un
          legale abilitato, come il resto della pagina. */}
      <LegalSection id="attivita-da-visitare" heading="10. Le attività che andiamo a trovare">
        <p>
          Questa parte è per chi ha un&apos;attività (un negozio, un bar, una bottega, uno studio) e
          non si è mai iscritto a MyCity. Ti spiega perché un nostro agente potrebbe telefonarti o
          passare a trovarti. E ti dice da dove abbiamo preso i dati della tua attività, che non ci
          hai dato tu (art. 14 GDPR). Se l&apos;attività è di una persona sola, per esempio una ditta
          individuale, il suo nome e il suo telefono sono dati personali: per questo te lo diciamo.
        </p>
        <p>
          <strong>Da dove prendiamo i dati.</strong> Da{' '}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="text-primary-700 underline">
            OpenStreetMap
          </a>
          , la mappa libera scritta da volontari. Sono dati pubblici, che chiunque può usare con la
          licenza Open Database License (ODbL): © OpenStreetMap contributors. Prendiamo le attività
          che si trovano entro 5 chilometri da un negozio già iscritto a MyCity.
        </p>
        <p><strong>Quali dati.</strong></p>
        <ul className="list-disc list-inside space-y-1">
          <li>
            <strong>Presi dalla mappa:</strong> il nome e il tipo di attività, l&apos;indirizzo, la
            posizione e il codice dell&apos;attività su OpenStreetMap. Il numero di telefono e il
            sito internet li prendiamo solo se sono scritti lì.
          </li>
          <li>
            <strong>Aggiunti da noi:</strong> la distanza dal negozio iscritto, un punteggio che
            decide in che ordine fare le visite, una breve nota sul perché proporti MyCity,
            l&apos;offerta da proporti e, per alcune attività (al massimo 30 a settimana), una scheda
            di presentazione scritta con l&apos;aiuto dell&apos;intelligenza artificiale. Dopo la
            visita aggiungiamo l&apos;esito (visitata, interessata, iscritta oppure non interessata)
            e quale agente se ne occupa.
          </li>
        </ul>
        <p>
          <strong>Perché, e su quale base.</strong> Per proporti di persona il servizio di MyCity.
          La base giuridica è il nostro legittimo interesse a far conoscere il servizio alle
          attività del territorio (art. 6.1.f GDPR). Lo abbiamo pesato contro i tuoi diritti: usiamo
          solo dati che l&apos;attività ha già reso pubblici sulla mappa, li usiamo solo per una
          telefonata o una visita, e puoi dirci di no in qualsiasi momento. Il punteggio decide solo
          l&apos;ordine delle visite: nessuna decisione automatica ha effetti su di te.
        </p>
        <p>
          <strong>Niente messaggi automatici.</strong> Non ti mandiamo email, SMS, WhatsApp o altri
          messaggi automatici. Il primo contatto è sempre una persona: una telefonata o una visita
          in negozio.
        </p>
        <p><strong>Chi li riceve.</strong></p>
        <ul className="list-disc list-inside space-y-1">
          <li>
            <strong>Gli agenti di MyCity:</strong> persone autorizzate da noi e tenute alla
            riservatezza, che vedono la lista delle attività sul telefono, in un&apos;area riservata
            del sito. Vedono i dati della tua attività e se un collega l&apos;ha già presa, ma non chi
            l&apos;ha presa.
          </li>
          <li>
            <strong>L&apos;amministratore di MyCity</strong>, che vede anche quale agente si occupa
            di quale attività.
          </li>
          <li>
            <strong>I fornitori tecnici</strong> che li conservano o li elaborano per nostro conto,
            già elencati nella sezione 4. Supabase tiene il database. Vercel ospita il sito che
            mostra la lista agli agenti. Anthropic fornisce l&apos;intelligenza artificiale con cui
            scriviamo le schede. Per i trasferimenti fuori dall&apos;Unione europea vale quanto
            scritto nella sezione 4.
          </li>
        </ul>
        <p>Non vendiamo e non cediamo questi dati a nessuno.</p>
        <p>
          <strong>Quanto li teniamo.</strong> Finché l&apos;attività è nella lista delle visite.
          Ogni settimana la lista si rifà: un&apos;attività che non c&apos;è più viene spenta, cioè
          non si mostra più agli agenti, ma oggi non viene cancellata. Un tempo massimo dopo cui
          cancellare anche le attività spente non l&apos;abbiamo ancora fissato: lo scriveremo qui
          appena deciso.
        </p>
        <p>
          <strong>Come dirci di no.</strong> Puoi opporti in qualsiasi momento, senza dare
          spiegazioni (art. 21 GDPR): basta dirlo all&apos;agente che ti chiama o ti viene a trovare,
          oppure scriverci ai{' '}
          <a href="#titolare" className="text-primary-700 underline">recapiti della sezione 1</a>{' '}
          o nei{' '}
          <a href="#diritti" className="text-primary-700 underline">modi della sezione 5</a>. Togliamo
          la tua attività dalla lista e non torna nelle settimane dopo. Puoi anche chiederci di
          vedere i dati che abbiamo, di correggerli o di cancellarli (artt. 15, 16 e 17 GDPR). Se li
          cancelliamo, teniamo solo il codice della tua attività sulla mappa: serve a non rimetterla
          in lista. Resta il diritto di reclamo al Garante (sezione 5).
        </p>
      </LegalSection>

      {/* 5/11/2026 — Qui c'era un riquadro pubblico «Avviso legale» con una nota interna:
          il documento va validato da un DPO/avvocato prima dell'uso in produzione,
          verificando che i sub-responsabili integrati corrispondano a quelli elencati.
          La nota resta qui; la validazione è un passo di Nicola. */}
    </LegalLayout>
  );
}
