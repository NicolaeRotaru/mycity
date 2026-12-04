'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeftRight, ChevronDown, UserPlus } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { fondiCarrelli, getCart, type CartItem } from '@/lib/cart';
import {
  EVENTO_ACCOUNT,
  MASSIMO_ACCOUNT,
  cambiaAccount,
  leggiAccount,
  preparaAggiunta,
  rinnovaAccesso,
  type AccountSalvato,
  type MondoDelCambio,
  type SessioneMinima,
} from '@/lib/account/piu-account';

/**
 * «CAMBIA ACCOUNT» NEI MENU DELL'ACCOUNT — 25/11/2026 (regole in lib/account/piu-account.ts).
 *
 * Nicola: «aggiungi la possibilità di avere più account e fare lo switch senza doversi disconnettere».
 * Un blocco solo, uguale ovunque: gli altri account salvati su questo dispositivo (un clic e si passa)
 * e «Aggiungi un altro account». Sta nel menu del cliente (computer e telefono), del negozio, del
 * fattorino e dell'admin. `tono="scuro"` per i menu su fondo scuro.
 *
 * 30/11/2026 — Nicola: «vedi i link degli altri account a sinistra? mettili in una sola finestra che si
 * può aprire». Con altri account salvati il blocco è UNA riga, «Cambia account · N altri account»: un
 * clic apre la finestrella con gli account e «Aggiungi un altro account», un altro clic la richiude.
 * Senza altri account resta solo «Aggiungi un altro account», senza finestra: aprire per una voce sola
 * sarebbe un clic in più per niente. L'avviso di un cambio non riuscito sta fuori dalla finestra, perché
 * se l'account scaduto era l'ultimo la finestra sparisce e l'avviso deve restare.
 * `apertura="sopra"` per i menu che si aprono verso l'alto (negozio e admin, in fondo alla barra): lì il
 * menu cresce in su, e una finestra sotto la riga la farebbe saltare via da sotto il mouse, con
 * «Aggiungi un altro account» al suo posto (un doppio clic lo premeva). Aperta sopra, la riga resta ferma.
 * Nel codice la finestra viene sempre dopo la riga: col tasto Tab si entra nella lista appena aperta.
 * Collaudo del 30/11: sul telefono il foglio può essere già alto al massimo, e allora qualunque lato
 * sposta qualcosa sotto il dito. Per questo, appena aperta, la finestra ignora i clic di dito e mouse per 377 ms
 * (`ATTESA_DOPO_APERTURA_MS`): un doppio tocco sulla riga non preme l'account o «Aggiungi» arrivato lì.
 */

/** Per quanto, appena aperta la finestra, i clic sulle sue voci non valgono (un doppio tocco dura meno). */
export const ATTESA_DOPO_APERTURA_MS = 377;

const mondo: MondoDelCambio = {
  sessioneAttuale: async () => {
    const { data } = await supabase.auth.getSession();
    return (data.session as SessioneMinima | null) ?? null;
  },
  installa: async (s) => {
    const { error } = await supabase.auth.setSession(s);
    return { error };
  },
  ruoloDi: async (id) => {
    const { data } = await supabase.from('profiles').select('role').eq('id', id).maybeSingle();
    return (data as { role?: string } | null)?.role ?? null;
  },
  // La spesa di chi si lascia sale sul server fusa con quella che c'è già: non si perde niente.
  salvaCarrello: async (id) => {
    const locale = getCart();
    if (locale.length === 0) return;
    const { data } = await supabase.from('user_carts').select('items').eq('user_id', id).maybeSingle();
    const cloud = Array.isArray((data as { items?: unknown } | null)?.items) ? ((data as { items: CartItem[] }).items) : [];
    const { error } = await supabase.from('user_carts').upsert(
      { user_id: id, items: fondiCarrelli(locale, cloud) as unknown as Record<string, unknown>[], updated_at: new Date().toISOString() },
      { onConflict: 'user_id' },
    );
    // Il client non lancia: l'errore arriva nella risposta. Se non riesce il carrello resta da parte per lui.
    if (error) throw error;
  },
  rinnova: (refreshToken) =>
    rinnovaAccesso(refreshToken, {
      url: process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
      chiave: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
    }),
};

const etichetta = (a: AccountSalvato) => a.nome ?? a.email ?? 'Account senza nome';

/** Il primo contenitore sopra la riga che scorre davvero (il menu del negozio o dell'admin, il foglio del telefono). */
function contenitoreCheScorre(da: HTMLElement): HTMLElement | null {
  for (let el = da.parentElement; el && el !== document.body; el = el.parentElement) {
    const { overflowY } = window.getComputedStyle(el);
    if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight) return el;
  }
  return null;
}

/** Le iniziali nel tondo della finestra: le prime lettere delle prime due parole («PROVA - Raquel» → PR). */
const iniziali = (a: AccountSalvato) =>
  etichetta(a)
    .split(/\s+/)
    .map((p) => p.match(/\p{L}|\d/u)?.[0] ?? '')
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase() || '?';

