'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import Image from 'next/image';
import { Camera, Eye, Trash2, Upload, Clock } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase/client';
import caricatoreFotoRemote from '@/lib/image-loader';
import { confirmDialog } from '@/components/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Field';
import { friendlyError } from '@/lib/errors';
import SellerPageTitle from '@/components/seller/SellerPageTitle';
import EmptyState from '@/components/EmptyState';
import { queryKeys } from '@/lib/queries/keys';
import { ErrorState } from '@/components/ui/ErrorState';
import { LoadingState } from '@/components/ui/LoadingState';
import { vistaDaQuery } from '@/lib/vista-query';
import { caricaImmagine } from '@/lib/storage/carica-immagine';
import { attributoAccept } from '@/lib/storage/regole-secchi';
import { acceptSenzaHeic, avvisoFotoHeic, eFotoHeic, senzaHeic } from '@/lib/immagini/heic-in-jpeg';
import { safeInternalPath } from '@/lib/safe-redirect';
import { logger } from '@/lib/logger';

/** Il magazzino delle storie. La sua regola sta in lib/storage/regole-secchi.ts, non qui. */
const SECCHIO_STORIE = 'stories';

/**
 * LE FOTO HEIC/HEIF DELL'IPHONE NON SI PUBBLICANO PIU' COSI' COME SONO.
 *
 * Il magazzino le accetta, ma la storia salvata in HEIC la vedeva solo il negoziante dal suo
 * iPhone: i clienti su Chrome, Firefox, Edge e Android vedevano un riquadro rotto. Il campo non
 * offre HEIC (cosi' l'iPhone consegna gia' un JPEG), e un .heic che arriva lo stesso passa da
 * `senzaHeic` (`lib/immagini/heic-in-jpeg.ts`) appena scelto: dove il browser lo sa leggere
 * diventa un JPEG, altrove si rifiuta con una frase chiara e non si puo' pubblicare.
 */
const ACCEPT_STORIE = acceptSenzaHeic(attributoAccept(SECCHIO_STORIE));

/** R10-015 — Quello che legge il negoziante quando il magazzino delle foto non risponde. */
const FOTO_STORIA_NON_CARICATA =
  'Non sono riuscito a caricare la foto della storia: il problema è nostro, non della tua foto. Riprova fra qualche minuto, e se succede ancora scrivi all\'assistenza.';

/**
 * R16-011 — Il link della storia porta solo a una pagina di MyCity. La regola è quella dei ritorni
 * dopo l'accesso (lib/safe-redirect.ts); la usa anche il visore delle storie, e il database la
 * controlla con un CHECK (migrazione 403).
 */
const LINK_NON_VALIDO =
  'Il link deve portare a una pagina di MyCity: scrivi la parte dell\'indirizzo che comincia con «/», per esempio /promozioni. I siti esterni non si possono collegare.';

/**
 * Chi copia l'indirizzo dalla barra incolla «https://<dominio>/promozioni» (a volte «http://», a
 * volte con «www.»): se il dominio è quello del sito stesso si tiene solo il percorso, con ricerca
 * e #, che è ciò che la regola accetta. Un altro dominio resta com'è, e la regola lo rifiuta.
 */
function senzaWww(host: string): string {
  return host.toLowerCase().replace(/^www\./, '');
}

function togliOrigineDelSito(link: string, origineDelSito: string): string {
  try {
    const u = new URL(link);
    const sito = new URL(origineDelSito);
    if (
      (u.protocol === 'https:' || u.protocol === 'http:') &&
      !u.username &&
      !u.password &&
      senzaWww(u.host) === senzaWww(sito.host)
    ) {
      return `${u.pathname}${u.search}${u.hash}`;
    }
  } catch {
    // non è un indirizzo intero (es. «/promozioni»): resta com'è
  }
  return link;
}

