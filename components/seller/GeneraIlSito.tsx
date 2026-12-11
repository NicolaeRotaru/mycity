'use client';

import { useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Loader2, LogIn, RefreshCw, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  CONTROLLO_OGNI_MS,
  FRASI,
  avvisoDelPulsante,
  fraseDelConto,
  fraseDelTentativo,
  motivoDaMostrare,
  ogniQuantoRiprovare,
  percorsoPerRientrare,
  pulsanteFermo,
  testoDelPulsante,
  type StatoPerIlNegozio,
} from '@/lib/agenzia/sito-dal-pulsante-pagina';
import { FRASI_RITOCCO, letturaDelRitocco, ritoccoAperto, type Pezzo } from '@/lib/agenzia/ritocco-del-sito-pagina';
import { CHIAVE_RITOCCO, ChatDelPezzo, SceltaDelPezzo, leggiRitocco } from './RitoccoDelSito';

/**
 * IL PULSANTE «GENERA IL MIO SITO» — 09/12/2026 (migrazione 999zt, rotta /api/seller/sito-generato).
 *
 * Nicola, 9/12 verso le 23:10: il negozio preme, l'AD scrive il sito e il sito va online in questa pagina, subito,
 * senza anteprima da approvare. Il riquadro dice in parole semplici a che punto è:
 *  · nessun sito → «Genera il mio sito»; un sito online → il link e «Rifai il sito»;
 *  · mentre l'AD scrive → «di solito 5-15 minuti, a volte fino a 45», e la pagina ricontrolla ogni 21 secondi;
 *  · se va storto → il motivo e «Riprova» (il sito di prima, se c'è, resta online);
 *  · sotto il pulsante UNA riga sola: il conto del mese («Puoi rifarlo ancora 9 volte su 10 questo mese») o, a
 *    pulsante fermo, il primo motivo (il mese, i 3 del negozio di oggi, i siti del giorno di tutti);
 *  · chi non può premere legge perché («Prima scrivi il nome del tuo negozio nel profilo»), senza pulsante.
 * Prima della migrazione la rotta dice che il pulsante non è acceso: il riquadro non si mostra.
 *
 * 11/12/2026 — «Rifai il sito» apre la scelta: un pezzo solo (con una chat sul compito, RitoccoDelSito.tsx) o
 * «Tutto il sito, da capo», che fa quello che faceva il pulsante prima. Senza la 999zu, o senza un sito da ritoccare,
 * il pulsante rifà tutto il sito come prima.
 *
 * Armonia (skill `armonia`): spazi di Fibonacci (`p-f3`, `gap-f2`, `mt-f2`) e il controllo ogni 21 secondi, un
 * numero di Fibonacci fra i 20 e i 30 chiesti. Niente trama dietro al testo, niente sigle.
 */

export const CHIAVE_SITO_GENERATO = ['seller', 'sito-generato'] as const;

export type Lettura = { stato: StatoPerIlNegozio | null; errore: string | null };

/**
 * Quinto collaudo (M1): «Riprova fra poco» non era vero, perché dopo una lettura fallita la pagina smetteva di
 * ricontrollare. Adesso riprova da sola ogni 21 secondi (`ogniQuantoRileggere`) e lo dice. Il testo è sempre
 * questo: quello del server o del middleware (un 429, un 500) non arriva al negozio.
 */
export const NON_LETTO = 'Non riesco a leggere il tuo sito adesso: riprovo da solo fra poco.';

/**
 * Il riquadro nascosto: chi non è (o non è più) un negozio collegato non vede il pulsante, né un errore tecnico.
 * Ricollaudo del 10/12: un 401 (sessione scaduta) o un 403 (non è un negozio) del middleware finivano nel riquadro
 * «non letto» col testo tecnico del middleware. Adesso il riquadro non si mostra.
 */
const NASCOSTO: StatoPerIlNegozio = {
  acceso: false, puoGenerare: false, perche: null, stato: 'nessuno', online: false, indirizzo: null, onlineDal: null,
  motivo: null, abbonato: false, pagine: 0, conto: null,
};

