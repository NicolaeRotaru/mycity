'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CHIAVE_NOTE_CLIENTI, LUNGHEZZA_MASSIMA_NOTA, salvaNotaCliente } from '@/app/seller/customers/note-clienti';

/**
 * LA NOTA DEL NEGOZIO SU UN SUO CLIENTE — 4/12/2026 (la voce europea «gestione dei clienti»).
 *
 * Chiusa mostra la nota e un bottone; aperta è un campo e due bottoni. Svuotarla e salvare toglie la
 * nota: dal browser non si cancella niente (migrations/999zq), si scrive vuota. Se il salvataggio non
 * riesce il testo resta nel campo, e lo dice.
 *
 * Tastiera (collaudo del 4/12, sera): aperta, il cursore entra nel campo; chiusa con Salva o Annulla,
 * torna sul bottone. Prima restava sul bottone sparito, e chi naviga con la tastiera ripartiva da capo.
 *
 * Armonia (skill `armonia`): spazi di Fibonacci (`mt-f1`, `gap-f1`). Niente trama dietro al testo.
 */
export default function NotaCliente({ clienteId, nota, nome }: { clienteId: string; nota: string; nome: string }) {
  const qc = useQueryClient();
  const [aperta, setAperta] = useState(false);
  const [testo, setTesto] = useState(nota);
  const campo = useRef<HTMLTextAreaElement>(null);
  const bottone = useRef<HTMLButtonElement>(null);
  const tornaAlBottone = useRef(false);
  useEffect(() => {
    if (aperta) campo.current?.focus();
    else if (tornaAlBottone.current) {
      tornaAlBottone.current = false;
      bottone.current?.focus();
    }
  }, [aperta]);
  const chiudi = () => {
    tornaAlBottone.current = true;
    setAperta(false);
  };
  const salva = useMutation({
    mutationFn: () => salvaNotaCliente(clienteId, testo),
    onSuccess: () => {
      chiudi();
      void qc.invalidateQueries({ queryKey: CHIAVE_NOTE_CLIENTI });
    },
  });

  if (!aperta) {
    return (
      <div data-testid="nota-cliente">
        {nota && <p className="text-sm text-ink-700 whitespace-pre-line break-words">{nota}</p>}
        <button
          ref={bottone}
          type="button"
          onClick={() => {
            setTesto(nota);
            setAperta(true);
          }}
          className="text-xs font-bold text-primary-700 underline underline-offset-2 hover:text-primary-800 min-h-11 md:min-h-0"
        >
          {nota ? 'Cambia la nota' : 'Aggiungi una nota'}
          <span className="sr-only"> su {nome}</span>
        </button>
      </div>
    );
  }

  return (
    <form
      data-testid="nota-cliente"
      onSubmit={(e) => {
        e.preventDefault();
        salva.mutate();
      }}
    >
      <label htmlFor={`nota-${clienteId}`} className="sr-only">Nota su {nome}</label>
      <textarea
        ref={campo}
        id={`nota-${clienteId}`}
        value={testo}
        maxLength={LUNGHEZZA_MASSIMA_NOTA}
        rows={2}
        onChange={(e) => setTesto(e.target.value)}
        placeholder="Es. vuole il pane ben cotto"
        className="w-full min-w-48 rounded-lg border border-cream-300 px-2 py-1 text-sm"
      />
      <div className="mt-f1 flex gap-f1">
        <button type="submit" disabled={salva.isPending} className="rounded-lg bg-primary-700 px-3 py-1 text-xs font-bold text-white min-h-11 md:min-h-0 disabled:opacity-60">
          {salva.isPending ? 'Salvo…' : 'Salva'}
        </button>
        <button type="button" onClick={chiudi} className="rounded-lg px-3 py-1 text-xs font-bold text-ink-600 hover:bg-cream-100 min-h-11 md:min-h-0">
          Annulla
        </button>
      </div>
      {salva.isError && <p role="alert" className="mt-f1 text-xs text-red-700">Non sono riuscito a salvare la nota. Il testo è ancora qui: riprova.</p>}
    </form>
  );
}
