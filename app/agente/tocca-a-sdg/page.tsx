'use client';

// «ADESSO TOCCA A SDG» — la pagina dove arriva l'agente quando il titolare conferma l'abbonamento (27/11/2026).
//
// Nicola, 27/11 17:25: la pagina dell'agente «deve aggiornarsi e portarlo alla pagina con su scritto tutte le cose
// che deve fare adesso SDG». Qui l'agente legge cosa fa SDG da qui in poi per QUEL cliente, nella fascia scelta:
// la visita, le prime foto e video, il piano editoriale del primo mese, il sito, i contanti al primo servizio.
// Si riapre anche dopo, da «Hanno confermato» nella pagina dell'agente. I dati li dà /api/agente/attivita, che fa
// vedere a un agente solo le sue attività (all'admin tutte). La pagina sta sotto /agente: il layout fa entrare solo
// agenti attivi e l'admin.
//
// 3/12/2026 — Nicola: «una volta che il cliente si è iscritto tramite il link, il venditore vede il resoconto:
// inscritto, i servizi selezionati ed il giorno e ora dell'appuntamento». In cima c'è il resoconto
// (components/agenti/Resoconto.tsx); sotto, come prima, i passi di SDG. Con «Solo MyCity» a SDG non tocca niente:
// resta il resoconto, niente attesa dell'ordine di SDG (non nasce mai) e niente passi.

import { useEffect, useState } from 'react';
import Link from 'next/link';
import st from '@/components/agenti/scheda.module.css';
import sg from '@/components/agenti/tocca-a-sdg.module.css';
import Resoconto from '@/components/agenti/Resoconto';
import { PERCENTO_SUL_VENDUTO } from '@/lib/agenzia/solo-mycity';
import type { AttivitaDopoIlSi } from '@/lib/agenti/attivita';

const ALL_ACCESSO = `/sign-in?returnTo=${encodeURIComponent('/agente')}`;
const c = (nomi: string) => nomi.split(/\s+/).filter(Boolean).map((n) => sg[n] ?? st[n] ?? n).join(' ');

type Stato = { fase: 'leggo' } | { fase: 'attendo' } | { fase: 'errore'; messaggio: string } | { fase: 'pronta'; a: AttivitaDopoIlSi };
const ATTESA_ORDINE_MS = 3000;
const ATTESA_ORDINE_TENTATIVI = 10;

export default function AdessoToccaASdg() {
  const [stato, setStato] = useState<Stato>({ fase: 'leggo' });

  useEffect(() => {
    const lavoro = new URLSearchParams(location.search).get('lavoro') ?? '';
    if (!/^[0-9a-f-]{36}$/i.test(lavoro)) { setStato({ fase: 'errore', messaggio: 'Manca il codice della scheda: riapri l’attività dalla pagina dell’agente.' }); return; }
    let spento = false;
    let tentativi = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const leggiOra = async () => {
      try {
        const r = await fetch(`/api/agente/attivita?lavoro=${encodeURIComponent(lavoro)}`, { cache: 'no-store' });
        if (spento) return;
        if (r.status === 401) { location.href = ALL_ACCESSO; return; }
        const d = (await r.json().catch(() => null)) as { ok?: boolean; data?: AttivitaDopoIlSi; error?: { message?: string } } | null;
        if (spento) return;
        if (!r.ok || !d?.data) { setStato({ fase: 'errore', messaggio: d?.error?.message ?? 'Questa attività non si trova.' }); return; }
        // Il titolare ha appena confermato e l'ordine di SDG nasce qualche istante dopo (collaudo del 27/11):
        // si richiede ogni 3 secondi, per mezzo minuto, prima di dire che l'ordine non si legge.
        // 3/12 — Con «Solo MyCity» l'ordine non nasce mai: niente mezzo minuto d'attesa.
        if (d.data.stato === 'accettato' && !d.data.gratis && !d.data.ordine && tentativi < ATTESA_ORDINE_TENTATIVI) {
          tentativi += 1;
          setStato({ fase: 'attendo' });
          timer = setTimeout(leggiOra, ATTESA_ORDINE_MS);
          return;
        }
        setStato({ fase: 'pronta', a: d.data });
      } catch {
        if (!spento) setStato({ fase: 'errore', messaggio: 'Niente rete, o il sito non risponde. Riprova fra un attimo.' });
      }
    };
    void leggiOra();
    return () => { spento = true; if (timer) clearTimeout(timer); };
  }, []);

  // 2/12/2026 — `tema-sempre-chiaro`: questa pagina ha una tavolozza sua, fissa e chiara (scheda.module.css).
  // Di notte i titoli prendevano il colore chiaro della notte sul fondo panna che resta chiaro: Nicola,
  // dal telefono, «Scheda del cliente» non si leggeva. Dentro la classe tornano i colori del giorno.
  return (
    <div className={c('radice tema-sempre-chiaro')}>
      <div className={c('pagina')}>
        <div className={c('testata')}>
          <div className={c('barraAlta')}>
            <span className={c('marchio')}><b>MyCity</b> · Agenti</span>
          </div>
          {/* Finché i dati non sono letti (e se non si leggono) il titolo è neutro: «tocca a SDG» vale solo per chi non è entrato gratis. */}
          <h1>{stato.fase === 'leggo' || stato.fase === 'errore' ? 'L’iscrizione del cliente' : stato.fase === 'pronta' && stato.a.gratis ? 'Iscrizione su MyCity' : 'Adesso tocca a SDG'}</h1>
        </div>

        {stato.fase === 'leggo' && <p className={c('nota')} role="status">Leggo l’attività…</p>}
        {stato.fase === 'attendo' && <p className={c('nota')} role="status">Il titolare ha appena confermato: aspetto che l’ordine arrivi a SDG…</p>}
        {stato.fase === 'errore' && <p className={c('errore')} role="alert">{stato.messaggio}</p>}
        {stato.fase === 'pronta' && <Contenuto a={stato.a} />}

        <Link className={c('torna')} href="/agente">← Torna alle tue schede</Link>
      </div>
    </div>
  );
}

