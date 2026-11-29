'use client';

import Link from 'next/link';
import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Plus, X } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Field';
import { FRASE_DELLA_ZONA } from '@/lib/ordini/zona-di-consegna';

/**
 * Form indirizzo di consegna per checkout.
 *
 * RESKIN: gli indirizzi salvati sono *tile cliccabili* (+ una tile tratteggiata
 * "aggiungi indirizzo" che apre il form manuale), al posto della vecchia Select.
 *
 * LOGICA INVARIATA: stesso form `#checkout-form` (target del submit della
 * OrderSummary), stessi `name`/handlers dei campi, stesso `onSubmit`,
 * `onChange`, `onApplySavedAddress` ed errori per-campo. Le tile chiamano
 * `onApplySavedAddress` esattamente come faceva la Select.
 */

export type AddressForm = {
  fullName: string;
  address: string;
  city: string;
  zip: string;
  phone: string;
  notes: string;
};

/**
 * 1/11/2026 — DOVE STA L'INDIRIZZO SCRITTO A MANO, PER SAPERE LA ZONA PRIMA DI «ORDINA».
 *
 * La cassa diceva «fuori zona» solo con un indirizzo SALVATO: quello scritto a
 * mano, o corretto, non ha coordinate (cambiare via, citta' o CAP le azzera, e
 * deve: il punto vecchio non vale piu'). Il server invece se lo geolocalizza e
 * rifiuta chi abita oltre il raggio — ma solo dopo «ordina», a carrello pieno.
 *
 * Qui la cassa fa la stessa ricerca del server, con la stessa domanda
 * («via, CAP citta', Italia» come in lib/geocodifica.ts) attraverso /api/geocode,
 * mezzo secondo dopo che si e' smesso di scrivere. Le coordinate trovate servono
 * SOLO alla zona: non entrano nel modulo, ne' nel prezzo della consegna, ne'
 * nell'ordine.
 *
 * Un indirizzo che non si trova, o la rete che non risponde, non blocca
 * nessuno (come sul server): la risposta e' «non so», cioe' null. Le coordinate
 * valgono solo per l'indirizzo per cui sono state chieste: se nel frattempo il
 * testo cambia, quelle vecchie non si usano.
 */
export const ATTESA_ZONA_MS = 600;

// 5/11/2026 — La stessa frase che manda il server (`coordinateDiUnIndirizzo` in lib/geocodifica.ts),
// carattere per carattere: prima qui si toglievano gli spazi da ogni campo e là solo dalla frase
// intera, e con uno spazio in più dentro un campo le due domande alle mappe erano diverse.
export function domandaDellaZona(ind: { address: string; city: string; zip: string }): string {
  return `${ind.address}, ${ind.zip} ${ind.city}, Italia`.trim().slice(0, 300);
}

/**
 * 28/11/2026 (onda 3, R18-018) — MENTRE LA RICERCA GIRA, «ORDINA» ASPETTA.
 *
 * Per mezzo secondo dopo l'ultima lettera, più l'attesa della rete, la ricerca rispondeva «non so»
 * (null): la cassa non vedeva il fuori zona e «Ordina» restava premibile, e il fuori zona lo diceva
 * il server, dopo. Adesso la ricerca dice anche se sta ancora cercando (`inRicerca`), e la cassa
 * ferma il pulsante con la sua frase finché la risposta non arriva. Una risposta che non arriva non
 * blocca per sempre: dopo `TETTO_RICERCA_ZONA_MS` vale «non so», e decide il server come prima.
 */
export const TETTO_RICERCA_ZONA_MS = 8000;

