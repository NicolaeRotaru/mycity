'use client';

import { useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { ETICHETTE_MOTIVO, MOTIVI_ARCHIVIO, NOTA_MASSIMA, type MotivoArchivio } from '@/lib/account/archiviazione-motivi';

/**
 * LA FINESTRA «ARCHIVIA» — 29/11/2026.
 *
 * Nicola: l'attività che non diventa cliente si archivia, non si cancella. La conferma chiede il motivo con
 * un tocco (prezzo · non interessato · tempi · altro) e una nota facoltativa: sono la base per imparare
 * perché si perde un cliente. Il pulsante resta spento finché non c'è un motivo.
 *
 * Armonia (solo proporzioni, è una pagina di lavoro): spazi della scala di Fibonacci (f1…f4).
 */
export default function ArchiviaAttivita({
  nome,
  inCorso,
  onClose,
  onConferma,
}: {
  nome: string;
  inCorso: boolean;
  onClose: () => void;
  onConferma: (scelta: { motivo: MotivoArchivio; nota: string }) => void;
}) {
  const [motivo, setMotivo] = useState<MotivoArchivio | null>(null);
  const [nota, setNota] = useState('');

  return (
    <Modal
      open
      onClose={onClose}
      title={`Archiviare ${nome}?`}
      description="Vetrina, sito e accesso si spengono. Il lavoro fatto resta nell'Archivio e si può riaprire quando vuoi."
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Annulla</Button>
          <Button
            onClick={() => motivo && onConferma({ motivo, nota: nota.trim() })}
            disabled={!motivo}
            loading={inCorso}
          >
            Archivia
          </Button>
        </>
      }
    >
      <fieldset className="space-y-f2">
        <legend className="text-sm font-semibold text-ink-800 mb-f1">Perché non è diventato cliente?</legend>
        <div className="flex flex-wrap gap-f1" role="radiogroup" aria-label="Motivo">
          {MOTIVI_ARCHIVIO.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={motivo === m}
              onClick={() => setMotivo(m)}
              className={`px-f2 py-f1 rounded-full text-sm font-semibold transition-colors ease-armonia ${
                motivo === m ? 'bg-secondary-600 text-white' : 'bg-cream-100 text-ink-700 hover:bg-cream-200'
              }`}
            >
              {ETICHETTE_MOTIVO[m]}
            </button>
          ))}
        </div>
      </fieldset>
      <label className="block mt-f3 text-sm font-semibold text-ink-800" htmlFor="nota-archivio">
        Nota <span className="font-normal text-ink-500">(facoltativa)</span>
      </label>
      <textarea
        id="nota-archivio"
        value={nota}
        maxLength={NOTA_MASSIMA}
        onChange={(e) => setNota(e.target.value)}
        rows={3}
        className="mt-f1 w-full border rounded-lg px-f2 py-f1 text-sm"
        placeholder="Per esempio: richiamare a marzo, dopo i saldi"
      />
    </Modal>
  );
}