const NON_LETTA: Lettura = { stato: null, errore: NON_LETTO };

/**
 * La lettura dello stato. Sesto collaudo (B-m2): una lettura fallita (rete caduta, tempo scaduto, un 503) LANCIA, e
 * react-query tiene da sé l'ultima lettura buona. Prima ogni guasto diventava «non letto» e prendeva il posto dei
 * dati buoni: per 21 secondi spariva «Apri il tuo sito» e tornava «scrivici dall'Aiuto». «Non letto» si mostra solo
 * se una lettura buona non c'è mai stata (`letturaDaMostrare`). Il 403 (non è un negozio) nasconde il riquadro; il
 * 401 dice che la sessione è scaduta (B-m1), invece di farlo sparire senza una parola.
 */
export async function leggiStato(): Promise<Lettura> {
  const r = await fetch('/api/seller/sito-generato', { cache: 'no-store', signal: AbortSignal.timeout(13_000) });
  if (r.status === 401) return { stato: null, errore: FRASI.sessioneScaduta };
  if (r.status === 403) return { stato: NASCOSTO, errore: null };
  const corpo = (await r.json().catch(() => null)) as { ok?: boolean; data?: StatoPerIlNegozio } | null;
  if (r.ok && corpo?.ok && corpo.data) return { stato: corpo.data, errore: null };
  throw new Error(NON_LETTO);
}

/** Quello da mostrare: l'ultima lettura buona; «non letto» solo se non ce n'è mai stata una e l'ultima è fallita. */
export const letturaDaMostrare = (data: Lettura | undefined, fallita: boolean): Lettura | undefined => data ?? (fallita ? NON_LETTA : undefined);

/** La domanda dello stato, la stessa per il riquadro e per la pagina (che la legge per non contraddirlo). */
export const DOMANDA_DEL_SITO = { queryKey: CHIAVE_SITO_GENERATO, queryFn: leggiStato, retry: false } as const;

export type CosaMostra = 'niente' | 'non_letto' | 'perche' | 'riquadro';

/**
 * Cosa mostra il riquadro, in un posto solo: lo usa il riquadro e lo usa la pagina «Sito web», che col riquadro
 * visibile non manda più all'Aiuto per rifare il sito (quinto collaudo, M5). Il riquadro si nasconde se il
 * pulsante non è acceso, o se la vetrina ha già un sito suo e il pulsante non ha niente da dire (nessun sito del
 * pulsante online, nessuna richiesta mai fatta). Chi non può premere legge perché, se il server lo dice.
 */
export function cosaMostra(l: Lettura | undefined, giaAPosto: boolean): CosaMostra {
  if (!l) return 'niente';
  const s = l.stato;
  if (!s) return 'non_letto';
  if (!s.acceso) return 'niente';
  // Sesto collaudo (B-m6): chi non può premere legge perché anche se la vetrina ha un sito suo o non si legge.
  if (!s.puoGenerare) return s.perche ? 'perche' : 'niente';
  if (giaAPosto && !s.online && s.stato === 'nessuno') return 'niente';
  return 'riquadro';
}

/**
 * `stato`: quello che la risposta di una pressione riuscita porta già (la corsa presa, il conto nuovo). Settimo
 * collaudo (M2): il riquadro non lo guardava. Se subito dopo la rilettura cadeva, react-query teneva la lettura di
 * PRIMA della pressione: il riquadro tornava a «Genera il mio sito» col conto vecchio mentre l'AD scriveva.
 */
type Pressione = { ok: boolean; messaggio: string | null; nascondi: boolean; stato?: StatoPerIlNegozio | null };

/**
 * Quinto collaudo: il 401, il 403, il 429 e il 503 del middleware uscivano col loro testo tecnico. Il 403 nasconde
 * il riquadro, come per la lettura; il 401 dice che la sessione è scaduta (sesto collaudo, B-m1); ogni altra
 * risposta passa da `avvisoDelPulsante`.
 */
