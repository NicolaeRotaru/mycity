'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, RefreshCw, Send, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { FRASI, avvisoDelPulsante } from '@/lib/agenzia/sito-dal-pulsante-pagina';
import {
  FRASI_RITOCCO,
  MESSAGGIO_MASSIMO,
  NOME_SUL_PULSANTE,
  PEZZI,
  letturaDelRitocco,
  type Pezzo,
  type StatoDelRitocco,
} from '@/lib/agenzia/ritocco-del-sito-pagina';

/**
 * «RIFAI» SU UN PEZZO SOLO DEL SITO — 11/12/2026 (migrazione 999zu, rotta /api/seller/sito-generato/ritocco).
 *
 * Dentro il riquadro «Il tuo sito, scritto per te» (GeneraIlSito.tsx):
 *  · «Rifai il sito» apre la scelta: i pezzi del sito e, per ultima, «Tutto il sito, da capo» (il pulsante di prima);
 *  · scelto il pezzo si apre una chat: la prima domanda la fa la pagina, subito, con il testo di oggi del pezzo, da
 *    2 a 4 risposte pronte (toccandone una finisce nel campo, da completare) e un campo per scrivere;
 *  · mentre l'AD lavora la chat dice cosa succede e quanto ci vuole; ricaricando la pagina riparte da dove era,
 *    perché la chat sta nel database e la rotta la rimanda.
 * Armonia (skill `armonia`): spazi di Fibonacci (`p-f2`, `gap-f1`, `mt-f2`), niente trama dietro al testo.
 */

export const CHIAVE_RITOCCO = ['seller', 'sito-ritocco'] as const;

/** La lettura della chat. Una risposta che non è del ritocco (o un guasto) diventa `null`: la pagina rifà tutto il sito. */
export async function leggiRitocco(): Promise<StatoDelRitocco | null> {
  const r = await fetch('/api/seller/sito-generato/ritocco', { cache: 'no-store', signal: AbortSignal.timeout(13_000) });
  // Collaudo dell'11/12 (D1): una risposta che non è andata (un 503, la sessione scaduta) LANCIA. Prima diventava
  // `null`, cioè «il ritocco non c'è», e «Rifai il sito» rifaceva tutto il sito spendendo una pressione.
  if (!r.ok) throw new Error(FRASI_RITOCCO.nonLetto);
  const corpo = (await r.json().catch(() => null)) as { ok?: boolean; data?: unknown } | null;
  if (!corpo?.ok) throw new Error(FRASI_RITOCCO.nonLetto);
  return letturaDelRitocco(corpo.data);
}

type Invio = { azione: 'inizia'; pezzo: Pezzo; messaggio: string } | { azione: 'rispondi'; messaggio: string };
type EsitoInvio = { ok: true; stato: StatoDelRitocco | null } | { ok: false; messaggio: string };

async function manda(corpo: Invio): Promise<EsitoInvio> {
  const r = await fetch('/api/seller/sito-generato/ritocco', {
    method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo),
  });
  if (r.status === 401) return { ok: false, messaggio: FRASI.sessioneScaduta };
  const j = (await r.json().catch(() => null)) as { ok?: boolean; data?: { stato?: unknown }; error?: { message?: string } } | null;
  if (r.ok && j?.ok) return { ok: true, stato: letturaDelRitocco(j.data?.stato) };
  const m = (j?.error?.message ?? '').trim();
  // Le frasi del ritocco passano così come sono; le altre dalla regola del pulsante (mai un testo tecnico).
  const nostre = new Set<string>((Object.values(FRASI_RITOCCO) as unknown[]).filter((x): x is string => typeof x === 'string'));
  return { ok: false, messaggio: nostre.has(m) || r.status === 400 ? m || FRASI_RITOCCO.vuoto : avvisoDelPulsante(r.status, m) };
}

const ETICHETTA: Record<'pagina' | 'negozio' | 'ad', string> = { pagina: 'MyCity', negozio: 'Tu', ad: 'MyCity' };

/** La scelta del pezzo: i pezzi del sito, poi «Tutto il sito, da capo». */
export function SceltaDelPezzo({ ritocco, onPezzo, onTutto, onChiudi, fermo }: {
  ritocco: StatoDelRitocco; onPezzo: (p: Pezzo) => void; onTutto: () => void; onChiudi: () => void; fermo: boolean;
}) {
  return (
    <div className="rounded-xl border border-cream-300 bg-cream-50 p-f2" data-testid="ritocco-scelta">
      <div className="flex items-start justify-between gap-f1">
        <p className="text-sm font-semibold text-ink-900">Cosa vuoi rifare?</p>
        <button type="button" onClick={onChiudi} className="rounded-full p-1 text-ink-600 hover:bg-cream-200" aria-label="Chiudi la scelta">
          <X size={16} aria-hidden />
        </button>
      </div>
      <div className="mt-f1 flex flex-wrap gap-f1">
        {ritocco.pezzi.map((p) => (
          <Button key={p.pezzo} variant="secondary" size="sm" onClick={() => onPezzo(p.pezzo)} disabled={fermo}>
            {NOME_SUL_PULSANTE[p.pezzo]}
          </Button>
        ))}
        <Button variant="secondary" size="sm" icon={RefreshCw} onClick={onTutto} disabled={fermo}>
          Tutto il sito, da capo
        </Button>
      </div>
    </div>
  );
}

