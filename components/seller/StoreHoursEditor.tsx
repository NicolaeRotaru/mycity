'use client';

import { useEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { giorniDiChiusura, orariImpostati, type StoreHours, type HoursInterval } from '@/lib/store-hours';
import { giornoPiacenza } from '@/lib/tempo-piacenza';
import { DAYS, erroreDelleFasce, prossimaFascia } from './orari-validi';

export { erroreDegliOrari, erroreDelleFasce, prossimaFascia } from './orari-validi';


interface Props {
  value: StoreHours;
  onChange: (next: StoreHours) => void;
}

/**
 * Onda 3 (R12-009, cucitura B) — I GIORNI CHIUSI PER DATA SI SCRIVONO DA QUI.
 *
 * Dentro `store_hours` può stare `chiusure: ["AAAA-MM-GG", …]` (lib/store-hours.ts): la cassa, le
 * rotte che creano l'ordine, il webhook della carta e il freno della veloce non vendono consegne per
 * quei giorni. Mancava chi li scrivesse: Natale, il patrono, un giorno di ferie. Qui il negoziante
 * sceglie la data (da oggi in poi, il giorno di Piacenza), la vede nell'elenco e la toglie con la X.
 * I giorni già passati si tolgono da soli alla prossima modifica: non servono più a nessuno.
 */
type OrariConChiusure = StoreHours & { chiusure?: string[] };

/** «2026-12-25» → «25/12/2026». */
function giornoLeggibile(giorno: string): string {
  const [a, m, g] = giorno.split('-');
  return `${g}/${m}/${a}`;
}

/**
 * R08-012 — «FINITO PER OGGI» E «CHIUSO FINO AL…», PROMESSI AI NEGOZI DELLA PRIMA ONDATA.
 *
 * Tutti e due scrivono dentro `chiusure`, la stessa lista dei giorni chiusi per data: la leggono già la
 * cassa, le rotte che creano l'ordine, il webhook della carta e il freno della veloce, e non tocca gli
 * ordini già nati. «Finito per oggi» chiude il giorno di Piacenza di adesso: domani quel giorno è
 * passato e il negozio riparte da solo. «Chiuso fino al…» chiude ogni giorno da oggi a quello scelto,
 * compreso, al massimo `GIORNI_MASSIMI_DI_FILA` di fila: una chiusura più lunga si fa coi giorni della
 * settimana, e un anno sbagliato nel campo non riempie gli orari di centinaia di date.
 */
const GIORNI_MASSIMI_DI_FILA = 62;
const UN_GIORNO = 86_400_000;

/** I giorni da `da` a `a` compresi («AAAA-MM-GG»); vuoto se `a` viene prima o se sono troppi di fila. */
function giorniDiFila(da: string, a: string): string[] {
  const inizio = Date.parse(`${da}T00:00:00Z`);
  const fine = Date.parse(`${a}T00:00:00Z`);
  if (!Number.isFinite(inizio) || !Number.isFinite(fine) || fine < inizio) return [];
  const quanti = Math.round((fine - inizio) / UN_GIORNO) + 1;
  if (quanti > GIORNI_MASSIMI_DI_FILA) return [];
  return Array.from({ length: quanti }, (_, i) => new Date(inizio + i * UN_GIORNO).toISOString().slice(0, 10));
}

/** Editor visuale degli orari di apertura (più fasce/giorno per la pausa pranzo). */
export default function StoreHoursEditor({ value, onChange }: Props) {
  // 24/11/2026 — Il valore «senza orari» da cui questo editor ha riempito la settimana (vedi sotto):
  // serve a tornarci quando il negoziante annulla con la X tutte le fasce che ha aggiunto.
  const senzaOrari = useRef<StoreHours | null>(null);
  const [nuovaChiusura, setNuovaChiusura] = useState('');
  // R09-004 — Il giorno corrente è uno stato che si rilegge da solo (ogni minuto e al ritorno sulla
  // scheda): una pagina lasciata aperta oltre la mezzanotte non tiene etichetta, `min` e bottoni sul
  // giorno di ieri.
  const [oggi, setOggi] = useState(giornoPiacenza);
  useEffect(() => {
    const aggiorna = () => setOggi(giornoPiacenza());
    const ogniMinuto = setInterval(aggiorna, 60_000);
    const alRitorno = () => { if (document.visibilityState !== 'hidden') aggiorna(); };
    document.addEventListener('visibilitychange', alRitorno);
    window.addEventListener('focus', aggiorna);
    return () => {
      clearInterval(ogniMinuto);
      document.removeEventListener('visibilitychange', alRitorno);
      window.removeEventListener('focus', aggiorna);
    };
  }, []);
  const chiusure = giorniDiChiusura(value);
  const prossimeChiusure = chiusure.filter((g) => g >= oggi);
  /** Il valore con queste chiusure (solo da oggi in poi); senza chiusure la chiave non si scrive. */
  const conChiusure = (base: StoreHours, giorni: string[]): StoreHours => {
    const { chiusure: _vecchie, ...resto } = base as OrariConChiusure;
    // R09-004 — «Da oggi» è il giorno del clic, non quello in cui la pagina è stata disegnata (una
    // pagina lasciata aperta a mezzanotte avrebbe tenuto o buttato i giorni di ieri).
    const adesso = giornoPiacenza();
    const future = [...new Set(giorni.filter((g) => g >= adesso))].sort();
    return (future.length > 0 ? { ...resto, chiusure: future } : resto) as StoreHours;
  };
  const aggiungiChiusura = () => {
    // L'input dà «AAAA-MM-GG»: giorniDiChiusura lo rilegge e scarta un testo che non è una data vera.
    const giorno = giorniDiChiusura({ chiusure: [nuovaChiusura] })[0];
    if (!giorno || giorno < giornoPiacenza()) return;
    onChange(conChiusure(value, [...chiusure, giorno]));
    setNuovaChiusura('');
  };
  const togliChiusura = (giorno: string) => {
    onChange(conChiusure(value, chiusure.filter((g) => g !== giorno)));
  };
  // R08-012 — Le due scorciatoie della prima ondata (vedi `giorniDiFila`).
  const finitoOggi = chiusure.includes(oggi);
  const finitoPerOggi = () => onChange(conChiusure(value, [...chiusure, giornoPiacenza()]));
  const giornoScelto = giorniDiChiusura({ chiusure: [nuovaChiusura] })[0];
  const fila = giornoScelto && giornoScelto >= oggi ? giorniDiFila(oggi, giornoScelto) : [];
  const filaTroppoLunga = !!giornoScelto && giornoScelto >= oggi && fila.length === 0;
  const chiusoFinoAl = () => {
    // Il giorno di partenza è quello del clic (R09-004), non quello del disegno.
    const daOggi = giornoScelto ? giorniDiFila(giornoPiacenza(), giornoScelto) : [];
    if (daOggi.length === 0) return;
    onChange(conChiusure(value, [...chiusure, ...daOggi]));
    setNuovaChiusura('');
  };
  // 31/10/2026 — Si scrive sempre la settimana intera: un giorno mai toccato diventa «chiuso» (lista
  // vuota), come lo mostra già questo editor. Prima restava assente, e chi chiudeva tutti i giorni
  // per le ferie salvava una settimana a metà, che il sito leggeva «orari mai impostati» = sempre aperto.
  const setDay = (key: keyof StoreHours, intervals: HoursInterval[]) => {
    if (orariImpostati(value) === null) senzaOrari.current = value;
    const settimana: StoreHours = {};
    for (const d of DAYS) settimana[d.key] = value[d.key] ?? [];
    onChange({ ...value, ...settimana, [key]: intervals });
  };
  const addInterval = (key: keyof StoreHours) => {
    setDay(key, [...(value[key] ?? []), prossimaFascia(value[key])]);
  };
  const removeInterval = (key: keyof StoreHours, idx: number) => {
    const resto = (value[key] ?? []).filter((_, i) => i !== idx);
    // 24/11/2026 — Negozio senza orari: «+ orario» e poi la X è un annullare. Tolta l'ultima fascia
    // della settimana si torna a «senza orari», non a sette giorni vuoti (= chiuso sempre).
    // «Chiudi» resta un chiudere: la settimana chiusa per le ferie la scrive lui.
    const tuttaVuota = DAYS.every((d) => (d.key === key ? resto : value[d.key] ?? []).length === 0);
    if (tuttaVuota && senzaOrari.current) {
      // I giorni chiusi scritti nel frattempo restano: l'annullare riguarda solo le fasce.
      onChange(conChiusure(senzaOrari.current, chiusure));
      return;
    }
    setDay(key, resto);
  };
  const setTime = (key: keyof StoreHours, idx: number, pos: 0 | 1, time: string) => {
    const cur = (value[key] ?? []).map((iv) => [...iv] as HoursInterval);
    if (!cur[idx]) return;
    cur[idx][pos] = time;
    setDay(key, cur);
  };

  // 2459 — Orari mai impostati: il sito accetta ordini a ogni ora, quindi i giorni non
  // si chiamano «Chiuso» (sarebbe il contrario di quello che vede il cliente).
  const maiImpostati = orariImpostati(value) === null;
  // R08-003 — La settimana scritta tutta chiusa (lib/store-hours.ts, `orariImpostati`) vuol dire «chiuso
  // sempre»: nessun ordine, a nessuna ora. Era scritto solo «Chiuso» giorno per giorno, e chi ci finiva
  // per sbaglio (la X sull'ultima fascia, dati vecchi) non lo sapeva: ora l'editor lo dice.
  const settimanaTuttaChiusa = !maiImpostati && DAYS.every((d) => (value[d.key] ?? []).length === 0);
  return (
    <div className="space-y-1">
      {maiImpostati && (
        <p role="note" className="mb-2 rounded-lg border border-accent-200 bg-accent-50 px-3 py-2 text-xs text-accent-900">
          Orari non ancora impostati: per ora il negozio riceve ordini a qualunque ora. Aggiungi le fasce di apertura qui sotto.
        </p>
      )}
      {settimanaTuttaChiusa && (
        <p role="status" className="mb-2 rounded-lg border border-secondary-200 bg-secondary-50 px-3 py-2 text-xs text-secondary-800">
          Tutti i giorni sono chiusi: il negozio non riceve ordini finché non aggiungi un orario. Per qualche giorno di ferie usa «Giorni di chiusura» qui sotto.
        </p>
      )}
      {DAYS.map((d) => {
        const intervals = value[d.key] ?? [];
        const closed = intervals.length === 0;
        const errore = erroreDelleFasce(intervals);
        return (
          <div key={d.key} className="flex flex-wrap items-center gap-2 py-2 border-b border-cream-100 last:border-0">
            <span className="w-24 text-sm font-medium text-ink-700 shrink-0">{d.label}</span>
            {closed ? (
              <span className="text-sm text-ink-400 flex-1">{maiImpostati ? 'Non impostato' : 'Chiuso'}</span>
            ) : (
              <div className="flex flex-wrap items-center gap-2 flex-1">
                {intervals.map((iv, idx) => (
                  <span key={idx} className="inline-flex items-center gap-1 bg-cream-50 border border-cream-200 rounded-lg px-2 py-1">
                    <input
                      type="time"
                      value={iv[0]}
                      onChange={(e) => setTime(d.key, idx, 0, e.target.value)}
                      aria-label={`${d.label} apertura`}
                      className="text-sm bg-transparent focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-700 rounded"
                    />
                    <span className="text-ink-400">–</span>
                    <input
                      type="time"
                      value={iv[1]}
                      onChange={(e) => setTime(d.key, idx, 1, e.target.value)}
                      aria-label={`${d.label} chiusura`}
                      className="text-sm bg-transparent focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-700 rounded"
                    />
                    <button
                      type="button"
                      onClick={() => removeInterval(d.key, idx)}
                      aria-label="Rimuovi orario"
                      className="text-ink-400 hover:text-rose-600 ml-0.5"
                    >
                      <X size={14} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => addInterval(d.key)}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary-700 hover:text-primary-800"
              >
                <Plus size={14} /> orario
              </button>
              {!closed && (
                <button
                  type="button"
                  // 24/11/2026 — «Chiudi» è una scelta: da qui la X non riporta più a «senza orari».
                  onClick={() => { senzaOrari.current = null; setDay(d.key, []); }}
                  className="text-xs text-ink-400 hover:text-rose-600"
                >
                  Chiudi
                </button>
              )}
            </div>
            {errore && <p role="alert" className="w-full text-xs font-medium text-secondary-600">{errore}</p>}
          </div>
        );
      })}
      <p className="text-xs text-ink-500 pt-2">Aggiungi più fasce per la pausa pranzo. &quot;Chiudi&quot; segna il giorno come chiuso.</p>

      <div className="mt-4 border-t border-cream-200 pt-4">
        <p className="text-sm font-medium text-ink-700">Giorni di chiusura</p>
        <p className="mb-2 text-xs text-ink-500">
          Natale, il patrono, un giorno di ferie: in quei giorni il negozio non riceve ordini da consegnare.
        </p>
        {finitoOggi ? (
          <p className="mb-2 text-sm font-medium text-ink-700">
            Finito per oggi: niente più ordini da consegnare oggi. Domani il negozio riparte da solo.
          </p>
        ) : (
          <button
            type="button"
            onClick={finitoPerOggi}
            className="mb-2 inline-flex items-center gap-1 rounded-lg border border-cream-200 bg-white px-3 py-1.5 text-sm font-medium text-ink-800 hover:border-primary-200"
          >
            Finito per oggi
          </button>
        )}
        {prossimeChiusure.length > 0 && (
          <ul className="mb-2 flex flex-wrap gap-2" aria-label="Giorni di chiusura scelti">
            {prossimeChiusure.map((g) => (
              <li key={g} className="inline-flex items-center gap-1 rounded-lg border border-cream-200 bg-cream-50 px-2 py-1 text-sm text-ink-700">
                Chiuso il {giornoLeggibile(g)}
                <button
                  type="button"
                  onClick={() => togliChiusura(g)}
                  aria-label={`Togli la chiusura del ${giornoLeggibile(g)}`}
                  className="ml-0.5 text-ink-400 hover:text-rose-600"
                >
                  <X size={14} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="giorno-di-chiusura" className="sr-only">Giorno di chiusura</label>
          <input
            id="giorno-di-chiusura"
            type="date"
            min={oggi}
            value={nuovaChiusura}
            onChange={(e) => setNuovaChiusura(e.target.value)}
            className="rounded-lg border border-cream-200 bg-white px-2 py-1 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-700"
          />
          <button
            type="button"
            onClick={aggiungiChiusura}
            disabled={!nuovaChiusura || nuovaChiusura < oggi}
            className="inline-flex items-center gap-1 text-xs font-medium text-primary-700 hover:text-primary-800 disabled:opacity-50"
          >
            <Plus size={14} /> Chiuso questo giorno
          </button>
          <button
            type="button"
            onClick={chiusoFinoAl}
            disabled={fila.length === 0}
            className="inline-flex items-center gap-1 text-xs font-medium text-primary-700 hover:text-primary-800 disabled:opacity-50"
          >
            <Plus size={14} /> Chiuso da oggi fino a questo giorno
          </button>
        </div>
        {filaTroppoLunga && (
          <p className="mt-1 text-xs text-ink-500">
            «Chiuso fino al…» vale al massimo {GIORNI_MASSIMI_DI_FILA} giorni di fila: per una chiusura più lunga usa «Chiudi» sui giorni della settimana.
          </p>
        )}
      </div>
    </div>
  );
}
