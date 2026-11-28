'use client';

import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { RotateCcw, Check, X, Truck, PackageCheck, Undo2 } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { formatPrice, formatDate } from '@/lib/format';
import { friendlyError } from '@/lib/errors';
import { apiErrorMessage } from '@/lib/errors';
import { fotoDiCasa } from '@/lib/storage/foto-di-casa';
import { DURATA_LINK_FOTO_RESO, SECCHIO_DEI_RESI, percorsoFotoPrivata } from '@/lib/storage/foto-del-reso';
import {
  eUnRecesso,
  MOTIVO_MINIMO_CARATTERI,
  percheIlRecessoNonSiChiude,
  rigaResaCents,
  type RigaDellOrdine,
} from '@/lib/rimborsi/regole-del-rimborso';
import { nomeDellaRigaOrdine, type RigaOrdine } from '@/lib/ordini/riga-ordine';

export type ReturnRow = {
  id: string;
  status: string;
  reason: string | null;
  notes: string | null;
  photo_urls: string[] | null;
  refund_amount_cents: number | null;
  decision_notes: string | null;
  created_at: string;
  order_item_id?: string | null;
  decided_at?: string | null;
};

const REASON_LABEL: Record<string, string> = {
  DAMAGED: 'Prodotto danneggiato',
  WRONG_ITEM: 'Articolo sbagliato',
  NOT_AS_DESCRIBED: 'Non come descritto',
  CHANGED_MIND: 'Ripensamento',
  LATE: 'Consegna in ritardo',
  OTHER: 'Altro motivo',
};

const STATUS_META: Record<string, { label: string; cls: string }> = {
  REQUESTED:    { label: 'In attesa di decisione', cls: 'bg-accent-100 text-accent-800' },
  APPROVED:     { label: 'Approvato',               cls: 'bg-olive-100 text-olive-700' },
  REJECTED:     { label: 'Rifiutato',               cls: 'bg-secondary-100 text-secondary-700' },
  SHIPPED_BACK: { label: 'In rientro',              cls: 'bg-primary-100 text-primary-700' },
  RECEIVED:     { label: 'Reso ricevuto',           cls: 'bg-primary-100 text-primary-700' },
  REFUNDED:     { label: 'Rimborsato',              cls: 'bg-olive-100 text-olive-700' },
  CANCELED:     { label: 'Annullato',               cls: 'bg-cream-200 text-ink-600' },
};

/**
 * 28/11/2026 (onda3 R04-002) — UNA FOTO DEL RESO NEL MAGAZZINO CHIUSO SI GUARDA CON UN LINK A
 * SCADENZA. Il riferimento salvato («…/object/authenticated/returns/…») non si apre senza
 * permesso: il negozio chiede allo storage un link che dura un'ora (la regola della 500 lascia
 * leggere il negozio di quell'ordine). Le foto vecchie, nel magazzino pubblico, restano come prima.
 */
function FotoDelReso({ url, indice }: { url: string; indice: number }) {
  const percorso = percorsoFotoPrivata(url);
  const [firmato, setFirmato] = useState<string | null>(null);
  const [caduta, setCaduta] = useState(false);
  useEffect(() => {
    if (!percorso) return;
    let viva = true;
    (async () => {
      try {
        const { data, error } = await supabase.storage.from(SECCHIO_DEI_RESI).createSignedUrl(percorso, DURATA_LINK_FOTO_RESO);
        if (!viva) return;
        if (error || !data?.signedUrl) setCaduta(true);
        else setFirmato(data.signedUrl);
      } catch {
        if (viva) setCaduta(true);
      }
    })();
    return () => {
      viva = false;
    };
  }, [percorso]);
  const indirizzo = percorso ? firmato : url;
  if (!indirizzo) {
    return (
      <span className="flex w-20 h-20 items-center justify-center rounded-lg bg-cream-100 border border-cream-200 p-1 text-center text-xs text-ink-600">
        {caduta ? 'Foto non disponibile' : `Foto ${indice + 1}…`}
      </span>
    );
  }
  return (
    <a href={indirizzo} target="_blank" rel="noopener noreferrer" className="relative w-20 h-20 rounded-lg overflow-hidden bg-cream-100 border border-cream-200">
      <img src={indirizzo} alt={`Foto reso ${indice + 1}`} loading="lazy" className="w-full h-full object-cover" />
    </a>
  );
}