export function useZonaDellIndirizzo(
  ind: { address: string; city: string; zip: string; lat: number | null; lng: number | null },
  spento = false,
): { coordinate: { lat: number; lng: number } | null; inRicerca: boolean } {
  const conosciute = ind.lat != null && ind.lng != null;
  const domanda = !spento && !conosciute && ind.address.trim().length >= 3 ? domandaDellaZona(ind) : null;
  // La risposta per QUELLA domanda: le coordinate, oppure null («non so»: non trovato, rete giù, tetto).
  const [risposta, setRisposta] = useState<{ domanda: string; coordinate: { lat: number; lng: number } | null } | null>(null);

  useEffect(() => {
    if (!domanda) return;
    let vale = true;
    // La ricerca vecchia si annulla davvero (non solo si ignora) quando si scrive ancora o si smonta.
    const annulla = new AbortController();
    let risposto = false;
    const rispondi = (coordinate: { lat: number; lng: number } | null) => {
      if (!vale || risposto) return;
      risposto = true;
      setRisposta({ domanda, coordinate });
    };
    const timer = setTimeout(async () => {
      let trovate: { lat: number; lng: number } | null = null;
      try {
        const res = await fetch('/api/geocode', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ q: domanda }),
          signal: annulla.signal,
        });
        if (res.ok) {
          const j = (await res.json()) as { lat?: unknown; lng?: unknown };
          if (typeof j.lat === 'number' && typeof j.lng === 'number' && Number.isFinite(j.lat) && Number.isFinite(j.lng)) {
            trovate = { lat: j.lat, lng: j.lng };
          }
        }
      } catch {
        // Rete giu': non si sa, quindi non si avvisa — decide il server, come prima.
      }
      rispondi(trovate);
    }, ATTESA_ZONA_MS);
    const tetto = setTimeout(() => {
      annulla.abort();
      rispondi(null);
    }, ATTESA_ZONA_MS + TETTO_RICERCA_ZONA_MS);
    return () => {
      vale = false;
      clearTimeout(timer);
      clearTimeout(tetto);
      annulla.abort();
    };
  }, [domanda]);

  if (spento) return { coordinate: null, inRicerca: false };
  if (conosciute) return { coordinate: { lat: ind.lat as number, lng: ind.lng as number }, inRicerca: false };
  const pronta = risposta !== null && risposta.domanda === domanda;
  return { coordinate: pronta ? risposta.coordinate : null, inRicerca: domanda !== null && !pronta };
}

/** Le sole coordinate (o null), per chi non ha bisogno di sapere se la ricerca è ancora in corso. */
export function useCoordinateDellaZona(
  ind: { address: string; city: string; zip: string; lat: number | null; lng: number | null },
  spento = false,
): { lat: number; lng: number } | null {
  return useZonaDellIndirizzo(ind, spento).coordinate;
}

export type SavedAddress = {
  id: string;
  label?: string;
  address: string;
  city: string;
  is_default: boolean;
  // Campi opzionali (presenti quando l'address arriva da user_addresses)
  full_name?: string;
  zip?: string;
  phone?: string;
  notes?: string | null;
  lat?: number | null;
  lng?: number | null;
};

type Props = {
  form: AddressForm;
  savedAddresses: SavedAddress[];
  /** Gli indirizzi salvati non sono ancora arrivati: non si sa se ce ne sono. */
  caricamento?: boolean;
  errors?: Partial<Record<keyof AddressForm, string>>;
  onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  onSubmit: (e: FormEvent) => void;
  onApplySavedAddress: (id: string) => void;
};

