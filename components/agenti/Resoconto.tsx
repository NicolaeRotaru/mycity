import st from '@/components/agenti/scheda.module.css';
import sg from '@/components/agenti/tocca-a-sdg.module.css';
import { FASCE, type IdFascia } from '@/lib/agenti/fasce';
import { ETICHETTE_SERVIZI, SERVIZI_AGENZIA, type ServizioAgenzia } from '@/lib/agenzia/servizi-scelti';
import { NOME_SOLO_MYCITY } from '@/lib/agenzia/solo-mycity';
import { scriviVisita } from '@/lib/agenzia/visita-sdg';
import type { AttivitaDopoIlSi } from '@/lib/agenti/attivita';

/**
 * IL RESOCONTO DELL'ISCRIZIONE, PER IL VENDITORE — 3/12/2026.
 *
 * Nicola: «una volta che il cliente si è iscritto tramite il link, il venditore vede il resoconto: inscritto, i
 * servizi selezionati ed il giorno e ora dell'appuntamento». Quattro righe, in quest'ordine: iscritto (con giorno e
 * ora della conferma), l'abbonamento, i servizi che il titolare ha confermato nel link, giorno e ora
 * dell'appuntamento. Lo vede l'agente in cima a «Adesso tocca a SDG» (app/agente/tocca-a-sdg) e, con «Solo MyCity»,
 * nel riquadro dove ha creato il link (components/agenti/AggiungiAttivita.tsx). I dati li dà /api/agente/attivita,
 * che a un agente fa vedere solo le sue attività. Nessun dato del titolare (email, telefono): solo cosa ha scelto.
 * Giorno e ora sempre con `scriviVisita`, la stessa scrittura che legge il titolare (ora di Piacenza).
 * Armonia: le righe stanno a 13 px l'una dall'altra (`gap-f2`).
 */

export type DatiResoconto = Pick<AttivitaDopoIlSi, 'nome' | 'fascia' | 'gratis' | 'servizi' | 'accettatoIl' | 'visitaIl'>;

const c = (nomi: string) => nomi.split(/\s+/).filter(Boolean).map((n) => sg[n] ?? st[n] ?? n).join(' ');
const dataValida = (d: unknown): d is string => typeof d === 'string' && !Number.isNaN(Date.parse(d));

/** Quello che arriva dal server, controllato: `null` se non è un'attività con un nome (risposta vecchia o storta). */
export function datiDelResoconto(x: unknown): DatiResoconto | null {
  if (!x || typeof x !== 'object') return null;
  const d = x as Record<string, unknown>;
  if (typeof d.nome !== 'string' || !d.nome.trim()) return null;
  return {
    nome: d.nome,
    fascia: typeof d.fascia === 'string' && d.fascia in FASCE ? (d.fascia as IdFascia) : null,
    gratis: d.gratis === true,
    servizi: Array.isArray(d.servizi) ? SERVIZI_AGENZIA.filter((s) => (d.servizi as unknown[]).includes(s)) : null,
    accettatoIl: dataValida(d.accettatoIl) ? d.accettatoIl : null,
    visitaIl: dataValida(d.visitaIl) ? d.visitaIl : null,
  };
}

export default function Resoconto({ a }: { a: DatiResoconto }) {
  const iscritto = dataValida(a.accettatoIl) ? `Sì, ${scriviVisita(a.accettatoIl)}` : 'Sì';
  const abbonamento = a.gratis ? `${NOME_SOLO_MYCITY}, gratis` : a.fascia ? FASCE[a.fascia].nome : null;
  // Collaudo del 3/12: senza abbonamento leggibile (per esempio la lettura del segno «gratis» caduta) non si sa
  // nemmeno quali servizi ha: si dice, invece di promettere «tutti e quattro» a chi forse non ne ha nessuno.
  const serviziIgnoti = !a.gratis && !a.fascia;
  // Senza una scelta salvata valgono tutti e quattro (lib/agenzia/servizi-scelti.ts): si dice, non si nasconde.
  const servizi: ServizioAgenzia[] = a.gratis ? [] : a.servizi?.length ? a.servizi : [...SERVIZI_AGENZIA];
  const chiPassa = a.gratis
    ? 'Una persona di MyCity passa nell’attività a mettere online il negozio: prodotti, prezzi e foto.'
    : 'Il team creativo di SDG passa nell’attività per conoscere il locale e fare le prime foto.';
  return (
    <section className={c('riquadro resoconto')} aria-labelledby="resoconto-iscrizione">
      <h2 id="resoconto-iscrizione"><span aria-hidden="true">✓ </span>Iscrizione confermata: {a.nome}</h2>
      <dl className={`${c('righe')} gap-f2`}>
        <div className={c('riga')}>
          <dt>Iscritto</dt>
          <dd>{iscritto}</dd>
        </div>
        <div className={c('riga')}>
          <dt>Abbonamento</dt>
          <dd>{abbonamento ?? <span className={c('errore')}>non si legge da qui: chiedi a Nicola</span>}</dd>
        </div>
        <div className={c('riga')}>
          <dt>Servizi scelti</dt>
          <dd>
            {a.gratis ? (
              'Nessuno: entra solo su MyCity, senza servizi'
            ) : serviziIgnoti ? (
              <span className={c('errore')}>non si leggono da qui: chiedi a Nicola</span>
            ) : (
              <>
                <ul className={c('servizi')}>{servizi.map((s) => <li key={s}>{ETICHETTE_SERVIZI[s]}</li>)}</ul>
                {!a.servizi?.length && <span className={c('nota spiega')}>Nessuna scelta salvata: valgono tutti e quattro.</span>}
              </>
            )}
          </dd>
        </div>
        <div className={c('riga')}>
          <dt>Appuntamento</dt>
          <dd>
            {dataValida(a.visitaIl) ? (
              <>
                <b>{scriviVisita(a.visitaIl)}</b>
                <span className={c('nota spiega')}>{chiPassa}</span>
              </>
            ) : (
              <span className={c('errore')}>Da fissare: il titolare non l’ha scelto, Nicola lo chiama per fissarlo.</span>
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}