/** Una riga dell'ordine come la legge la pagina del negozio. */
export type RigaDelReso = RigaDellOrdine & RigaOrdine & { variant_label?: string | null };

type Props = {
  ret: ReturnRow;
  orderTotal: number;
  /** Le righe dell'ordine: servono a dire quale articolo torna e quanto vale. */
  righe?: RigaDelReso[] | null;
  /** Lo sconto del codice sull'ordine, in centesimi: la riga resa ne porta la sua parte. */
  scontoCents?: number;
  onDecided: () => void;
};

/**
 * 26/11/2026 — L'IMPORTO PROPOSTO E' IL VALORE DI QUELLO CHE TORNA.
 * Il campo partiva sempre dal totale dell'ordine, spedizione compresa, anche per
 * un solo articolo di tre: un tocco su «Approva reso» rimborsava tutto. Se il
 * reso indica una riga (e non e' l'unica dell'ordine) si propone il suo prezzo,
 * con la sua parte dello sconto, come fanno le rotte quando controllano
 * l'intero del recesso; se torna tutto l'ordine, il totale. In euro.
 */
export function importoPropostoDelReso(
  orderTotal: number,
  righe: RigaDellOrdine[] | null | undefined,
  orderItemId: string | null | undefined,
  scontoCents = 0,
): number {
  const totale = Number.isFinite(orderTotal) && orderTotal > 0 ? orderTotal : 0;
  const rigaCents = rigaResaCents(righe ?? null, orderItemId ?? null, scontoCents);
  return rigaCents === null ? totale : Math.min(rigaCents / 100, totale);
}

/**
 * Le tappe che il negoziante può far fare a un reso dopo averlo approvato, e
 * il pulsante che le comanda.
 *
 * 27/8/2026 (R042) — DOPO «APPROVA» NON C'ERA PIÙ NIENTE. La card diventava di
 * sola lettura, e un reso approvato senza importo restava in APPROVED per
 * sempre. Il giro dei bonifici esclude gli ordini con un reso in REQUESTED,
 * APPROVED, SHIPPED_BACK o RECEIVED: da quel momento i soldi di quell'ordine
 * erano fermi, anche quando la merce tornava o ci si metteva d'accordo di
 * persona. Il negozio vedeva «in attesa» senza scadenza e telefonava.
 */
const TAPPE: Record<string, Array<{ stato: string; etichetta: string; icona: typeof Truck }>> = {
  APPROVED: [
    { stato: 'SHIPPED_BACK', etichetta: 'Il cliente ha rispedito', icona: Truck },
    { stato: 'RECEIVED', etichetta: 'Ho ricevuto la merce', icona: PackageCheck },
    { stato: 'CANCELED', etichetta: 'Chiudi senza rimborso', icona: Undo2 },
  ],
  SHIPPED_BACK: [
    { stato: 'RECEIVED', etichetta: 'Ho ricevuto la merce', icona: PackageCheck },
    { stato: 'CANCELED', etichetta: 'Chiudi senza rimborso', icona: Undo2 },
  ],
  RECEIVED: [
    { stato: 'REFUNDED', etichetta: 'Rimborsa e chiudi', icona: Check },
    { stato: 'CANCELED', etichetta: 'Chiudi senza rimborso', icona: Undo2 },
  ],
};

/**
 * Card richiesta di reso lato venditore. Finché lo stato è REQUESTED mostra
 * le azioni Approva / Rifiuta (con nota e importo rimborso opzionali) che
 * chiamano POST /api/returns/[id]/decide. Dopo l'approvazione mostra le tappe
 * successive (POST /api/returns/[id]/avanza), fino alla chiusura che libera il
 * bonifico. Negli stati finali è in sola lettura.
 */
/**
 * 2577 — La rotta dei resi aggiunge alla nota del cliente una riga sua,
 * «Esclusi dal recesso (art. 59 Cod. Cons.)…» (lib/ordini/recesso.ts,
 * notaDegliEsclusi). Qui si separano le due cose: la nota del cliente resta del
 * cliente, e l'esclusione diventa un avviso per il negozio.
 */