export function ShippingAddressForm({
  form,
  savedAddresses,
  caricamento = false,
  errors = {},
  onChange,
  onSubmit,
  onApplySavedAddress,
}: Props) {
  // 121 — `useState(savedAddresses.length === 0)` cristallizzava la decisione al
  // primo render, quando gli indirizzi salvati sono ancora in caricamento e
  // quindi zero: il form restava aperto anche per chi ne aveva tre. Chi ha già
  // un indirizzo si trovava una lista da compilare invece delle sue mattonelle.
  // La verità va derivata dai dati, non fotografata una volta sola.
  const [manualOpen, setManualOpen] = useState(false);
  // 127 — E se il form e' nascosto ma HA errori? Prima restava nascosto, e il
  // checkout provava a portare il fuoco su un campo invisibile: il fuoco non ci
  // va, la pagina non scorre, e il pulsante «Conferma ordine» non faceva
  // NIENTE — senza un messaggio, senza un motivo, senza una via d'uscita. Chi
  // aveva un indirizzo salvato col telefono mancante restava fermo li'.
  // Un modulo con errori si mostra sempre: e' la sola cosa che permette di
  // correggerli.
  const conErrori = Object.values(errors).some(Boolean);
  const editing = manualOpen || conErrori || savedAddresses.length === 0;
  const setEditing = setManualOpen;

  // 6/9/2026 — Finche' gli indirizzi salvati non sono arrivati, `savedAddresses`
  // e' una lista vuota, quindi `editing` vale true e il primo passo della cassa
  // si apriva col modulo da compilare. Un attimo dopo arrivavano gli indirizzi,
  // il modulo spariva e comparivano le mattonelle: il passo 1 si riorganizzava
  // sotto le dita di chi stava gia' toccando lo schermo. Ora, finche' non si sa,
  // non si decide: si mostra l'attesa e basta. L'attesa NON copre pero' il caso
  // della regola 127 qui sopra: se il modulo ha errori si mostra sempre, perche'
  // altrimenti «Conferma ordine» resterebbe di nuovo muto.
  const mostroAttesa = caricamento && !conErrori;

  // Tile attiva = indirizzo salvato i cui campi combaciano col form corrente.
  // Pura derivazione visiva, nessuna logica di stato dell'indirizzo qui.
  const activeId = savedAddresses.find(
    (a) =>
      a.address === form.address &&
      a.city === form.city &&
      (a.full_name ?? '') === form.fullName,
  )?.id;

  const selectTile = (id: string) => {
    onApplySavedAddress(id);
    setEditing(false);
  };

  if (mostroAttesa) {
    return (
      /*
       * 6/9/2026, secondo giro — QUI L'ATTESA ERA MUTA.
       * C'era `aria-label="Carico i tuoi indirizzi salvati"` e dentro nessuna
       * parola: solo due mattonelle grigie, per giunta `aria-hidden`. Una regione
       * viva annuncia il proprio CONTENUTO quando cambia, non il proprio nome —
       * quindi al primo passo dell'ordine un lettore di schermo non diceva niente,
       * proprio dove l'incertezza costa un ordine. Adesso la frase c'e' davvero,
       * come nella griglia dei prodotti.
       */
      <div
        role="status"
        aria-busy="true"
        aria-live="polite"
        className="grid grid-cols-1 sm:grid-cols-2 gap-3"
      >
        <span className="sr-only">Carico i tuoi indirizzi salvati…</span>
        {[0, 1].map((i) => (
          <div key={i} className="rounded-xl border-2 border-cream-300 p-4" aria-hidden>
            <div className="skeleton h-4 w-20 rounded mb-2" />
            <div className="skeleton h-4 w-2/3 rounded mb-2" />
            <div className="skeleton h-4 w-full rounded" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {savedAddresses.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {savedAddresses.map((a) => {
            const active = !editing && a.id === activeId;
            return (
              <button
                key={a.id}
                type="button"
                onClick={() => selectTile(a.id)}
                aria-pressed={active}
                className={`text-left rounded-xl border-2 p-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-700 focus-visible:ring-offset-1 ${
                  active
                    ? 'border-primary-500 bg-primary-50'
                    : 'border-cream-300 bg-white hover:border-primary-200'
                }`}
              >
                <div className="flex items-center gap-2 mb-1">
                  {a.label && <Badge variant="local">{a.label}</Badge>}
                  {a.is_default && <span className="text-2xs text-ink-500">Predefinito</span>}
                </div>
                {a.full_name && <p className="text-sm font-semibold text-ink-900">{a.full_name}</p>}
                <p className="text-sm text-ink-600">{a.address}, {a.city}</p>
              </button>
            );
          })}

          {/* Tile tratteggiata "aggiungi / inserisci a mano" */}
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            aria-expanded={editing}
            className={`flex flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed p-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-700 focus-visible:ring-offset-1 ${
              editing
                ? 'border-primary-400 bg-primary-50 text-primary-700'
                : 'border-cream-400 text-primary-700 hover:border-primary-300 hover:bg-primary-50/50'
            }`}
          >
            {editing ? <X size={18} aria-hidden /> : <Plus size={18} aria-hidden />}
            {editing ? 'Chiudi' : 'Inserisci nuovo indirizzo'}
          </button>
        </div>
      )}

      {savedAddresses.length > 0 && (
        <p className="text-xs text-ink-400">
          <Link href="/profile/addresses" className="text-primary-700 hover:underline">Gestisci indirizzi</Link>
        </p>
      )}

      {/* Il form resta SEMPRE montato (è il target di submit della OrderSummary);
          su mobile/desktop lo nascondiamo visivamente quando si usa una tile. */}
      {/* 105 — `noValidate`: i campi indirizzo/città/CAP sono `required`, e il
          browser li pretendeva anche con «Ritiro in negozio» attivo — dove
          l'indirizzo non serve. Peggio: il form è nascosto quando si usa una
          mattonella salvata, e il browser non può portare il fuoco su un campo
          invisibile, quindi il pulsante «Conferma ordine» non faceva NIENTE e
          non diceva perché. La validazione vera è `validateAddress()`, che il
          ritiro lo conosce. */}
      <form onSubmit={onSubmit} noValidate className={`space-y-4 ${editing ? '' : 'hidden'}`} id="checkout-form">
        <Input
          label="Nome e cognome"
          name="fullName"
          value={form.fullName}
          onChange={onChange}
          placeholder="Es. Luca Bianchi"
          autoComplete="name"
          required
          error={errors.fullName}
        />
        <Input
          label="Indirizzo"
          name="address"
          value={form.address}
          onChange={onChange}
          placeholder="Es. Via Roma 1"
          autoComplete="street-address"
          required
          error={errors.address}
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            label="Città"
            name="city"
            value={form.city}
            onChange={onChange}
            autoComplete="address-level2"
            required
            error={errors.city}
          />
          <Input
            label="CAP"
            name="zip"
            value={form.zip}
            onChange={onChange}
            autoComplete="postal-code"
            inputMode="numeric"
            required
            error={errors.zip}
            /* 6/9/2026 — DOVE ARRIVIAMO, DETTO MENTRE SI SCRIVE L'INDIRIZZO.
               Chi abita fuori zona compilava tutto — nome, via, CAP, telefono,
               metodo di pagamento — e lo scopriva solo al clic finale. Il
               numero viene da dove è deciso (RAGGIO_CONSEGNA_KM), così la frase
               non può dire una cosa mentre la cassa ne fa un'altra.
               28/10/2026 — Via «e dintorni»: col confine a 5 km Podenzano,
               Rottofreno e Gossolengo restano fuori, e la frase li prometteva.
               Il limite vero è la distanza dal negozio, e la frase dice quella. */
            hint={FRASE_DELLA_ZONA}
          />
        </div>
        <Input
          label="Telefono"
          name="phone"
          type="tel"
          value={form.phone}
          onChange={onChange}
          placeholder="Es. 333 123 4567"
          autoComplete="tel"
          inputMode="tel"
          required
          error={errors.phone}
          hint="Il fattorino ti chiamerà se serve per la consegna"
        />
        {/* NB: il campo "Note per il rider" vive ora nello step 3 (Come paghi),
            allineato al mockup. Resta legato a `form.notes` via lo stesso
            handler `onChange` del parent — la logica di submit è invariata
            (le note sono lette dallo state, non dal DOM del form). */}
      </form>
    </div>
  );
}