export default function CambiaAccount({
  tono = 'chiaro',
  apertura = 'sotto',
}: {
  tono?: 'chiaro' | 'scuro';
  /** Da che parte si apre la finestra degli account: «sopra» nei menu che crescono verso l'alto. */
  apertura?: 'sotto' | 'sopra';
}) {
  const [lista, setLista] = useState<AccountSalvato[]>([]);
  // undefined finché non si sa chi è attivo: fino ad allora niente «Passa a…», se no compariva anche
  // l'account attivo, e passarci rinnovava la sua chiave vecchia (collaudo del 25/11).
  const [attivo, setAttivo] = useState<string | null | undefined>(undefined);
  const [inCorso, setInCorso] = useState<string | null>(null);
  const [avviso, setAvviso] = useState<string | null>(null);
  const [finestra, setFinestra] = useState(false);
  const idFinestra = useId();
  const apertaIl = useRef(0);
  const rigaRef = useRef<HTMLButtonElement>(null);
  /** Dove stava la riga sullo schermo un attimo prima di aprire la finestra. */
  const rigaPrimaDellApertura = useRef<number | null>(null);

  useEffect(() => {
    const aggiorna = () => setLista(leggiAccount());
    aggiorna();
    // Difensivo come QueryProvider: dove il client non ha la sessione (prove, ambienti ridotti) non si fa niente.
    try {
      void Promise.resolve(supabase.auth.getSession())
        .then((r) => setAttivo(r?.data?.session?.user?.id ?? null))
        .catch(() => setAttivo(null));
    } catch { /* niente sessione da leggere */ }
    window.addEventListener(EVENTO_ACCOUNT, aggiorna);
    window.addEventListener('storage', aggiorna);
    return () => {
      window.removeEventListener(EVENTO_ACCOUNT, aggiorna);
      window.removeEventListener('storage', aggiorna);
    };
  }, []);

  const altri = attivo === undefined ? [] : lista.filter((a) => a.id !== attivo);
  const pieno = lista.length >= MASSIMO_ACCOUNT;
  // Se l'ultimo altro account se ne va (scaduto, tolto da un'altra scheda) la finestra si richiude: se ne
  // arriva uno nuovo, la riga ricompare chiusa e non già aperta (collaudo del 30/11).
  const nessunAltro = altri.length === 0;
  useEffect(() => {
    if (nessunAltro) setFinestra(false);
  }, [nessunAltro]);
  // 4/12/2026 — L'attesa vale solo per i clic di dito e mouse (`detail` > 0). Un clic dato con la tastiera
  // (Invio o Spazio, `detail` 0) non viene da un doppio tocco e non trova niente spostato sotto il dito:
  // prima, Invio sulla riga e poi Tab e Invio su un account entro 377 ms non facevano niente, in silenzio.
  const appenaAperta = (e: { detail: number }) => e.detail > 0 && Date.now() - apertaIl.current < ATTESA_DOPO_APERTURA_MS;
  function apriOChiudi() {
    if (!finestra) {
      apertaIl.current = Date.now();
      rigaPrimaDellApertura.current = rigaRef.current?.getBoundingClientRect().top ?? null;
    }
    setFinestra(!finestra);
  }
  // 4/12/2026 — Nei menu che devono scorrere (negozio e admin su uno schermo basso, il foglio del telefono già alto
  // al massimo) la finestra allunga il contenuto e il contenitore scorre dall'alto: la riga scendeva di 63-115 px,
  // e un doppio clic lento premeva l'account arrivato sotto il mouse. Prima che si disegni, lo scorrimento del
  // contenitore si sposta della stessa differenza, così la riga resta dov'era.
  useLayoutEffect(() => {
    const prima = rigaPrimaDellApertura.current;
    rigaPrimaDellApertura.current = null;
    const riga = rigaRef.current;
    if (!finestra || prima === null || !riga) return;
    const scarto = riga.getBoundingClientRect().top - prima;
    if (scarto === 0) return;
    const contenitore = contenitoreCheScorre(riga);
    if (contenitore) contenitore.scrollTop += scarto;
  }, [finestra]);

  async function passa(a: AccountSalvato, e: { detail: number }) {
    if (appenaAperta(e)) return;
    setAvviso(null);
    setInCorso(a.id);
    const esito = await cambiaAccount(a.id, mondo).catch(() => ({ ok: false as const, motivo: 'rete' as const, email: a.email }));
    if (esito.ok) {
      // Da capo: memoria, carrello e pagine ripartono col nuovo account.
      window.location.assign(esito.dove);
      return;
    }
    if (esito.motivo === 'gia-attivo') { setInCorso(null); return; }
    setInCorso(null);
    setAvviso(
      esito.motivo === 'scaduto'
        ? `L’accesso di ${etichetta(a)} è scaduto: l’abbiamo tolto. Per riaverlo, aggiungilo di nuovo.`
        : 'Non sono riuscito a cambiare account. Sei ancora nell’account di prima: riprova fra un momento.',
    );
  }

  async function aggiungi(e: { detail: number }) {
    if (appenaAperta(e)) return;
    setInCorso('aggiungi');
    // Carrello e bozze di chi c'è si mettono da parte: il nuovo account parte pulito (collaudo del 25/11).
    const dove = await preparaAggiunta(mondo).catch(() => '/sign-in?aggiungi=1');
    window.location.assign(dove);
  }

  const scuro = tono === 'scuro';
  const voce = scuro
    ? 'flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium text-white/[0.78] transition-colors hover:bg-white/5 hover:text-white disabled:opacity-60'
    : 'flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm font-medium text-ink-800 hover:bg-cream-50 disabled:opacity-60';
  const fioco = scuro ? 'text-white/50' : 'text-ink-500';

  const vocePieno = (
    <p className={`px-4 py-2 text-xs ${scuro ? 'text-white/60' : 'text-ink-500'}`}>
      Hai già {MASSIMO_ACCOUNT} account salvati su questo dispositivo, il massimo. Per aggiungerne un altro serve «Esci», che però toglie tutti gli account salvati.
    </p>
  );
  const voceAggiungi = (classe: string) => (
    <button type="button" onClick={aggiungi} disabled={inCorso !== null} className={classe}>
      <UserPlus size={16} className={`shrink-0 ${scuro ? '' : 'text-ink-500'}`} aria-hidden />
      Aggiungi un altro account
    </button>
  );

  // La finestra: le voci un po' più strette, dentro un riquadro che si distingue dal menu.
  const voceInFinestra = scuro
    ? 'flex w-full items-center gap-2 px-2.5 py-2 text-left text-sm font-medium text-white/[0.78] transition-colors hover:bg-white/5 hover:text-white disabled:opacity-60'
    : 'flex w-full items-center gap-2 px-2.5 py-2 text-left text-sm font-medium text-ink-800 hover:bg-surface-0 disabled:opacity-60';

  return (
    <div role="group" aria-label="Cambia account" data-testid="cambia-account">
      {altri.length === 0 ? (
        pieno ? vocePieno : voceAggiungi(voce)
      ) : (
        <div className="flex flex-col">
          <button
            ref={rigaRef}
            type="button"
            onClick={apriOChiudi}
            disabled={inCorso !== null}
            aria-expanded={finestra}
            aria-controls={idFinestra}
            className={voce}
          >
            <ArrowLeftRight size={16} className={`shrink-0 ${scuro ? '' : 'text-ink-500'}`} aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate">Cambia account</span>
              <span className={`block truncate text-xs ${fioco}`}>
                {altri.length === 1 ? '1 altro account' : `${altri.length} altri account`}
              </span>
            </span>
            {/* Armonia: la curva 0,382/0,618 e 233 ms, un numero di Fibonacci (skill «armonia»). */}
            <ChevronDown
              size={16}
              className={`shrink-0 ${fioco} transition-transform duration-[233ms] ease-armonia motion-reduce:transition-none ${
                finestra !== (apertura === 'sopra') ? 'rotate-180' : ''
              }`}
              aria-hidden
            />
          </button>
          {finestra && (
            <div
              id={idFinestra}
              data-apertura={apertura}
              className={`mx-1.5 ${apertura === 'sopra' ? '-order-1 mt-f1' : 'mb-f1'} max-h-[min(18rem,45vh)] overflow-y-auto rounded-lg border py-1 ${
                scuro ? 'border-white/10 bg-white/5' : 'border-cream-200 bg-cream-50'
              }`}
            >
              {altri.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={(e) => passa(a, e)}
                  disabled={inCorso !== null}
                  aria-label={`Passa all’account ${etichetta(a)}${a.email && a.nome ? ` (${a.email})` : ''}`}
                  className={voceInFinestra}
                >
                  <span
                    className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                      scuro ? 'bg-white/15 text-white' : 'bg-primary-700 text-white'
                    }`}
                    aria-hidden
                  >
                    {iniziali(a)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{inCorso === a.id ? 'Cambio account…' : etichetta(a)}</span>
                    {a.email && a.nome && <span className={`block truncate text-xs ${fioco}`}>{a.email}</span>}
                  </span>
                </button>
              ))}
              <div className={`mt-1 border-t pt-1 ${scuro ? 'border-white/10' : 'border-cream-200'}`}>
                {pieno ? vocePieno : voceAggiungi(voceInFinestra)}
              </div>
            </div>
          )}
        </div>
      )}
      {avviso && (
        <p role="alert" className={`px-4 py-2 text-xs ${scuro ? 'text-amber-200' : 'text-amber-800'}`}>{avviso}</p>
      )}
    </div>
  );
}