/**
 * Seller: gestione Storie (instagram-like, 24h).
 *
 * Esperti senior consultati:
 * - Senior PM: "Il seller può creare 1 story al giorno, vedere quante view ha
 *   avuto. Time-to-create < 30 sec o nessuno lo userà."
 * - UX Designer: "Solo 2 input: foto + caption. Niente form a 10 campi."
 * - Marketplace PM: "Story analytics (view) = pride driver per il seller →
 *   continua a postare."
 * - Operations Manager: "Bucket 'stories' pubblico. Auto-expire 24h, no
 *   moderazione manuale (Trust & Safety report-based)."
 */

type Story = {
  id: string;
  image_url: string;
  caption: string | null;
  link_url: string | null;
  expires_at: string;
  view_count: number;
  created_at: string;
};

export default function SellerStoriesPage() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [image, setImage] = useState<File | null>(null);
  const [caption, setCaption] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  /**
   * 13/11/2026 (R16-012) — Il freno del doppio clic. Il bottone guardava solo `uploading`, che si
   * accendeva dentro la mutazione DOPO la lettura dell'utente: al secondo tocco il bottone era
   * ancora attivo, e la stessa storia si pubblicava due volte. Questo si accende subito, nel clic.
   */
  const pubblicazioneInCorso = useRef(false);
  /** L'ultima foto scelta: una conversione finita dopo una scelta piu' nuova non la sovrascrive. */
  const sceltaCorrente = useRef(0);

  /**
   * 28/11/2026 (onda3 R17-011) — IL NEGOZIANTE VEDE LA FOTO CHE PUBBLICA.
   *
   * Dopo la scelta il modulo mostrava solo «IMG_4821.jpg (2345 KB)»: si pubblicava per 24 ore una
   * storia senza aver visto quale foto si era presa né come la taglia il riquadro verticale 3:4.
   * Adesso c'è la miniatura 3:4, tagliata come nella storia, da un indirizzo locale del browser
   * (`URL.createObjectURL`, come in BulkPhotoCreate): si revoca quando cambia la foto, quando la
   * finestra si chiude (la scelta si azzera) e quando si lascia la pagina.
   */
  const [anteprima, setAnteprima] = useState<string | null>(null);
  useEffect(() => {
    // Senza createObjectURL (un ambiente di prova, un browser vecchissimo) resta il nome del file.
    if (!image || typeof URL.createObjectURL !== 'function') {
      setAnteprima(null);
      return;
    }
    const indirizzo = URL.createObjectURL(image);
    setAnteprima(indirizzo);
    return () => URL.revokeObjectURL(indirizzo);
  }, [image]);

  /** Chiudere la finestra azzera la foto scelta: il campo, riaperto, è vuoto, e l'anteprima si revoca. */
  function chiudi() {
    setOpen(false);
    sceltaCorrente.current += 1;
    setImage(null);
  }

  const queryStories = useQuery({
    queryKey: queryKeys.seller.myStories,
    queryFn: async (): Promise<Story[]> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return [];
      const { data, error } = await supabase
        .from('seller_stories')
        .select('*')
        .eq('seller_id', user.id)
        .order('created_at', { ascending: false })
        .limit(20);
      // L'errore non si ingoia: senza questa riga la lettura non FALLISCE mai — torna «riuscita»
      // con la lista vuota, e nessun riquadro d'errore potrà mai comparire perché non c'è niente da
      // mostrare. È la forma che «Vicino a te» aveva sul lato cliente: il freno a valle non serve a
      // niente se il guasto non arriva mai fin lì.
      if (error) throw error;
      return (data ?? []) as Story[];
    },
  });
  const stories = queryStories.data ?? [];

  const create = useMutation({
    mutationFn: async () => {
      if (!image) throw new Error('Seleziona un\'immagine');
      // R16-011 — prima si salvava qualunque indirizzo, anche un sito esterno. Si controlla prima di
      // caricare la foto, così un link sbagliato non lascia una foto orfana nel magazzino.
      const link = togliOrigineDelSito(linkUrl.trim(), window.location.origin);
      const linkInterno = link ? safeInternalPath(link, '') : '';
      if (link && !linkInterno) throw new Error(LINK_NON_VALIDO);
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Non autenticato');

      /**
       * 8/9/2026 — LA STORIA NON SI COSTRUISCE PIU' DA SOLA IL PERCORSO NE' LA REGOLA.
       *
       * Qui c'erano tre cose ricopiate a mano, e tutte e tre invecchiate:
       *
       *   · il percorso, `${user.id}/${Date.now()}.${ext}`, con dentro la prima cartella — l'unica
       *     su cui il database decide chi puo' scrivere (`migrations/119_radiografia_18_agosto.sql`).
       *     Era giusta, ma per caso: sul secchio `products` la stessa stringa scritta a mano era
       *     sbagliata in tre punti su dieci, e nessun negoziante e' mai riuscito a mettere la
       *     copertina alla vetrina.
       *   · l'estensione, presa da quello che c'era dopo l'ultimo punto del nome scelto da chi
       *     carica: il nome del file finiva a decidere come si chiama il file nel nostro archivio.
       *   · nessun controllo di peso, mentre il deposito ne ha uno (10 MiB, dalla 070): la foto
       *     grossa partiva, si aspettava tutto il caricamento, e alla fine arrivava un errore in
       *     inglese.
       *
       * Adesso passa da `caricaImmagine`, che riceve una CARTELLA e non un percorso e legge tipi e
       * tetto dalla regola del magazzino (`lib/storage/regole-secchi.ts`).
       */
      let publicUrl: string;
      let percorsoFoto: string | undefined;
      try {
        ({ publicUrl, percorso: percorsoFoto } = await caricaImmagine(supabase, {
          file: image,
          userId: user.id,
          secchio: SECCHIO_STORIE,
        }));
      } catch (e) {
        const messaggio = e instanceof Error ? e.message : String(e);
        if (messaggio.includes('not found') || messaggio.includes('bucket')) {
          // R10-015 — Il negoziante leggeva «Bucket "stories" non configurato. Applica la migration
          // 035.»: un'istruzione per chi gestisce il database, non per lui. Il dettaglio tecnico va nei
          // registri; a lui si dice cosa è successo e cosa può fare.
          logger.error('[storie] il magazzino «stories» non risponde: controllare che esista (migrazione 035)', {
            messaggio,
          });
          throw new Error(FOTO_STORIA_NON_CARICATA);
        }
        throw e;
      }

      // Insert record (una risposta con l'errore o un'eccezione: per la foto è lo stesso)
      let nonSalvata: unknown = null;
      try {
        const { error } = await supabase.from('seller_stories').insert({
          seller_id: user.id,
          image_url: publicUrl,
          caption: caption.trim() || null,
          link_url: linkInterno || null,
        });
        nonSalvata = error;
      } catch (e) {
        nonSalvata = e;
      }
      if (nonSalvata) {
        // R05-012 — la storia non c'è: la foto appena caricata non resta fra quelle vive, e a ogni
        // riprova non se ne accumula un'altra. Non si cancella (le foto dei negozi si archiviano):
        // si sposta in `<negozio>/archivio/storie-non-salvate/`, nella cartella del negozio che le
        // regole del magazzino già gli concedono (migrazione 119) e che nessuna pagina elenca.
        // Al meglio: se anche lo spostamento cade, l'errore che si mostra resta quello del salvataggio.
        if (percorsoFoto) {
          const archivio = `${user.id}/archivio/storie-non-salvate/${percorsoFoto.split('/').pop()}`;
          try {
            const { error: nonArchiviata } = await supabase.storage.from(SECCHIO_STORIE).move(percorsoFoto, archivio);
            // Se non si sposta lo si scrive nella console: al negoziante si mostra l'errore del salvataggio.
            if (nonArchiviata) console.warn('[storie] la foto non si è spostata in archivio:', nonArchiviata.message);
          } catch {
            /* la foto resta dov'è, ma la storia no: l'errore da dire è quello del salvataggio */
          }
        }
        throw nonSalvata;
      }
    },
    onSuccess: () => {
      toast.success('Storia pubblicata! Sarà visibile 24h.');
      setOpen(false);
      setImage(null);
      setCaption('');
      setLinkUrl('');
      qc.invalidateQueries({ queryKey: queryKeys.seller.myStories });
      qc.invalidateQueries({ queryKey: queryKeys.seller.storiesActive });
    },
    onError: (err: unknown) => toast.error(friendlyError(err)),
    onSettled: () => {
      pubblicazioneInCorso.current = false;
      setUploading(false);
    },
  });

  function pubblica() {
    if (pubblicazioneInCorso.current) return;
    pubblicazioneInCorso.current = true;
    setUploading(true);
    create.mutate();
  }

  const del = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('seller_stories').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success('Storia rimossa');
      qc.invalidateQueries({ queryKey: queryKeys.seller.myStories });
      qc.invalidateQueries({ queryKey: queryKeys.seller.storiesActive });
    },
    onError: (err: unknown) => toast.error(friendlyError(err)),
  });

  /**
   * 13/11/2026 (R16-013) — Attiva o scaduta si decide con la stessa regola dei clienti: la storia
   * si vede finché `expires_at` è dopo adesso (il carosello in home e la regola di lettura del
   * database). Prima lo diceva un numero di ore arrotondato: sotto la mezz'ora faceva 0, e il negozio
   * leggeva «scaduta» una storia che i clienti vedevano ancora. Le ore rimaste si arrotondano per
   * eccesso: «1h» vuol dire «entro un'ora».
   */
  function storiaAttiva(expiresAt: string): boolean {
    return new Date(expiresAt).getTime() > Date.now();
  }
  function hoursLeft(expiresAt: string): number {
    const ms = new Date(expiresAt).getTime() - Date.now();
    return Math.max(0, Math.ceil(ms / 3600_000));
  }

  const vista = vistaDaQuery(queryStories);
  if (vista.mostraScheletro) return <LoadingState />;
  if (vista.mostraErrore) {
    return (
      <ErrorState
        title="Non sono riuscito a leggere le tue storie"
        description="La lettura non è riuscita, quindi non so quali storie hai pubblicato. Non vuol dire che non ne hai: riprova fra un momento."
        onRetry={() => queryStories.refetch()}
      />
    );
  }

  return (
    <div className="space-y-6">
      <SellerPageTitle
        eyebrow="Crescita"
        title="Storie"
        sub="Foto + 1 frase. Scade in 24h. Modo veloce per restare in cima."
        className="mb-0"
        action={<Button onClick={() => setOpen(true)} size="sm" icon={Camera}>Nuova storia</Button>}
      />

      {stories.length === 0 ? (
        <div className="rounded-xl border border-cream-300 bg-white">
          <EmptyState
            icon={Camera}
            title="Nessuna storia pubblicata"
            description="Pubblica 1 foto al giorno per restare in evidenza. Scade automaticamente dopo 24h."
          />
        </div>
      ) : (
        <ul className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
          {stories.map((s) => {
            const hours = hoursLeft(s.expires_at);
            const active = storiaAttiva(s.expires_at);
            return (
              <li key={s.id} className="relative bg-white border border-cream-300 rounded-xl overflow-hidden">
                <div className="relative aspect-[3/4]">
                  <Image
                    src={s.image_url}
                    alt={s.caption ?? ''}
                    fill
                    sizes="200px"
                    loader={caricatoreFotoRemote}
                    className={`object-cover ${active ? '' : 'grayscale opacity-60'}`}
                  />
                  <div className="absolute top-2 left-2 inline-flex items-center gap-1 bg-black/60 text-white text-2xs px-2 py-0.5 rounded-full">
                    <Clock size={10} strokeWidth={2.4} /> {active ? `${hours}h` : 'scaduta'}
                  </div>
                  <div className="absolute top-2 right-2 inline-flex items-center gap-1 bg-black/60 text-white text-2xs px-2 py-0.5 rounded-full">
                    <Eye size={10} strokeWidth={2.4} /> {s.view_count}
                  </div>
                </div>
                {s.caption && <p className="text-xs p-2 text-ink-700 truncate">{s.caption}</p>}
                <button
                  onClick={async () => {
                    const ok = await confirmDialog({
                      title: 'Rimuovere storia?',
                      message: 'La storia sparirà subito dalla tua vetrina.',
                      danger: true,
                    });
                    if (ok) del.mutate(s.id);
                  }}
                  type="button"
                  className="absolute bottom-2 right-2 inline-flex h-11 w-11 items-center justify-center bg-white/80 hover:bg-white text-rose-600 rounded-full"
                  aria-label="Elimina storia"
                >
                  <Trash2 size={18} strokeWidth={2.4} aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <Modal
        open={open}
        onClose={chiudi}
        title="Nuova storia"
        footer={
          <>
            <Button variant="secondary" onClick={chiudi}>Annulla</Button>
            <Button onClick={pubblica} disabled={create.isPending || uploading || !image} icon={Upload}>
              {uploading ? 'Carico…' : 'Pubblica (24h)'}
            </Button>
          </>
        }
      >
          <div className="space-y-4">
              <div>
                <label htmlFor="foto-storia" className="block text-sm font-semibold mb-1">Foto (verticale 3:4 consigliata)</label>
                <input
                  id="foto-storia"
                  type="file"
                  /* 8/9/2026 — erano tre tipi scritti a mano, il deposito ne accetta sette
                     (070): la foto scattata con un iPhone (HEIC) non compariva nemmeno nella
                     finestra «scegli un file». La lista arriva dalla stessa regola che poi
                     rifiuta il file. */
                  accept={ACCEPT_STORIE}
                  onChange={async (e) => {
                    const campo = e.target;
                    const scelta = campo.files?.[0] ?? null;
                    const questa = ++sceltaCorrente.current;
                    if (!scelta || !eFotoHeic(scelta)) {
                      setImage(scelta);
                      return;
                    }
                    setImage(null);
                    const pronta = await senzaHeic(scelta);
                    if (questa !== sceltaCorrente.current) return;
                    if (!pronta) {
                      toast.error(avvisoFotoHeic());
                      campo.value = '';
                      return;
                    }
                    setImage(pronta);
                  }}
                  className="w-full text-sm file:mr-3 file:bg-primary-100 file:text-primary-800 file:font-semibold file:rounded-lg file:px-3 file:py-2 file:border-0"
                />
                {image && (
                  <div className="mt-2 flex items-start gap-3">
                    {anteprima && (
                      // In verticale e tagliata al centro come la storia (object-cover, come in StoryViewer).
                      <div className="relative aspect-[3/4] w-28 shrink-0 overflow-hidden rounded-lg border border-cream-300 bg-cream-100">
                        <img
                          src={anteprima}
                          alt="Anteprima della foto scelta per la storia"
                          className="h-full w-full object-cover"
                        />
                      </div>
                    )}
                    <p className="min-w-0 break-words text-xs text-ink-500">
                      {image.name} ({(image.size / 1024).toFixed(0)} KB)
                      <span className="mt-1 block">La storia si vede in verticale: quello che esce dal riquadro viene tagliato.</span>
                    </p>
                  </div>
                )}
              </div>
              <Textarea
                label="Scritta sotto la foto (una frase)"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                maxLength={140}
                rows={2}
                placeholder="Es: Appena arrivata la prima fragola del Trebbia!"
                className="bg-cream-50 resize-none"
              />
              <Input
                // R16-007 — l'esempio è un link che la regola del salvataggio accetta (R16-011).
                label="Pagina del sito (facoltativo)"
                hint="Il bottone «Scopri di più» porta a una pagina di MyCity: incolla il suo indirizzo dalla barra del browser, oppure scrivi solo la parte che comincia con «/», per esempio /promozioni."
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="/promozioni"
                className="bg-cream-50"
              />
          </div>
      </Modal>
    </div>
  );
}
