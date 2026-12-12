'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/Button';
import { apiErrorMessage } from '@/lib/errors';
import { queryKeys } from '@/lib/queries/keys';
import { normalizzaPartitaIva, partitaIvaValida } from '@/lib/admin/regole-approvazione';

/**
 * 3/12/2026 — La partita IVA di un negozio, scritta dallo staff nella scheda del pannello Utenti.
 * Nicola la scrive all'appuntamento, col titolare accanto: il link del preventivo non la chiede e
 * senza non si approva. La rotta (app/api/admin/users/[id]/partita-iva) la controlla e la mette a verbale.
 */
export default function PartitaIvaDalloStaff({
  userId,
  attuale,
  testo,
}: {
  userId: string;
  /** La partita IVA letta dalla scheda; null = non c'è (o non ancora letta). */
  attuale: string | null;
  /** Quello che la scheda scrive oggi al posto della partita IVA (anche «Caricamento…»). */
  testo: string;
}) {
  const qc = useQueryClient();
  const [aperto, setAperto] = useState(false);
  const [valore, setValore] = useState('');
  const [salvo, setSalvo] = useState(false);
  const [errore, setErrore] = useState<string | null>(null);
  // 11/12/2026 — Chiudendo il campo (Annulla, Esc, salvato) il fuoco torna al bottone che lo apre:
  // prima cadeva sul body e chi usa la tastiera ripartiva dall'inizio della scheda.
  const bottoneApriRef = useRef<HTMLButtonElement>(null);
  const rimettiIlFuoco = useRef(false);
  useEffect(() => {
    if (!aperto && rimettiIlFuoco.current) {
      rimettiIlFuoco.current = false;
      bottoneApriRef.current?.focus();
    }
  }, [aperto]);
  const chiudi = () => {
    rimettiIlFuoco.current = true;
    setAperto(false);
  };
  // Esc dal campo o dai suoi bottoni («Salva», «Annulla») chiude solo il campo, come «Annulla»: la scheda
  // sotto resta aperta e il numero scritto non si butta con lei. Mentre salva non si chiude niente, ma
  // l'Esc non arriva alla scheda. Dice se ha gestito il tasto.
  const escChiudeIlCampo = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return false;
    e.preventDefault();
    if (!salvo) {
      setErrore(null);
      chiudi();
    }
    return true;
  };

  const salva = async () => {
    const piva = normalizzaPartitaIva(valore);
    if (!partitaIvaValida(piva)) {
      setErrore('Partita IVA non valida: servono 11 cifre, con l’ultima di controllo giusta.');
      return;
    }
    setSalvo(true);
    setErrore(null);
    try {
      const res = await fetch(`/api/admin/users/${userId}/partita-iva`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ partitaIva: piva }),
      });
      if (!res.ok) {
        setErrore(apiErrorMessage(await res.json().catch(() => null), 'Non è stato possibile salvare la partita IVA.'));
        return;
      }
      toast.success('Partita IVA salvata.');
      chiudi();
      setValore('');
      await qc.invalidateQueries({ queryKey: [...queryKeys.admin.users(), 'kyc', userId] });
    } catch {
      setErrore('Errore di rete: riprova.');
    } finally {
      setSalvo(false);
    }
  };

  if (!aperto) {
    return (
      <span className="inline-flex flex-wrap items-center gap-2">
        <code>{testo}</code>
        <button
          ref={bottoneApriRef}
          type="button"
          onClick={() => {
            setValore(attuale ?? '');
            setAperto(true);
          }}
          className="text-sm font-semibold text-primary-700 underline"
        >
          {attuale ? 'Correggi' : 'Scrivi la partita IVA'}
        </button>
      </span>
    );
  }

  return (
    <span className="flex flex-col gap-2">
      <label className="sr-only" htmlFor={`piva-${userId}`}>Partita IVA del negozio</label>
      <input
        id={`piva-${userId}`}
        inputMode="numeric"
        autoComplete="off"
        maxLength={20}
        value={valore}
        onChange={(e) => setValore(e.target.value)}
        // 11/12/2026 — Aprendo il campo il cursore si perdeva, e Invio non salvava: ora il cursore è nel
        // campo e Invio fa lo stesso salvataggio del bottone «Salva» (una volta sola finché lavora).
        autoFocus
        onKeyDown={(e) => {
          if (escChiudeIlCampo(e)) return;
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (!salvo) void salva();
          }
        }}
        placeholder="11 cifre"
        className="w-full max-w-[16rem] rounded-lg border border-ink-200 px-3 py-2 font-mono"
        aria-invalid={errore ? true : undefined}
        aria-describedby={errore ? `piva-errore-${userId}` : undefined}
      />
      {errore && (
        <span id={`piva-errore-${userId}`} role="alert" className="text-sm text-rose-700">{errore}</span>
      )}
      <span className="flex gap-2">
        <Button size="sm" loading={salvo} onClick={salva} onKeyDown={escChiudeIlCampo}>Salva</Button>
        <Button size="sm" variant="secondary" onClick={() => { setErrore(null); chiudi(); }} onKeyDown={escChiudeIlCampo} disabled={salvo}>
          Annulla
        </Button>
      </span>
    </span>
  );
}
