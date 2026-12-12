'use client';

import { useEffect, useRef, useState, use, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Headset, Send, MessageCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { toast } from 'sonner';
import { LoadingState } from '@/components/ui/LoadingState';
import { friendlyError, apiErrorMessage } from '@/lib/errors';
import { queryKeys } from '@/lib/queries/keys';
import { logger } from '@/lib/logger';
import {
  conInsegnaDelNegozio,
  conversazioneConLAssistenza,
  leggiIdAssistenza,
  nomeDellaControparte,
  nomeInArrivo,
  serveSapereChiEAssistenza,
  validitaIdAssistenza,
} from '@/lib/queries/controparte-della-chat';

type Message = {
  id: string;
  conversation_id: string;
  sender_id: string;
  body: string;
  created_at: string;
  read_at: string | null;
};

type CounterpartProfile = {
  full_name: string | null;
  store_name: string | null;
};

type Conversation = {
  id: string;
  buyer_id: string;
  seller_id: string;
  buyer: CounterpartProfile | null;
  seller: CounterpartProfile | null;
  /** L'insegna del negozio, dalla vetrina pubblica (lib/queries/controparte-della-chat.ts). */
  insegna: string | null;
  /** Vero se la vetrina non ha risposto: il cliente legge «Nome non disponibile», non «Utente». */
  insegnaNonLetta: boolean;
  /** Il nome del cliente, per il negozio: dalla migrazione 181, perché `profiles` non lo dà più. */
  cliente: string | null;
};

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
}

function formatDateSeparator(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Oggi';
  if (d.toDateString() === yesterday.toDateString()) return 'Ieri';
  return d.toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
}

/**
 * R02-001 — Il registro della chat si accende solo a filo caricato, e un giro DOPO che il filo è
 * a video: il primo caricamento (e quello dopo «Riprova») entrava come aggiunta e il lettore di
 * schermo leggeva tutto il filo. Sta in un pezzo suo perché il suo stato nasce spento a ogni
 * comparsa del filo, e accenderlo non ridisegna tutta la pagina.
 */
/*
 * 17/11/2026 — «UN GIRO DOPO» ERA ANCORA LO STESSO FRAME.
 * `useEffect(() => setAcceso(caricato))` accende il registro al commit successivo di React, pochi
 * millisecondi dopo e prima che il browser disegni: l'albero di accessibilità vedeva un registro
 * già «polite» con dentro tutto il filo appena entrato, e il lettore di schermo lo leggeva tutto
 * (all'apertura, quando i messaggi arrivano dopo la conversazione, e dopo «Riprova»). Adesso il
 * registro si accende al SECONDO frame dopo il caricamento: il primo frame disegna il filo a
 * registro spento, e solo quello dopo lo accende per i messaggi nuovi dal vivo.
 */
function dopoUnFrameDisegnato(fatto: () => void): () => void {
  if (typeof requestAnimationFrame !== 'function') {
    const t = setTimeout(fatto, 100);
    return () => clearTimeout(t);
  }
  let secondo = 0;
  const primo = requestAnimationFrame(() => { secondo = requestAnimationFrame(fatto); });
  return () => { cancelAnimationFrame(primo); if (secondo) cancelAnimationFrame(secondo); };
}

function RegistroDelFilo({ caricato, children }: { caricato: boolean; children: ReactNode }) {
  const [acceso, setAcceso] = useState(false);
  useEffect(() => {
    if (!caricato) { setAcceso(false); return; }
    return dopoUnFrameDisegnato(() => setAcceso(true));
  }, [caricato]);
  return (
    <div
      role="log"
      aria-live={caricato && acceso ? 'polite' : 'off'}
      aria-relevant="additions"
      aria-label="Messaggi della conversazione"
      className="relative flex-1 overflow-y-auto p-4 space-y-2 bg-cream-50"
    >
      {children}
    </div>
  );
}