async function premi(): Promise<Pressione> {
  const r = await fetch('/api/seller/sito-generato', { method: 'POST', cache: 'no-store' });
  if (r.status === 401) return { ok: false, messaggio: FRASI.sessioneScaduta, nascondi: false };
  if (r.status === 403) return { ok: false, messaggio: null, nascondi: true };
  const corpo = (await r.json().catch(() => null)) as { ok?: boolean; data?: { stato?: StatoPerIlNegozio }; error?: { message?: string } } | null;
  if (r.ok && corpo?.ok) return { ok: true, messaggio: null, nascondi: false, stato: corpo.data?.stato ?? null };
  return { ok: false, messaggio: avvisoDelPulsante(r.status, corpo?.error?.message), nascondi: false };
}

/**
 * `giaAPosto`: la vetrina ha già un sito suo («Questo ce l'hai già»). Ricollaudo del 10/12: la pagina non montava
 * il riquadro, e chi aveva una corsa in corso o un sito del pulsante online perdeva il suo stato appena il sito
 * finiva nella vetrina. Adesso il riquadro si nasconde solo se non ha niente da dire: nessun sito del pulsante
 * online e nessuna richiesta mai fatta.
 */
/**
 * Sesto collaudo (M2): l'avviso di una pressione vale per lo stato in cui si è premuto. La risposta persa (rete del
 * telefono, il tempo della funzione scaduto) lasciava «Non riesco a generare il sito adesso» accanto a «in
 * preparazione» e poi a «Il tuo sito è online». Adesso l'avviso sparisce appena la lettura dice che qualcosa è
 * cambiato: la corsa partita, finita, il conto delle pressioni.
 */
const firmaDello = (s: StatoPerIlNegozio | null | undefined): string =>
  s ? JSON.stringify([s.stato, s.online, s.onlineDal, s.motivo, s.conto?.usati ?? null, s.conto?.provatiOggi ?? null]) : '';

