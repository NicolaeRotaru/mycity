'use client';

import { useEffect, useState } from 'react';
import st from '@/components/agenti/scheda.module.css';
import ag from '@/components/agenti/aggiungi.module.css';
import { FASCE, ID_FASCE, euro, type IdFascia } from '@/lib/agenti/fasce';
import { ETICHETTE_SERVIZI, NOTA_MASSIMA, SERVIZI_AGENZIA, SPIEGAZIONE_SERVIZI, type ServizioAgenzia } from '@/lib/agenzia/servizi-scelti';
import { NOME_SOLO_MYCITY, PERCENTO_SUL_VENDUTO, SOLO_MYCITY, SPIEGAZIONE_SOLO_MYCITY, type SceltaIngresso } from '@/lib/agenzia/solo-mycity';
import Resoconto, { datiDelResoconto, type DatiResoconto } from '@/components/agenti/Resoconto';

/**
 * IL PULSANTE «AGGIUNGI ATTIVITÀ» SOTTO LA SCHEDA — 27/11/2026.
 *
 * Nicola: il preventivo nasce solo quando il titolare dice «sì, voglio aderire», «con un clic dalla stessa
 * pagina». L'agente preme, conferma che il titolare ha detto sì, e il sito iscrive l'attività su MyCity
 * (nascosta, senza accesso) e gli dà il link del preventivo da mandare al titolare (app/api/agente/aggiungi).
 * Il sito non manda niente da solo. Per ora si paga in contanti.
 *
 * 27/11/2026 02:26 — Nicola: «in questo punto bisogna selezionare di che abbonamento ha scelto l'imprenditore»,
 * e «in automatico deve sbloccarsi la pagina del venditore in base all'abbonamento». L'agente sceglie Base,
 * Business o Premium; «Sì, aggiungi» si accende solo dopo la scelta. Nessuna fascia è scelta in partenza:
 * deve essere quella detta dal titolare, non quella consigliata.
 *
 * 27/11/2026 17:25 — Nicola: quando il titolare conferma l'abbonamento dal link, questa pagina «deve aggiornarsi e
 * portarlo alla pagina con su scritto tutte le cose che deve fare adesso SDG». Dopo il «Sì» il riquadro chiede da
 * solo ogni 10 secondi a che punto è il preventivo (app/api/agente/attivita), solo con la scheda visibile, e smette
 * dopo 30 minuti; appena è «accettato» porta l'agente a «Adesso tocca a SDG» (app/agente/tocca-a-sdg).
 *
 * 28/11/2026 01:10 e 01:25 — Nicola: il lavoro nasce dall'abbonamento «ma anche al servizio di cui ha bisogno, che lo
 * selezionerà il venditore nel momento in cui seleziona l'abbonamento», fra Foto e video, Gestione social e Google,
 * Gestione sito web, Analisi di mercato. Sotto l'abbonamento c'è «Di quali servizi ha bisogno?»: più voci, almeno una,
 * e una nota facoltativa. «Sì, aggiungi» si accende solo con abbonamento E almeno un servizio. All'accettazione l'AD
 * prepara il lavoro solo dei servizi scelti (lib/agenzia/servizi-scelti.ts).
 *
 * 1/12/2026 — Nicola: «si può inserire solamente il negozio dentro My City senza dover offrire i servizi». Accanto ai
 * tre abbonamenti c'è «Solo MyCity»: gratis, niente servizi da scegliere, «Sì, aggiungi» si accende subito. Al «Sì» il
 * titolare entra dal link e vende col 10% dopo l'approvazione di Nicola (lib/agenzia/solo-mycity.ts).
 *
 * 3/12/2026 — Nicola: «una volta che il cliente si è iscritto tramite il link, il venditore vede il resoconto:
 * inscritto, i servizi selezionati ed il giorno e ora dell'appuntamento». Alla conferma il riquadro mostra il
 * resoconto (components/agenti/Resoconto.tsx) con i dati che /api/agente/attivita ha appena dato. Con un abbonamento
 * si passa subito a «Adesso tocca a SDG», che lo ha in cima; con «Solo MyCity» si resta qui e il resoconto si legge
 * qui. Gratis o no lo dice il server, non la scelta dell'agente: dal link il titolare può aver scelto un abbonamento.
 */
