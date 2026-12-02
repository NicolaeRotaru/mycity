'use client';

import { useState, type FormEvent } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Input } from '@/components/ui/Field';
import { Button } from '@/components/ui/Button';

/**
 * Il campo della partita IVA del negozio, che si scrive una volta (app/api/seller/partita-iva).
 *
 * 12/11/2026 (R08-002) — nato per i negozi approvati prima del 1/11, nella pagina /seller/partita-iva.
 * 2/12/2026 — lo stesso campo sta anche in «Dati del negozio» per chi è in verifica: il titolare entrato dal
 * link del preventivo non l'ha mai scritta, e senza partita IVA Nicola non lo può approvare.
 */
export default function PartitaIvaDelNegozio({ quandoSalvata }: { quandoSalvata?: (piva: string) => void }) {
  const [valore, setValore] = useState('');
  const [errore, setErrore] = useState<string | null>(null);
  const [salvata, setSalvata] = useState<string | null>(null);
  const [invio, setInvio] = useState(false);

  async function invia(e: FormEvent) {
    e.preventDefault();
    setErrore(null);
    setInvio(true);
    try {
      const res = await fetch('/api/seller/partita-iva', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ partitaIva: valore }),
      });
      const j = (await res.json().catch(() => ({}))) as { partitaIva?: string; error?: { message?: string } | string; message?: string };
      if (res.ok) {
        const piva = j.partitaIva ?? valore;
        setSalvata(piva);
        quandoSalvata?.(piva);
        return;
      }
      const msg = typeof j.error === 'string' ? j.error : j.error?.message ?? j.message;
      setErrore(msg ?? 'Non è stato possibile salvare la partita IVA. Riprova.');
    } catch {
      setErrore('Sembra un problema di collegamento. Riprova.');
    } finally {
      setInvio(false);
    }
  }

  if (salvata) {
    return (
      <div role="status" className="flex items-start gap-f2 rounded-xl border border-olive-200 bg-olive-50 px-f3 py-f2 text-sm text-olive-900">
        <CheckCircle2 size={18} className="mt-0.5 shrink-0" aria-hidden />
        <p>Partita IVA salvata: <strong>{salvata}</strong>.</p>
      </div>
    );
  }

  return (
    <form onSubmit={invia} className="space-y-f3" noValidate>
      <Input
        label="Partita IVA"
        name="partitaIva"
        inputMode="text"
        autoCapitalize="characters"
        autoComplete="off"
        required
        maxLength={16}
        value={valore}
        onChange={(e) => setValore(e.target.value)}
        hint="11 cifre, con o senza «IT» davanti."
        error={errore ?? undefined}
      />
      <Button type="submit" loading={invio} disabled={invio || valore.trim() === ''}>
        Salva la partita IVA
      </Button>
    </form>
  );
}