export const INIZIO_NOTA_ESCLUSI = 'Esclusi dal recesso (art. 59';
export function separaNotaDelReso(notes: string | null | undefined): { cliente: string | null; esclusi: string | null } {
  if (!notes) return { cliente: null, esclusi: null };
  const pezzi = notes.split(/\n\n/);
  const esclusi = pezzi.filter((p) => p.startsWith(INIZIO_NOTA_ESCLUSI));
  const cliente = pezzi.filter((p) => !p.startsWith(INIZIO_NOTA_ESCLUSI)).join('\n\n').trim();
  return { cliente: cliente || null, esclusi: esclusi.length ? esclusi.join(' ') : null };
}

export default function ReturnRequestCard({ ret, orderTotal, righe, scontoCents = 0, onDecided }: Props) {
  const nota = separaNotaDelReso(ret.notes);
  const proposto = importoPropostoDelReso(orderTotal, righe, ret.order_item_id, scontoCents);
  const tornaTutto = rigaResaCents(righe ?? null, ret.order_item_id ?? null, scontoCents) === null;
  const rigaResa = ret.order_item_id ? (righe ?? []).find((r) => r.id === ret.order_item_id) ?? null : null;
  // Con prodotti esclusi dal recesso nell'ordine, il totale non si propone: rimborsarlo
  // tutto con un tocco rimborserebbe anche quello che la legge esclude.
  const [amount, setAmount] = useState(proposto && !nota.esclusi ? proposto.toFixed(2) : '');
  // 26/11/2026 — Rimborsare all'approvazione, prima che la merce torni, e' una scelta che si
  // fa apposta: l'importo scritto nel campo non basta piu' a farlo partire.
  const [rimborsaSubito, setRimborsaSubito] = useState(false);
  const [notes, setNotes] = useState('');
  const meta = STATUS_META[ret.status] ?? { label: ret.status, cls: 'bg-cream-200 text-ink-600' };
  const isPending = ret.status === 'REQUESTED';

  const decide = useMutation({
    mutationFn: async (decision: 'APPROVED' | 'REJECTED') => {
      const { data: { session } } = await supabase.auth.getSession();
      const body: { decision: string; notes?: string; refundAmountCents?: number } = { decision };
      if (notes.trim()) body.notes = notes.trim();
      if (decision === 'APPROVED' && rimborsaSubito) {
        const cents = Math.round(parseFloat(amount.replace(',', '.')) * 100);
        if (Number.isFinite(cents) && cents > 0) body.refundAmountCents = cents;
      }
      const res = await fetch(`/api/returns/${ret.id}/decide`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(session?.access_token ? { authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        // Stesso schema della pagina ordine: `error` e' un oggetto, non una stringa.
        const j = await res.json().catch(() => ({}));
        throw new Error(apiErrorMessage(j, 'Operazione non riuscita'));
      }
      return res.json();
    },
    onSuccess: (_data, decision) => {
      toast.success(decision === 'APPROVED' ? 'Reso approvato' : 'Reso rifiutato');
      onDecided();
    },
    onError: (err: unknown) => toast.error(friendlyError(err)),
  });

  const avanza = useMutation({
    mutationFn: async (stato: string) => {
      const { data: { session } } = await supabase.auth.getSession();
      const body: { stato: string; note?: string; refundAmountCents?: number } = { stato };
      if (notes.trim()) body.note = notes.trim();
      if (stato === 'REFUNDED') {
        const cents = Math.round(parseFloat(amount.replace(',', '.')) * 100);
        if (Number.isFinite(cents) && cents > 0) body.refundAmountCents = cents;
      }
      const res = await fetch(`/api/returns/${ret.id}/avanza`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(session?.access_token ? { authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(apiErrorMessage(j, 'Operazione non riuscita'));
      }
      return res.json();
    },
    onSuccess: () => {
      toast.success('Reso aggiornato');
      onDecided();
    },
    onError: (err: unknown) => toast.error(friendlyError(err)),
  });

  // 31/10/2026 — Il ripensamento e' un recesso (Cod. Cons. artt. 52-57). La scheda usa la stessa
  // regola della rotta: non offre «Chiudi senza rimborso» che poi la rotta rifiuta, nemmeno da
  // «Approvato» prima dei 14 giorni che il cliente ha per rispedire.
  const [adesso] = useState(() => Date.now());
  const recesso = eUnRecesso(ret);
  const chiusuraNegata = percheIlRecessoNonSiChiude(ret, adesso);
  const tappe = (TAPPE[ret.status] ?? []).filter((t) => !(t.stato === 'CANCELED' && chiusuraNegata));

  return (
    <div className="bg-white border-2 border-accent-300 rounded-2xl overflow-hidden shadow-warm">
      <div className="flex items-center justify-between gap-3 px-5 py-3 bg-accent-50 border-b border-accent-200">
        <h2 className="font-semibold text-ink-900 flex items-center gap-2">
          <RotateCcw size={18} className="text-accent-700" aria-hidden />
          Richiesta di reso
        </h2>
        <span className={`text-xs font-semibold px-2.5 py-1 rounded-full whitespace-nowrap ${meta.cls}`}>
          {meta.label}
        </span>
      </div>

      <div className="px-5 py-4 space-y-3 text-sm">
        <div className="flex flex-wrap gap-x-6 gap-y-1">
          <p><span className="text-ink-500">Motivo:</span> <span className="font-medium text-ink-900">{REASON_LABEL[ret.reason ?? ''] ?? ret.reason ?? '—'}</span></p>
          <p><span className="text-ink-500">Richiesto il:</span> <span className="font-medium text-ink-900">{formatDate(ret.created_at)}</span></p>
        </div>
        <p>
          <span className="text-ink-500">Cosa torna:</span>{' '}
          <span className="font-medium text-ink-900">
            {rigaResa
              ? `${nomeDellaRigaOrdine(rigaResa)}${rigaResa.variant_label ? ` · ${rigaResa.variant_label}` : ''}${Number(rigaResa.quantity ?? 1) > 1 ? ` × ${rigaResa.quantity}` : ''}`
              : ret.order_item_id
                ? 'un articolo dell’ordine'
                : 'tutto l’ordine'}
          </span>
        </p>

        {nota.cliente && (
          <p className="text-ink-700 bg-cream-50 border border-cream-200 rounded-lg px-3 py-2">
            <span className="text-ink-500">Nota del cliente: </span>{nota.cliente}
          </p>
        )}
        {nota.esclusi && (
          <p role="note" className="text-secondary-800 bg-secondary-50 border border-secondary-200 rounded-lg px-3 py-2">
            <span className="font-semibold">Da sapere: </span>{nota.esclusi} Scrivi l&apos;importo da rimborsare senza quei prodotti.
          </p>
        )}

        {/*
          27/8/2026 (R021) — L'INDIRIZZO DELLA FOTO LO SCEGLIEVA CHI APRIVA IL
          RESO, E FINIVA DRITTO IN UN `href`. Le richieste vecchie, entrate
          quando la rotta accettava qualunque indirizzo, sono ancora nel
          database: qui si tengono solo le foto del nostro archivio, le altre
          non diventano un collegamento che il negoziante puo' cliccare.
        */}
        {Array.isArray(ret.photo_urls) && ret.photo_urls.filter(fotoDiCasa).length > 0 && (
          <div className="flex flex-wrap gap-2">
            {ret.photo_urls.filter(fotoDiCasa).map((url, i) => (
              <FotoDelReso key={i} url={url} indice={i} />
            ))}
          </div>
        )}

        {isPending ? (
          <div className="pt-2 border-t border-cream-200 space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-sm">
                <span className="block text-ink-600 mb-1">Importo rimborso (€)</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="es. 41.40"
                  className="w-32 border border-cream-300 rounded-lg px-3 py-2 focus:outline-none focus:border-primary-400 focus-visible:ring-2 focus-visible:ring-primary-700"
                />
              </label>
              <p className="text-xs text-ink-400 mb-2.5">
                {nota.esclusi ? '' : tornaTutto ? 'Proposto: il totale dell’ordine. ' : 'Proposto: il prezzo dell’articolo che torna. '}
                Se non spunti «Rimborsa subito», lo decidi quando ricevi il pacco.
              </p>
            </div>
            <label className="flex items-start gap-2 text-sm text-ink-700">
              <input
                type="checkbox"
                checked={rimborsaSubito}
                onChange={(e) => setRimborsaSubito(e.target.checked)}
                className="mt-0.5 h-4 w-4"
              />
              <span>Rimborsa subito questo importo, senza aspettare che la merce torni (non si può annullare).</span>
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              maxLength={1000}
              placeholder={
                recesso
                  ? `Nota per il cliente. Se rimborsi subito meno dell'intero scrivi il motivo (merce rovinata o usata oltre la prova, almeno ${MOTIVO_MINIMO_CARATTERI} caratteri): la legge il cliente.`
                  : 'Nota per il cliente (opzionale)'
              }
              className="w-full border border-cream-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary-400 focus-visible:ring-2 focus-visible:ring-primary-700"
            />
            <div className="flex gap-2 flex-wrap">
              <button
                onClick={() => decide.mutate('APPROVED')}
                disabled={decide.isPending}
                className="inline-flex items-center gap-1.5 bg-olive-600 hover:bg-olive-700 text-white px-4 py-2 rounded-lg font-semibold disabled:opacity-50"
              >
                <Check size={16} strokeWidth={2.4} /> Approva reso
              </button>
              {/* Il recesso non si rifiuta (Cod. Cons. art. 52): la rotta `decide` lo respinge, la scheda non lo offre. */}
              {!recesso && (
                <button
                  onClick={() => decide.mutate('REJECTED')}
                  disabled={decide.isPending}
                  className="inline-flex items-center gap-1.5 bg-white border border-secondary-300 text-secondary-700 hover:bg-secondary-50 px-4 py-2 rounded-lg font-semibold disabled:opacity-50"
                >
                  <X size={16} strokeWidth={2.4} /> Rifiuta
                </button>
              )}
            </div>
            {chiusuraNegata && <p className="text-xs text-ink-500">{chiusuraNegata}</p>}
          </div>
        ) : (
          <div className="pt-2 border-t border-cream-200 space-y-3 text-ink-700">
            {ret.refund_amount_cents ? (
              <p><span className="text-ink-500">Rimborso:</span> <span className="font-semibold">{formatPrice(ret.refund_amount_cents / 100)}</span></p>
            ) : null}
            {ret.decision_notes && (
              <p><span className="text-ink-500">Nota:</span> {ret.decision_notes}</p>
            )}

            {tappe.length > 0 && (
              <div className="space-y-3">
                {ret.status === 'RECEIVED' && (
                  <label className="block text-sm">
                    <span className="block text-ink-600 mb-1">Importo rimborso (€)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      placeholder="es. 41.40"
                      className="w-32 border border-cream-300 rounded-lg px-3 py-2 focus:outline-none focus:border-primary-400 focus-visible:ring-2 focus-visible:ring-primary-700"
                    />
                  </label>
                )}
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={2}
                  maxLength={1000}
                  placeholder={
                    recesso && ret.status === 'RECEIVED'
                      ? `Nota per il cliente. Se rimborsi meno dell'intero scrivi il motivo (merce rovinata o usata oltre la prova, almeno ${MOTIVO_MINIMO_CARATTERI} caratteri): la legge il cliente.`
                      : 'Nota per il cliente (opzionale)'
                  }
                  className="w-full border border-cream-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary-400 focus-visible:ring-2 focus-visible:ring-primary-700"
                />
                <div className="flex gap-2 flex-wrap">
                  {tappe.map((t) => (
                    <button
                      key={t.stato}
                      onClick={() => avanza.mutate(t.stato)}
                      disabled={avanza.isPending}
                      className="inline-flex items-center gap-1.5 bg-white border border-cream-300 text-ink-800 hover:bg-cream-50 px-4 py-2 rounded-lg font-semibold disabled:opacity-50"
                    >
                      <t.icona size={16} strokeWidth={2.4} /> {t.etichetta}
                    </button>
                  ))}
                </div>
                {chiusuraNegata && ret.status === 'APPROVED' && (
                  <p className="text-xs text-ink-500">{chiusuraNegata}</p>
                )}
                <p className="text-xs text-ink-400">
                  Finché il reso resta aperto, il bonifico di questo ordine non parte.
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