type Fase = 'pronto' | 'conferma' | 'invio' | 'fatto' | 'errore';
type Attesa = 'controllo' | 'confermato' | 'chiuso' | 'smesso' | 'persa';

/** Ogni quanto si chiede se il titolare ha confermato, e dopo quanto si smette. */
export const CONTROLLA_OGNI_MS = 10_000;
export const SMETTI_DOPO_MS = 30 * 60_000;
/** 2/12/2026 — Nicola: il pulsante «velocissimo, meno di 10 secondi». Oltre i 20 secondi il telefono smette di aspettare. */
export const ATTESA_MASSIMA_MS = 20_000;
/** 3/12 — Con «Solo MyCity» la conferma si rilegge dopo 3 secondi prima di mostrare il resoconto (collaudo del 3/12). */
export const RILEGGI_CONFERMA_MS = 3_000;
export const paginaDiSdg = (lavoro: string) => `/agente/tocca-a-sdg?lavoro=${encodeURIComponent(lavoro)}`;

const c = (nomi: string) => nomi.split(/\s+/).filter(Boolean).map((n) => ag[n] ?? st[n] ?? n).join(' ');

// 28/11/2026 — `sitoDaControllare`: il sito che la scheda ha trovato solo dal nome. Il venditore, davanti al titolare, può
// confermare che è il loro: allora entra nel negozio (decisione «restringi»: da solo non entra, può essere di un omonimo).
export default function AggiungiAttivita({ lavoro, nome, consigliato = null, vai, sitoDaControllare = null }: { lavoro: string; nome: string; consigliato?: IdFascia | null; vai?: (indirizzo: string) => void; sitoDaControllare?: string | null }) {
  const [fase, setFase] = useState<Fase>('pronto');
  const [attesa, setAttesa] = useState<Attesa>('controllo');
  const [fascia, setFascia] = useState<SceltaIngresso | null>(null);
  const [servizi, setServizi] = useState<ServizioAgenzia[]>([]);
  const [nota, setNota] = useState('');
  const [sitoSuo, setSitoSuo] = useState(false);
  const gratis = fascia === SOLO_MYCITY;
  const pronto = gratis || (!!fascia && servizi.length > 0);
  const scegli = (b: ServizioAgenzia) => setServizi((x) => (x.includes(b) ? x.filter((y) => y !== b) : [...x, b]));
  const [sbloccata, setSbloccata] = useState(false);
  const [giaOnline, setGiaOnline] = useState(false);
  const [avvisoDovuto, setAvvisoDovuto] = useState(true);
  const [link, setLink] = useState<string | null>(null);
  const [gia, setGia] = useState(false);
  const [avvisato, setAvvisato] = useState(false);
  const [errore, setErrore] = useState<string | null>(null);
  const [copiato, setCopiato] = useState(false);
  const [segnato, setSegnato] = useState(true);
  const [resoconto, setResoconto] = useState<DatiResoconto | null>(null);
  /** Come è entrato davvero il titolare, letto dal server alla conferma (`null` finché non conferma). */
  const [entratoGratis, setEntratoGratis] = useState<boolean | null>(null);

  async function aggiungi() {
    if (!fascia || !pronto) return;
    setFase('invio');
    setErrore(null);
    // 2/12/2026 — Un tetto anche qui (collaudo): dopo 20 secondi si smette di aspettare. Premere di nuovo non crea doppioni.
    // Con AbortController e non AbortSignal.timeout, che sugli iPhone fermi a iOS 15 non c'è (secondo collaudo).
    let scaduto = false;
    const ferma = typeof AbortController === 'undefined' ? null : new AbortController();
    const tetto = ferma ? setTimeout(() => { scaduto = true; ferma.abort(); }, ATTESA_MASSIMA_MS) : null;
    try {
      const r = await fetch('/api/agente/aggiungi', { method: 'POST', ...(ferma ? { signal: ferma.signal } : {}), headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lavoro, fascia, ...(gratis ? {} : { servizi, ...(nota.trim() ? { nota: nota.trim() } : {}) }), ...(sitoSuo && sitoDaControllare ? { sitoConfermato: sitoDaControllare } : {}) }) });
      const d = (await r.json().catch(() => null)) as { ok?: boolean; data?: { link?: string | null; nuova?: boolean; avvisato?: boolean; avvisoDovuto?: boolean; sbloccata?: boolean; giaOnline?: boolean; segnato?: boolean }; error?: { message?: string } } | null;
      if (!r.ok || !d?.ok) {
        setErrore(d?.error?.message ?? 'Non sono riuscito ad aggiungere l’attività. Riprova fra poco.');
        setFase('errore');
        return;
      }
      setLink(d.data?.link ?? null);
      setGia(d.data?.nuova === false);
      setAvvisato(d.data?.avvisato === true);
      setSbloccata(d.data?.sbloccata === true);
      setGiaOnline(d.data?.giaOnline === true);
      setSegnato(d.data?.segnato !== false);
      setAvvisoDovuto(d.data?.avvisoDovuto ?? d.data?.nuova !== false);
      setFase('fatto');
    } catch {
      setErrore(scaduto
        ? 'Ci mette troppo: premi di nuovo «Sì, aggiungi». Non crea doppioni.'
        : 'Non sono riuscito ad aggiungere l’attività. Controlla la connessione e riprova.');
      setFase('errore');
    } finally {
      if (tetto) clearTimeout(tetto);
    }
  }

  // Dopo il «Sì»: il titolare ha confermato? Si chiede solo con la scheda visibile, e per 30 minuti al massimo.
  useEffect(() => {
    if (fase !== 'fatto') return;
    let spento = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let nonTrovate = 0;
    // Collaudo del 3/12: una conferma che fallisce a metà riapre il preventivo e libera l'ora (preventivo-col-codice.ts).
    // Con «Solo MyCity» si resta su questa pagina: il resoconto si mostra solo se la conferma c'è ancora 3 secondi dopo.
    let giaVistaGratis = false;
    const inizio = Date.now();
    const giro = async () => {
      if (spento) return;
      if (Date.now() - inizio >= SMETTI_DOPO_MS) { setAttesa('smesso'); return; }
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        try {
          const r = await fetch(`/api/agente/attivita?lavoro=${encodeURIComponent(lavoro)}`, { cache: 'no-store' });
          const d = (await r.json().catch(() => null)) as { ok?: boolean; data?: { stato?: string; gratis?: unknown } } | null;
          if (spento) return;
          if (r.ok && d?.data?.stato === 'accettato') {
            // 3/12 — Il server sa come è entrato: dal link il titolare può aver scelto un abbonamento al posto del gratis.
            const davveroGratis = typeof d.data.gratis === 'boolean' ? d.data.gratis : gratis;
            if (davveroGratis && !giaVistaGratis) { giaVistaGratis = true; timer = setTimeout(giro, RILEGGI_CONFERMA_MS); return; }
            setResoconto(datiDelResoconto(d.data));
            setEntratoGratis(davveroGratis);
            setAttesa('confermato');
            // «Solo MyCity»: a SDG non tocca niente, si resta qui col resoconto.
            if (!davveroGratis) (vai ?? ((u: string) => window.location.assign(u)))(paginaDiSdg(lavoro));
            return;
          }
          giaVistaGratis = false;
          if (r.ok && d?.data?.stato === 'chiuso') { setAttesa('chiuso'); return; }
          // Un'attività che non c'è (o non è più sua) non diventerà mai confermata: tre risposte così DI FILA e ci si ferma.
          if (r.status === 404) { if (++nonTrovate >= 3) { setAttesa('persa'); return; } } else nonTrovate = 0;
        } catch { /* rete ballerina: si riprova al prossimo giro */ }
      }
      timer = setTimeout(giro, CONTROLLA_OGNI_MS);
    };
    timer = setTimeout(giro, CONTROLLA_OGNI_MS);
    return () => { spento = true; if (timer) clearTimeout(timer); };
  }, [fase, lavoro, vai, gratis]);

  async function copia() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopiato(true);
    } catch {
      setCopiato(false);
    }
  }

  if (fase === 'fatto') {
    const nomeFascia = fascia && fascia !== SOLO_MYCITY ? FASCE[fascia].nome : '';
    return (
      <section className={c('riquadro fatto')} role="status" aria-live="polite">
        <h2>{gia ? `${nome} era già su MyCity` : `${nome} è su MyCity`}</h2>
        {gratis
          ? segnato
            ? <p>Entra gratis, senza servizi. Sul marketplace la sua vetrina si vede dopo l’approvazione di Nicola, anche senza abbonamento, e vende col {PERCENTO_SUL_VENDUTO}.</p>
            : <p className={c('errore')}>Non sono riuscito a segnarla come gratis: senza quel segno resta nascosta anche dopo l’approvazione. Dillo a Nicola.</p>
          : giaOnline
          ? <p>Ha già un abbonamento pagato online: resta quello.</p>
          : sbloccata
            ? <p>La sua pagina è sbloccata col {nomeFascia}, fino alla disdetta. Sul marketplace la sua vetrina si vede solo dopo l’approvazione di Nicola.</p>
            : <p className={c('errore')}>La sua pagina non si è sbloccata col {nomeFascia}: dillo a Nicola.</p>}
        <p>Il titolare entra nella sua pagina appena conferma {gratis ? '«Solo MyCity»' : 'l’abbonamento'} dal link.{avvisato ? ' Nicola ha ricevuto l’avviso.' : ''}</p>
        {avvisoDovuto && !avvisato && <p className={c('errore')}>L’avviso a Nicola non è partito: diglielo tu.</p>}
        {link ? (
          <>
            <p className={c('nota')}>{gratis
              ? 'Manda questo link al titolare: trova «Solo MyCity» già segnato, preme «Entro su MyCity» ed entra. Se un giorno vuole i servizi, dallo stesso link può scegliere un abbonamento.'
              : `Manda questo link al titolare: vede i tre abbonamenti ${nomeFascia ? `col ${nomeFascia}` : 'con la sua scelta'} già segnato, preme «Confermo» ed entra.`}</p>
            <p className={c('link')}>{link}</p>
            <button type="button" className={c('bottone')} onClick={copia}>{copiato ? 'Copiato' : 'Copia il link'}</button>
          </>
        ) : (
          <p className={c('errore')}>Il link del preventivo non si legge da qui: lo trovi in Admin → Preventivi col link.</p>
        )}
        {!gratis && <p className={c('nota')}>Per ora l’abbonamento si paga in contanti, di persona, al primo servizio.</p>}
        {attesa === 'controllo' && <p className={c('nota')}>{gratis ? 'Controllo da solo, ogni 10 secondi, se il titolare ha confermato.' : 'Controllo da solo, ogni 10 secondi, se il titolare ha confermato: appena conferma ti porto alla pagina «Adesso tocca a SDG».'}</p>}
        {attesa === 'confermato' && ((entratoGratis ?? gratis)
          ? <p>Il titolare è entrato. Adesso la sua vetrina aspetta l’approvazione di Nicola.</p>
          : <p>Il titolare ha confermato. <a href={paginaDiSdg(lavoro)}>Adesso tocca a SDG →</a></p>)}
        {attesa === 'confermato' && resoconto && <Resoconto a={resoconto} />}
        {attesa === 'chiuso' && <p className={c('errore')}>Questo preventivo è stato chiuso: scrivi a Nicola.</p>}
        {attesa === 'smesso' && <p className={c('nota')}>Ho smesso di controllare. Quando il titolare conferma, ricarica la pagina: la trovi fra «Hanno confermato».</p>}
        {attesa === 'persa' && <p className={c('errore')}>Non trovo più questa attività fra le tue: forse l’ha aggiunta di nuovo un altro agente. Scrivi a Nicola.</p>}
      </section>
    );
  }

  if (fase === 'conferma' || fase === 'invio') {
    return (
      <section className={c('riquadro')} aria-labelledby="conferma-aggiungi">
        <h2 id="conferma-aggiungi">Il titolare di {nome} ha detto sì?</h2>
        <p>{gratis
          ? 'Il sito aggiunge l’attività su MyCity, gratis e senza servizi, e crea il suo link. Il titolare entra dal link; la vetrina si vede dopo l’approvazione di Nicola. Ti do il link da mandargli.'
          : 'Il sito aggiunge l’attività su MyCity, nascosta, crea il suo preventivo e sblocca la sua pagina con l’abbonamento che ha scelto. Ti do il link da mandargli.'}</p>
        <fieldset className={c('fasce')} disabled={fase === 'invio'}>
          <legend>Che abbonamento ha scelto?</legend>
          <label className={c(gratis ? 'fascia scelta' : 'fascia')}>
            <input type="radio" name={`fascia-${lavoro}`} value={SOLO_MYCITY} checked={gratis} onChange={() => setFascia(SOLO_MYCITY)} />
            <span><b>{NOME_SOLO_MYCITY}</b></span>
            <span className={c('nota')}>gratis</span>
          </label>
          <span className={c('nota')}>{NOME_SOLO_MYCITY}: {SPIEGAZIONE_SOLO_MYCITY}. Gli abbonamenti aggiungono i servizi.</span>
          {ID_FASCE.map((id) => (
            <label key={id} className={c(fascia === id ? 'fascia scelta' : 'fascia')}>
              <input type="radio" name={`fascia-${lavoro}`} value={id} checked={fascia === id} onChange={() => setFascia(id)} />
              <span><b>{FASCE[id].nome}</b>{id === consigliato ? <span className={c('nota')}> · consigliato</span> : null}</span>
              <span className={c('nota')}>{euro(FASCE[id].centesimi)} al mese</span>
            </label>
          ))}
        </fieldset>
        {!gratis && <fieldset className={c('fasce')} disabled={fase === 'invio'}>
          <legend>Di quali servizi ha bisogno?</legend>
          <p className={c('nota')}>Puoi sceglierne più di uno. L’abbonamento dice quanto, i servizi dicono cosa prepariamo. Il canone non cambia.</p>
          {SERVIZI_AGENZIA.map((b) => (
            <label key={b} className={c(servizi.includes(b) ? 'fascia voce scelta' : 'fascia voce')}>
              <input type="checkbox" name={`servizio-${lavoro}`} value={b} checked={servizi.includes(b)} onChange={() => scegli(b)} />
              <span><b>{ETICHETTE_SERVIZI[b]}</b></span>
              <span className={c('nota')}>{SPIEGAZIONE_SERVIZI[b]}</span>
            </label>
          ))}
          <label className={c('nota')} htmlFor={`nota-${lavoro}`}>Una nota per noi, se serve (facoltativa)</label>
          <textarea id={`nota-${lavoro}`} value={nota} maxLength={NOTA_MASSIMA} rows={2} onChange={(e) => setNota(e.target.value)} placeholder="Per esempio: vuole far vedere la sala per le feste" />
          <span className={c('nota')}>{nota.length}/{NOTA_MASSIMA} · niente telefoni o email: sono indicazioni, non dati del titolare.</span>
        </fieldset>}
        {sitoDaControllare && (
          <label className={c('fascia voce')} htmlFor={`sito-${lavoro}`}>
            <input id={`sito-${lavoro}`} type="checkbox" checked={sitoSuo} onChange={(e) => setSitoSuo(e.target.checked)} disabled={fase === 'invio'} />
            <span><b>Il sito {sitoDaControllare.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')} è il loro?</b></span>
            <span className={c('nota')}>La scheda l’ha trovato dal nome. Chiedilo al titolare: se è il loro, lo colleghiamo alla sua vetrina.</span>
          </label>
        )}
        {!pronto && <p className={c('nota')}>{!fascia ? 'Scegli l’abbonamento, o «Solo MyCity»,' : 'Scegli almeno un servizio di cui ha bisogno'} per andare avanti.</p>}
        <div className={c('azioni')}>
          <button type="button" className={c('bottone')} onClick={aggiungi} disabled={fase === 'invio' || !pronto}>{fase === 'invio' ? 'Aggiungo…' : 'Sì, aggiungi'}</button>
          <button type="button" className={c('bottone secondario')} onClick={() => setFase('pronto')} disabled={fase === 'invio'}>Non ancora</button>
        </div>
      </section>
    );
  }

  return (
    <section className={c('riquadro')}>
      <p className={c('nota')}>Il titolare vuole aderire? Aggiungi l’attività: nasce il preventivo da mandargli.</p>
      {errore && <p className={c('errore')} role="alert">{errore}</p>}
      <button type="button" className={c('bottone')} onClick={() => setFase('conferma')}>Aggiungi attività</button>
    </section>
  );
}