export default function ConversationThreadPage(props: { params: Promise<{ id: string }> }) {
  const params = use(props.params);
  const router = useRouter();
  const qc = useQueryClient();
  const [userId, setUserId] = useState<string | null>(null);
  const [text, setText] = useState('');
  const scrollEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      if (!data.user) {
        router.push(`/sign-in?returnTo=/messages/${params.id}`);
        return;
      }
      setUserId(data.user.id);
    });
  }, [params.id, router]);

  const {
    data: conversation,
    isLoading: conversazioneInArrivo,
    isError: conversazioneNonLetta,
    refetch: rileggiConversazione,
  } = useQuery({
    queryKey: queryKeys.messages.conversationByParam(params.id),
    enabled: !!userId,
    queryFn: async (): Promise<Conversation | null> => {
      const { data, error } = await supabase
        .from('conversations')
        .select(`
          id, buyer_id, seller_id,
          buyer:profiles!conversations_buyer_id_fkey ( full_name, store_name ),
          seller:profiles!conversations_seller_id_fkey ( full_name, store_name )
        `)
        .eq('id', params.id)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      // 18/10/2026 — L'insegna del negozio in testa alla chat la dice la vetrina
      // pubblica, non `profiles`: regge anche quando `profiles` si chiude.
      const [conInsegna] = await conInsegnaDelNegozio(
        supabase,
        [data as unknown as Omit<Conversation, 'insegna' | 'insegnaNonLetta' | 'cliente'>],
        userId,
      );
      return conInsegna;
    },
  });

  // 25/10/2026 — Chi fa da Assistenza: la testata dice «Assistenza MyCity · Account ufficiale di MyCity».
  // Se la domanda fallisce si resta a prima (null); mentre arriva, `idInArrivo`.
  // Si chiede solo quando la conversazione non ha un nome da mostrare: con un negozio
  // che ha l'insegna, o per il negoziante, la domanda non parte.
  const {
    data: idAssistenzaLetto,
    isLoading: idAssistenzaInLettura,
    failureCount: tentativiFalliti,
  } = useQuery({
    queryKey: queryKeys.messages.idAssistenza(userId ?? ''),
    enabled: !!userId && !!conversation && serveSapereChiEAssistenza(conversation, userId),
    queryFn: ({ signal }) => leggiIdAssistenza(signal),
    staleTime: validitaIdAssistenza,
  });
  // Un id già noto resta anche se una rilettura cade; l'attesa vale solo per il primo tentativo.
  const idAssistenza = idAssistenzaLetto ?? null;
  const idInArrivo = idAssistenzaInLettura && (tentativiFalliti ?? 0) === 0;

  /**
   * 27/8/2026 (R091) — QUESTA LETTURA NON GUARDAVA IL PROPRIO ERRORE.
   *
   * Era `const { data: messages = [] } = useQuery({...})`, mentre venti righe più sopra la
   * conversazione i suoi tre stati ce li aveva già. La funzione qui sotto fa `if (error) throw
   * error`: quando fallisce, `data` resta indefinito, il ripiego `= []` prende il suo posto e la
   * chat si mostrava vuota, con sotto l'invito a scrivere il primo messaggio — a chi ne aveva già
   * scritti venti. Chi legge non pensa alla rete: pensa che i messaggi siano stati cancellati.
   */
  const {
    data: messages = [],
    isError: messaggiNonLetti,
    isSuccess: messaggiCaricati,
    refetch: rileggiIMessaggi,
  } = useQuery({
    queryKey: queryKeys.messages.byParam(params.id),
    enabled: !!userId,
    queryFn: async (): Promise<Message[]> => {
      const { data, error } = await supabase
        .from('messages')
        .select('*')
        .eq('conversation_id', params.id)
        // R07 — Gli ULTIMI 500, non i primi: in una chat più lunga i messaggi recenti non comparivano.
        // Si chiedono dal più nuovo e si rovesciano, così a video restano in ordine cronologico.
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) throw error;
      return (data ?? []).slice().reverse();
    },
  });

  // Realtime: nuovi messaggi → push in cache locale, niente refetch.
  useEffect(() => {
    if (!userId) return;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    try {
      channel = supabase
        .channel(`msg-${params.id}-${Date.now()}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${params.id}` },
          (payload) => {
            const newMsg = payload.new as Message;
            qc.setQueryData<Message[]>(['messages', params.id], (prev = []) => {
              if (prev.find((m) => m.id === newMsg.id)) return prev;
              return [...prev, newMsg];
            });
          },
        )
        .subscribe();
    } catch (err) {
      logger.warn('[messages-thread] realtime subscribe failed', err);
    }
    return () => { if (channel) { try { supabase.removeChannel(channel); } catch { /* noop */ } } };
  }, [userId, params.id, qc]);

  // Auto scroll bottom su nuovi messaggi
  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  // 13/11/2026 (R22-012) — «ARRIVATO» NON È «VISTO».
  // La chat lasciata aperta in sottofondo sul computer del negozio segnava come letto ogni
  // messaggio appena arrivava: il contatore tornava a zero e sul telefono del fornaio, in
  // laboratorio, non c'era nessun «non letto». Si segna letto solo con la pagina visibile, e
  // quando la pagina torna in primo piano.
  // «Vista» = scheda in primo piano E finestra con il fuoco: un browser lasciato dietro un altro
  // programma resta «visible» ma non è guardato.
  const paginaViva = () =>
    typeof document === 'undefined' || (document.visibilityState === 'visible' && document.hasFocus());
  const [paginaVisibile, setPaginaVisibile] = useState(paginaViva);
  // Se mark-read risponde non ok, si riprova al prossimo focus / visibilitychange.
  const daRiprovare = useRef(false);
  const [tentativo, setTentativo] = useState(0);
  useEffect(() => {
    const aggiorna = () => {
      setPaginaVisibile(paginaViva());
      if (daRiprovare.current && paginaViva()) {
        daRiprovare.current = false;
        setTentativo((n) => n + 1);
      }
    };
    document.addEventListener('visibilitychange', aggiorna);
    window.addEventListener('focus', aggiorna);
    window.addEventListener('blur', aggiorna);
    return () => {
      document.removeEventListener('visibilitychange', aggiorna);
      window.removeEventListener('focus', aggiorna);
      window.removeEventListener('blur', aggiorna);
    };
  }, []);

  // Mark-read quando entro o ricevo, se la pagina si vede
  useEffect(() => {
    if (!userId || messages.length === 0 || !paginaVisibile) return;
    fetch('/api/chat/mark-read', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ conversationId: params.id }),
    }).then((r) => {
      if (r.ok) qc.invalidateQueries({ queryKey: queryKeys.messages.conversations });
      else daRiprovare.current = true;
    }).catch(() => { daRiprovare.current = true; });
  }, [userId, messages.length, params.id, qc, paginaVisibile, tentativo]);

  const sendMutation = useMutation({
    mutationFn: async (body: string) => {
      const res = await fetch('/api/chat/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ conversationId: params.id, body }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(apiErrorMessage(err, 'Invio non riuscito'));
      }
      return res.json();
    },
    onSuccess: () => {
      // Niente refetch: il Realtime ci aggiorna; ma se per qualche motivo
      // non arriva subito, invalida dopo 1s come safety net.
      setTimeout(() => qc.invalidateQueries({ queryKey: queryKeys.messages.byParam(params.id) }), 1000);
    },
    onError: (err: unknown, inviato: string) => {
      toast.error(friendlyError(err));
      // Il campo si è svuotato all'invio: se l'invio cade il testo torna, davanti a quello nuovo.
      setText((attuale) => (attuale ? `${inviato} ${attuale}` : inviato));
    },
  });

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    // Il doppio invio lo ferma questo controllo: un secondo Invio mentre il primo è in volo non
    // parte e il testo resta nel campo (R22-003: il campo si svuota solo quando il primo è partito).
    if (!trimmed || sendMutation.isPending) return;
    setText('');
    sendMutation.mutate(trimmed);
  };

  if (!userId) return <LoadingState />;

  /**
   * 22/8/2026 — «CONVERSAZIONE NON TROVATA» PRIMA CHE ARRIVASSE.
   *
   * Il controllo era `if (!conversation)`, e `conversation` e' vuoto anche
   * mentre la richiesta e' in corso: per qualche decimo di secondo — su rete
   * lenta di piu' — chi apriva un messaggio leggeva che quella conversazione
   * non esiste, con un link per tornare indietro. Un cliente che scrive al
   * negozio e si vede dire «non trovata» non riprova: pensa che il messaggio
   * sia sparito.
   *
   * Tre stati diversi, tre messaggi diversi: sto arrivando, non riesco a
   * leggerla (con il ritentativo), non c'e'.
   */
  if (conversazioneInArrivo) return <LoadingState />;
  if (conversazioneNonLetta) {
    return (
      <div className="container mx-auto p-8 max-w-md text-center mt-8 bg-white rounded-2xl border">
        <MessageCircle size={40} className="mx-auto text-ink-500 mb-3" aria-hidden />
        <h1 className="text-xl font-bold mb-2">Non riesco a caricare la conversazione</h1>
        <p className="text-sm text-ink-600">Sembra un problema di collegamento.</p>
        <button
          type="button"
          onClick={() => { void rileggiConversazione(); }}
          className="mt-4 rounded-lg border border-cream-300 bg-white px-4 py-2 text-sm font-semibold text-ink-700 hover:border-primary-300 hover:text-primary-700"
        >
          Riprova
        </button>
      </div>
    );
  }
  if (!conversation) {
    return (
      <div className="container mx-auto p-8 max-w-md text-center mt-8 bg-white rounded-2xl border">
        <MessageCircle size={40} className="mx-auto text-ink-500 mb-3" aria-hidden />
        <h1 className="text-xl font-bold mb-2">Conversazione non trovata</h1>
        <Link href="/messages" className="inline-block mt-4 text-primary-700 font-semibold hover:underline">
          ← Torna ai messaggi
        </Link>
      </div>
    );
  }

  const iAmBuyer = conversation.buyer_id === userId;
  const conLAssistenza = conversazioneConLAssistenza(conversation, userId, idAssistenza);
  const counterpartName = nomeDellaControparte(conversation, userId, idAssistenza, idInArrivo);
  const inArrivo = nomeInArrivo(conversation, userId, idAssistenza, idInArrivo);

  // Raggruppamento separatori di data
  const items: Array<{ type: 'date'; label: string; key: string } | { type: 'msg'; msg: Message }> = [];
  let lastDay = '';
  for (const m of messages) {
    const day = new Date(m.created_at).toDateString();
    if (day !== lastDay) {
      items.push({ type: 'date', label: formatDateSeparator(m.created_at), key: 'date-' + day });
      lastDay = day;
    }
    items.push({ type: 'msg', msg: m });
  }

  return (
    <div>
      {/* 4/12/2026 (R09-001) — IL RIQUADRO TOGLIE DALLO SCHERMO QUELLO CHE GLI STA DAVVERO SOPRA.
          Sul telefono era `100dvh-160px`, ma sopra ci sono la barra in alto (189 px), il margine
          dell'area account (24) e il suo menu (72 + 21): 306 px. Il riquadro sforava di 146 e, a
          pagina ferma, l'ultimo messaggio restava sotto il modulo. Misurati in Chromium con la barra,
          il guscio e la pagina veri: 306 sotto i 640 px, 318 fino a 767 (barra 193, margine 32),
          280 fino a 1023 (la barra del computer, 155, col menu ancora a video), 187 dal 1024 in su,
          dove resta il conto di prima. `max-lg:min-h-64` lascia un filo da leggere sugli schermi bassi (il
          telefono di traverso): lì la pagina scorre e il modulo resta appeso al fondo (sotto). */}
      <div className="bg-white sm:border sm:rounded-xl flex flex-col max-lg:min-h-64 h-[calc(100dvh-306px)] sm:h-[calc(100dvh-318px)] md:h-[calc(100dvh-280px)] lg:h-[calc(100dvh-200px)]">
        {/* HEADER */}
        <div className="flex items-center gap-3 p-4 border-b">
          <Link
            href="/messages"
            aria-label="Torna a tutti i messaggi"
            className="text-ink-500 hover:text-ink-700"
          >
            <ArrowLeft size={20} />
          </Link>
          <div className={`shrink-0 w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold ${
            iAmBuyer ? 'bg-secondary-100 text-secondary-700' : 'bg-primary-100 text-primary-800'
          }`}>
            {conLAssistenza ? <Headset size={18} aria-hidden="true" /> : (counterpartName[0]?.toUpperCase() ?? '?')}
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="font-serif font-semibold text-ink-900 truncate">
              {inArrivo ? (
                <>
                  <span aria-hidden="true">{counterpartName}</span>
                  <span className="sr-only">Caricamento del nome</span>
                </>
              ) : counterpartName}
            </h2>
            {/* Sotto il nome, per l'Assistenza vera, il segno che un negozio con lo stesso nome non ha. */}
            <p className="text-xs text-ink-500">
              {conLAssistenza ? 'Account ufficiale di MyCity' : inArrivo ? '\u00a0' : iAmBuyer ? 'Negozio' : 'Cliente'}
            </p>
          </div>
        </div>

        {/* THREAD — 12/11/2026 (R06-003): un registro che si annuncia. I messaggi
            arrivano dal vivo; senza role="log" e aria-live il lettore di schermo
            restava muto e chi non vede doveva rileggere la pagina per scoprirli.
            R02-001: spento finché il filo non è caricato e a video (vedi RegistroDelFilo). */}
        <RegistroDelFilo caricato={messaggiCaricati}>
          {messaggiNonLetti ? (
            /* R091 — l'errore batte tutto: una lettura fallita non è una conversazione da
               iniziare. Questo ramo sta PRIMA di quello dello stato vuoto, apposta. */
            <div role="alert" className="text-center text-sm py-12">
              <p className="font-semibold text-ink-700">Non riesco a caricare i messaggi</p>
              <p className="mt-1 text-ink-500">Sembra un problema di collegamento. I messaggi ci sono ancora.</p>
              <button
                type="button"
                onClick={() => { void rileggiIMessaggi(); }}
                className="mt-4 rounded-lg border border-cream-300 bg-white px-4 py-2 text-sm font-semibold text-ink-700 hover:border-primary-300 hover:text-primary-700"
              >
                Riprova
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="text-center text-ink-400 text-sm py-12">
              Scrivi il primo messaggio per iniziare la conversazione.
            </div>
          ) : (
            items.map((it) => {
              if (it.type === 'date') {
                return (
                  <div key={it.key} className="flex justify-center my-3">
                    <span className="text-xs text-ink-500 bg-white px-3 py-1 rounded-full border">{it.label}</span>
                  </div>
                );
              }
              const mine = it.msg.sender_id === userId;
              return (
                <div key={it.msg.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[80%] sm:max-w-[70%] rounded-2xl px-4 py-2 text-sm shadow-sm-neutral ${
                    mine ? 'bg-primary-700 text-white rounded-br-sm' : 'bg-white text-ink-900 border rounded-bl-sm'
                  }`}>
                    <p className="whitespace-pre-wrap break-words">
                      <span className="sr-only">{mine ? 'Tu: ' : `${inArrivo ? 'Interlocutore' : counterpartName}: `}</span>
                      {it.msg.body}
                    </p>
                    <p className={`text-2xs mt-0.5 text-right ${mine ? 'text-primary-100' : 'text-ink-400'}`}>
                      {formatTime(it.msg.created_at)}
                    </p>
                  </div>
                </div>
              );
            })
          )}
          <div ref={scrollEndRef} />
        </RegistroDelFilo>

        {/* INPUT
            4/12/2026 (R09-001) — SUL TELEFONO IL CAMPO E «INVIA» STAVANO SOTTO IL BORDO DELLO SCHERMO.
            Il riquadro era alto `100dvh-160px`, ma sopra ha la barra in alto e il menu dell'area account:
            a 390×844 il campo finiva a y=936, su uno schermo alto 844, e la pagina non scorreva da sola.
            L'altezza ora è giusta (sopra); `sticky bottom-0` resta per quando non basta: la tastiera,
            uno schermo basso, il testo ingrandito che allunga la barra in alto. Il margine
            sotto scavalca la barra gestuale dell'iPhone (contato solo qui: `bottom` resta 0). */}
        <form onSubmit={handleSend} className="sticky bottom-0 z-10 border-t bg-white p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] flex items-center gap-2">
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Scrivi un messaggio…"
            aria-label="Scrivi un messaggio"
            maxLength={4000}
            // 5/11/2026 (S05) — Il campo NON si spegne durante l'invio: un campo
            // spento perde il fuoco e sul telefono la tastiera si chiudeva a ogni
            // messaggio. Si spegne solo «Invia».
            aria-busy={sendMutation.isPending || undefined}
            className="flex-1 border border-cream-300 rounded-full px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary-700"
          />
          <button
            type="submit"
            disabled={!text.trim()}
            aria-label="Invia"
            className="bg-primary-700 hover:bg-primary-800 disabled:opacity-50 text-white rounded-full p-3"
          >
            <Send size={18} aria-hidden />
          </button>
        </form>
      </div>
    </div>
  );
}