export default function GeneraIlSito({ giaAPosto = false }: { giaAPosto?: boolean }) {
  const qc = useQueryClient();
  const percorso = usePathname() ?? '/seller';
  const [avviso, setAvviso] = useState<{ testo: string; firma: string } | null>(null);
  // Settimo collaudo (B-m-d): l'ora dell'ultima pressione non riuscita, finché lo stato resta quello in cui si è premuto.
  const [tentativo, setTentativo] = useState<{ testo: string; firma: string } | null>(null);
  const premutoSu = useRef('');
  const { data: letta, isLoading, isError } = useQuery({
    ...DOMANDA_DEL_SITO,
    // Settimo collaudo (M2): dopo una lettura caduta si riprova ogni 21 secondi, qualunque fosse l'ultima buona.
    refetchInterval: (q) => ogniQuantoRiprovare(letturaDaMostrare(q.state.data, q.state.status === 'error'), q.state.status === 'error'),
    // Quinto collaudo: la pagina aperta in due schede. Tornando sull'altra si rilegge, anche se l'app di solito non
    // lo fa (QueryProvider): altrimenti mostrava «Genera il mio sito» con la corsa già partita dalla prima.
    refetchOnWindowFocus: 'always',
  });
  const data = letturaDaMostrare(letta, isError);
  // 11/12/2026 — Il ritocco di un pezzo: la scelta aperta, il pezzo appena scelto, la chat finita chiusa a mano.
  const [scelta, setScelta] = useState(false);
  const [pezzoScelto, setPezzoScelto] = useState<Pezzo | null>(null);
  const [chatChiusa, setChatChiusa] = useState('');
  const { data: rilettoRitocco, isPending: ritoccoInLettura, isError: ritoccoNonLetto, refetch: rileggiRitocco } = useQuery({
    queryKey: CHIAVE_RITOCCO,
    queryFn: leggiRitocco,
    retry: false,
    enabled: !!data?.stato?.online,
    refetchInterval: (q) => (letturaDelRitocco(q.state.data)?.corrente?.stato === 'in_corso' ? CONTROLLO_OGNI_MS : false),
    refetchOnWindowFocus: 'always',
  });
  // Solo una risposta che è davvero del ritocco: qualunque altra cosa vuol dire «rifai tutto il sito, come prima».
  const ritocco = data?.stato?.online ? letturaDelRitocco(rilettoRitocco) : null;
  // Collaudo dell'11/12 (D1): finché la lettura del ritocco non è arrivata, o se è caduta senza una lettura buona,
  // «Rifai il sito» NON ripiega sul sito intero (sarebbe una pressione spesa per una cosa che il negozio non ha
  // scelto). Mentre arriva il pulsante resta fermo con «Un attimo…»; se è caduta si apre la scelta con l'errore e
  // «Riprova», e il sito intero parte solo se il negozio tocca «Tutto il sito, da capo».
  const ritoccoAttesoOnline = !!data?.stato?.online;
  const ritoccoInAttesa = ritoccoAttesoOnline && rilettoRitocco === undefined && ritoccoInLettura && !ritoccoNonLetto;
  const ritoccoCaduto = ritoccoAttesoOnline && rilettoRitocco === undefined && ritoccoNonLetto;
  const azione = useMutation({
    mutationFn: premi,
    onSuccess: (r) => {
      if (r.nascondi) qc.setQueryData<Lettura>(CHIAVE_SITO_GENERATO, { stato: NASCOSTO, errore: null });
      // Settimo collaudo (M2): lo stato della pressione vale finché non arriva una lettura buona dopo di lei.
      // Ottavo collaudo (A5): mai «nessuna corsa» dopo una pressione riuscita. Se il server lo dicesse, la memoria resta
      // com'è e decide la rilettura qui sotto (`onSettled`).
      else if (r.ok && r.stato && r.stato.stato !== 'nessuno') qc.setQueryData<Lettura>(CHIAVE_SITO_GENERATO, { stato: r.stato, errore: null });
      setAvviso(r.ok || r.nascondi || !r.messaggio ? null : { testo: r.messaggio, firma: premutoSu.current });
      if (!r.ok && !r.nascondi) setTentativo({ testo: fraseDelTentativo(Date.now()), firma: premutoSu.current });
    },
    onError: () => {
      setAvviso({ testo: FRASI.guasto, firma: premutoSu.current });
      setTentativo({ testo: fraseDelTentativo(Date.now()), firma: premutoSu.current });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: CHIAVE_SITO_GENERATO }),
  });

  if (isLoading || !data) return null;
  const cosa = cosaMostra(data, giaAPosto);
  if (cosa === 'niente') return null;
  const s = data.stato;
  // Lo stato non si legge: si dice, la pagina riprova da sola, e «Riprova» lo fa subito. Con la sessione scaduta
  // rileggere non serve: il pulsante porta a rientrare e poi di nuovo qui (settimo collaudo, B-m-b).
  if (!s || cosa === 'non_letto') {
    return (
      <section className="mb-f2 rounded-2xl border border-cream-300 bg-white p-f3 shadow-warm" aria-live="polite" data-testid="genera-il-sito-non-letto">
        <p className="text-sm text-ink-700">{data.errore}</p>
        <div className="mt-f2">
          {data.errore === FRASI.sessioneScaduta ? (
            <Button variant="secondary" size="sm" icon={LogIn} href={percorsoPerRientrare(percorso)}>
              Rientra
            </Button>
          ) : (
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => qc.invalidateQueries({ queryKey: CHIAVE_SITO_GENERATO })}>
              Riprova
            </Button>
          )}
        </div>
      </section>
    );
  }
  // Chi non può premere legge perché, senza pulsante (quinto collaudo: la frase del server si perdeva).
  if (cosa === 'perche') {
    return (
      <section className="mb-f2 rounded-2xl border border-cream-300 bg-white p-f3 shadow-warm" aria-labelledby="genera-il-sito" data-testid="genera-il-sito-perche">
        <h2 id="genera-il-sito" className="inline-flex items-center gap-f1 text-xl font-bold text-ink-900">
          <Sparkles size={20} className="shrink-0 text-primary-700" aria-hidden /> Il tuo sito, scritto per te
        </h2>
        <p className="mt-f1 text-sm text-ink-700">{s.perche}</p>
      </section>
    );
  }

  const inCorso = s.stato === 'in_corso';
  const fermo = pulsanteFermo(s.conto);
  // Quinto collaudo (M4): una riga sola sotto il pulsante, e nessuna mentre l'AD scrive.
  const riga = inCorso ? null : fraseDelConto(s);
  // Ricollaudo del 10/12: l'avviso del pulsante non ripete una frase che il riquadro mostra già (il motivo, la riga
  // sotto il pulsante). Con la pagina aperta da prima e il tetto scattato intanto, la frase usciva due volte.
  const giaDetto = [!inCorso ? s.motivo : null, riga];
  const avvisoDaMostrare = avviso && avviso.firma === firmaDello(s) && !giaDetto.includes(avviso.testo) ? avviso.testo : null;
  const tentativoDaMostrare = !inCorso && tentativo && tentativo.firma === firmaDello(s) ? tentativo.testo : null;
  // Il ritocco: la chat del database (aperta, o finita da poco e non chiusa a mano), o quella appena aperta qui.
  const corrente = ritocco?.corrente ?? null;
  const firmaChat = corrente ? `${corrente.pezzo}|${corrente.messaggi[0]?.il ?? ''}` : '';
  const chatDelDatabase = !!corrente && (ritoccoAperto(ritocco) || firmaChat !== chatChiusa);
  const ritoccoInCorso = ritoccoAperto(ritocco);
  const puoRitoccare = !!ritocco?.acceso && s.online && !inCorso;
  const pulsanteApreLaScelta = (puoRitoccare || (ritoccoCaduto && s.online && !inCorso)) && !chatDelDatabase && !pezzoScelto;
  const fermoPerIlRitocco = ritoccoInAttesa && s.online && !inCorso;
  const tuttoDaCapo = () => { setScelta(false); setAvviso(null); premutoSu.current = firmaDello(s); azione.mutate(); };

  return (
    <section className="mb-f2 rounded-2xl border border-cream-300 bg-white p-f3 shadow-warm" aria-labelledby="genera-il-sito" data-testid="genera-il-sito">
      {/* Come il riquadro di chi il sito l'ha già ricevuto (SitoConsegnato): il titolo del riquadro principale è text-xl. */}
      <h2 id="genera-il-sito" className="inline-flex items-center gap-f1 text-xl font-bold text-ink-900">
        <Sparkles size={20} className="shrink-0 text-primary-700" aria-hidden /> Il tuo sito, scritto per te
      </h2>
      <p className="mt-f1 text-sm text-ink-700">
        Scriviamo un sito fino a {s.pagine} pagine con i dati della tua vetrina, e lo mettiamo online appena è pronto.
      </p>

      <div className="mt-f2 grid gap-f2" aria-live="polite">
        {/* La chat del pezzo: dice lei cosa succede, al posto dell'attesa del sito intero. */}
        {ritocco && chatDelDatabase && corrente && (
          <ChatDelPezzo ritocco={ritocco} pezzo={corrente.pezzo} onChiudi={() => { setChatChiusa(firmaChat); setPezzoScelto(null); }} />
        )}
        {ritocco && !chatDelDatabase && pezzoScelto && puoRitoccare && (
          <ChatDelPezzo ritocco={ritocco} pezzo={pezzoScelto} onIndietro={() => { setPezzoScelto(null); setScelta(true); }} />
        )}

        {inCorso && !ritoccoInCorso && (
          <p className="inline-flex items-start gap-f1 rounded-xl border border-primary-200 bg-primary-50 p-f2 text-sm text-ink-900">
            <Loader2 size={16} className="mt-0.5 shrink-0 animate-spin text-primary-700" aria-hidden />
            <span>
              Il tuo sito è in preparazione: di solito 5-15 minuti, a volte fino a 45. Puoi chiudere la pagina, quando torni lo trovi qui.
              {s.online && ' Intanto resta online il sito di prima.'}
            </span>
          </p>
        )}

        {!inCorso && s.motivo && !chatDelDatabase && (
          <div role="alert" className="rounded-xl border border-cream-300 bg-cream-50 p-f2 text-sm text-ink-900">
            {/* Decimo collaudo (B m-1): all'abbonato non si parla del «tuo mese», che non ha un tetto. */}
            <p>{motivoDaMostrare(s.motivo, s.abbonato)}</p>
            {s.online && <p className="mt-f1 text-ink-700">Il sito di prima resta online.</p>}
          </div>
        )}

        {s.online && s.indirizzo && (
          <div className="rounded-xl border border-olive-200 bg-olive-50 p-f2 text-sm text-olive-900">
            <p className="font-semibold">Il tuo sito è online</p>
            <a href={s.indirizzo} target="_blank" rel="noopener noreferrer" className="mt-f1 inline-flex items-center gap-f1 break-all font-semibold text-primary-700 underline underline-offset-2">
              Apri il tuo sito <ExternalLink size={14} aria-hidden />
            </a>
          </div>
        )}

        {/* Con n8n giù o col tetto pieno, la risposta del pulsante e lo stato riletto dicono la stessa frase: una volta. */}
        {avvisoDaMostrare && <p role="alert" className="text-sm font-semibold text-ink-900">{motivoDaMostrare(avvisoDaMostrare, s.abbonato)}</p>}
        {avvisoDaMostrare === FRASI.sessioneScaduta && (
          <div>
            <Button variant="secondary" size="sm" icon={LogIn} href={percorsoPerRientrare(percorso)}>
              Rientra
            </Button>
          </div>
        )}

        {pulsanteApreLaScelta && scelta && !ritocco && ritoccoCaduto && (
          <div className="rounded-xl border border-cream-300 bg-cream-50 p-f2" data-testid="ritocco-non-letto">
            <p role="alert" className="text-sm text-ink-900">{FRASI_RITOCCO.nonLetto}</p>
            <div className="mt-f1 flex flex-wrap gap-f1">
              <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => { void rileggiRitocco(); }}>Riprova</Button>
              <Button variant="secondary" size="sm" onClick={tuttoDaCapo} disabled={fermo || azione.isPending}>Tutto il sito, da capo</Button>
              <Button variant="secondary" size="sm" onClick={() => setScelta(false)}>Chiudi</Button>
            </div>
          </div>
        )}
        {pulsanteApreLaScelta && scelta && ritocco && (
          <SceltaDelPezzo
            ritocco={ritocco}
            fermo={fermo || azione.isPending}
            onPezzo={(p) => { setScelta(false); setPezzoScelto(p); }}
            onTutto={tuttoDaCapo}
            onChiudi={() => setScelta(false)}
          />
        )}

        {!inCorso && !(pulsanteApreLaScelta && scelta) && !(pezzoScelto && puoRitoccare) && !(chatDelDatabase && corrente) && (
          <div className="flex flex-wrap items-center gap-f2">
            <Button
              onClick={pulsanteApreLaScelta ? () => { setAvviso(null); setScelta(true); } : () => { setAvviso(null); premutoSu.current = firmaDello(s); azione.mutate(); }}
              loading={azione.isPending}
              disabled={azione.isPending || fermo || fermoPerIlRitocco}
              icon={s.online || s.motivo ? RefreshCw : Sparkles}
            >
              {fermoPerIlRitocco ? 'Un attimo…' : pulsanteApreLaScelta ? 'Rifai il sito' : testoDelPulsante(s)}
            </Button>
          </div>
        )}

        {riga && <p className={fermo ? 'text-sm text-ink-700' : 'text-xs text-ink-600'} data-testid="genera-il-sito-riga">{riga}</p>}
        {tentativoDaMostrare && <p className="text-xs text-ink-600" data-testid="genera-il-sito-tentativo">{tentativoDaMostrare}</p>}
      </div>
    </section>
  );
}