function Contenuto({ a }: { a: AttivitaDopoIlSi }) {
  if (a.stato === 'aperto') {
    return (
      <section className={c('riquadro')} role="status">
        <h2>{a.nome} non ha ancora confermato</h2>
        <p>{a.gratis
          ? 'Quando il titolare si iscrive dal link, qui trovi il resoconto: quando si è iscritto e il giorno dell’appuntamento.'
          : 'Quando il titolare si iscrive dal link, qui trovi il resoconto: l’abbonamento, i servizi scelti e il giorno dell’appuntamento, e tutto quello che fa SDG da lì in poi.'}</p>
        {a.link && <p className={c('nota')}>Il link da mandargli: <span className={c('link')}>{a.link}</span></p>}
      </section>
    );
  }
  if (a.stato === 'chiuso') {
    return (
      <section className={c('riquadro')} role="status">
        <h2>Il preventivo di {a.nome} è chiuso</h2>
        <p>Non vale più: scrivi a Nicola se il titolare vuole ripartire.</p>
      </section>
    );
  }
  if (a.gratis) {
    return (
      <>
        <Resoconto a={a} />
        <section className={c('riquadro')}>
          <h2>E adesso?</h2>
          <p>A SDG non tocca niente: {a.nome} entra solo su MyCity, gratis. La vetrina si vede dopo l’approvazione di Nicola, e vende col {PERCENTO_SUL_VENDUTO}.</p>
        </section>
      </>
    );
  }
  return (
    <>
      <Resoconto a={a} />
      <p className={c('nota')}>Da qui in poi lavora SDG: ecco cosa succede, nell’ordine.</p>
      <ol className={c('passi')}>
        {a.passi.map((p) => (
          <li key={p.titolo} className={c('passo')}>
            <h2>{p.titolo}</h2>
            <p>{p.testo}</p>
            {p.perLui && <p className={c('perLui nota')}>Per {a.nome}: {p.perLui}</p>}
          </li>
        ))}
      </ol>
      {a.ordine && (
        <p className={c('nota')}>
          L’ordine è arrivato a SDG col piano del primo mese{a.ordine.periodo ? ` (${a.ordine.periodo})` : ''}: {a.ordine.contenuti} contenuti, {a.ordine.pianoOrigine === 'ad' ? 'versione completa dell’AD' : 'prima versione del sito'}.
        </p>
      )}
      <section className={c('riquadro')}>
        <h2>E tu?</h2>
        <p>Non devi fare altro. Se il titolare ti chiede cosa succede adesso, la risposta è in questa pagina.</p>
      </section>
    </>
  );
}