/**
 * La chat di un pezzo. `pezzo` + nessun `corrente`: la pagina ha appena fatto la prima domanda. `corrente`: il ritocco
 * del database (aperto o finito da poco), coi suoi messaggi.
 */
export function ChatDelPezzo({ ritocco, pezzo, onIndietro, onChiudi }: {
  ritocco: StatoDelRitocco; pezzo: Pezzo; onIndietro?: () => void; onChiudi?: () => void;
}) {
  const qc = useQueryClient();
  const [testo, setTesto] = useState('');
  const [avviso, setAvviso] = useState<string | null>(null);
  const corrente = ritocco.corrente && ritocco.corrente.pezzo === pezzo ? ritocco.corrente : null;
  const def = PEZZI[pezzo];
  const oggi = ritocco.pezzi.find((p) => p.pezzo === pezzo)?.oggi ?? [];
  const invio = useMutation({
    mutationFn: manda,
    onSuccess: (r) => {
      if (r.ok) {
        setTesto('');
        setAvviso(null);
        if (r.stato) qc.setQueryData(CHIAVE_RITOCCO, r.stato);
      } else setAvviso(r.messaggio);
    },
    onError: () => setAvviso(FRASI.guasto),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: CHIAVE_RITOCCO });
      qc.invalidateQueries({ queryKey: ['seller', 'sito-generato'] });
    },
  });

  const messaggi = corrente ? corrente.messaggi : [{ chi: 'pagina' as const, testo: def.domanda, il: '' }];
  const stato = corrente?.stato ?? 'nuovo';
  const puoScrivere = stato === 'nuovo' || stato === 'domanda';
  const invia = () => {
    const t = testo.trim();
    if (!t) { setAvviso(FRASI_RITOCCO.vuoto); return; }
    if (t.length > MESSAGGIO_MASSIMO) { setAvviso(FRASI_RITOCCO.troppoLungo); return; }
    invio.mutate(stato === 'domanda' ? { azione: 'rispondi', messaggio: t } : { azione: 'inizia', pezzo, messaggio: t });
  };

  return (
    <div className="rounded-xl border border-primary-200 bg-white p-f2" data-testid="ritocco-chat" aria-label={`Cambia ${def.nome}`}>
      <div className="flex items-start justify-between gap-f1">
        <p className="text-sm font-semibold text-ink-900">Cambia {def.nome}</p>
        {stato === 'nuovo' && onIndietro && (
          <button type="button" onClick={onIndietro} className="text-xs font-semibold text-primary-700 underline underline-offset-2">Scegli un altro pezzo</button>
        )}
        {(stato === 'fatto' || stato === 'chiuso') && onChiudi && (
          <button type="button" onClick={onChiudi} className="rounded-full p-1 text-ink-600 hover:bg-cream-200" aria-label="Chiudi la chat">
            <X size={16} aria-hidden />
          </button>
        )}
      </div>

      {oggi.length > 0 && (
        <div className="mt-f1 rounded-lg bg-cream-50 p-f1 text-xs text-ink-700" data-testid="ritocco-oggi">
          <p className="font-semibold text-ink-900">Oggi sul tuo sito</p>
          {oggi.map((riga, i) => <p key={i} className="mt-0.5">{riga}</p>)}
        </div>
      )}

      <ol className="mt-f2 grid gap-f1" aria-live="polite">
        {messaggi.map((m, i) => (
          <li key={i} className={m.chi === 'negozio' ? 'ml-f3 rounded-lg bg-primary-50 p-f1 text-sm text-ink-900' : 'mr-f3 rounded-lg bg-cream-100 p-f1 text-sm text-ink-900'}>
            <span className="block text-xs font-semibold text-ink-600">{ETICHETTA[m.chi]}</span>
            {m.testo}
          </li>
        ))}
      </ol>

      {stato === 'in_corso' && (
        <p className="mt-f2 inline-flex items-start gap-f1 rounded-lg border border-primary-200 bg-primary-50 p-f1 text-sm text-ink-900" data-testid="ritocco-in-lavoro">
          <Loader2 size={16} className="mt-0.5 shrink-0 animate-spin text-primary-700" aria-hidden />
          <span>{FRASI_RITOCCO.inLavoro(pezzo)}</span>
        </p>
      )}

      {puoScrivere && (
        <div className="mt-f2 grid gap-f1">
          {stato === 'nuovo' && (
            <div className="flex flex-wrap gap-f1" data-testid="ritocco-risposte">
              {def.risposte.map((r) => (
                <button key={r} type="button" onClick={() => setTesto(`${r}: `)} className="rounded-full border border-cream-300 bg-cream-50 px-f2 py-1 text-xs font-semibold text-ink-900 hover:bg-cream-100">
                  {r}
                </button>
              ))}
            </div>
          )}
          <label className="grid gap-1 text-xs text-ink-700">
            <span>{stato === 'domanda' ? 'La tua risposta' : 'Scrivi cosa vuoi cambiare'}</span>
            <textarea
              value={testo}
              onChange={(e) => setTesto(e.target.value)}
              maxLength={MESSAGGIO_MASSIMO}
              rows={3}
              className="w-full rounded-lg border border-cream-300 p-f1 text-sm text-ink-900"
            />
          </label>
          {avviso && <p role="alert" className="text-sm font-semibold text-ink-900">{avviso}</p>}
          <div>
            <Button size="sm" icon={Send} onClick={invia} loading={invio.isPending} disabled={invio.isPending}>
              Manda
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
