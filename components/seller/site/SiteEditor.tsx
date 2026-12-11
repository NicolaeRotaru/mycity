'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Save, Store, ChevronRight, Palette, LayoutTemplate, Menu as MenuIcon, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase/client';
import { friendlyError } from '@/lib/errors';
import { queryKeys } from '@/lib/queries/keys';
import { LoadingState } from '@/components/ui/LoadingState';
import SellerPageTitle from '@/components/seller/SellerPageTitle';
import { leggiSito, storeSiteSchema, type StoreSite, type SitePage } from '@/lib/store-site';
import { sanitizeRichText } from '@/lib/sanitize-html';
import { normalizeCustomization, accentHex } from '@/lib/store-customization';
import ThemePicker from './ThemePicker';
import PageListEditor from './PageListEditor';
import PageEditor from './PageEditor';
import StoreDetailsEditor from './StoreDetailsEditor';
import MenuEditor from './MenuEditor';
import { clicDaFermare, doveEilProblema } from './dove-e-l-errore';

/**
 * Il sito come lo pulisce la rotta prima di salvarlo (app/api/seller/site/route.ts): la pulizia può
 * allungare un testo («&» → «&amp;», spazio non separabile → «&nbsp;»), e il tetto vale su questo.
 */
function comeLoPulisceIlServer(site: StoreSite): StoreSite {
  return {
    ...site,
    pages: site.pages.map((p) => ({
      ...p,
      sections: p.sections.map((s) =>
        s.type === 'richText' ? { ...s, config: { ...s.config, body: sanitizeRichText(s.config.body) } } : s,
      ),
    })),
  };
}

/**
 * Editor del sito vetrina a SCHERMATE separate:
 *  - Panoramica: tema, lista pagine (apri/aggiungi/riordina/visibilità/elimina), menu.
 *  - Pagina: si "entra" in una pagina (freccia indietro reale) per modificarne
 *    impostazioni e sezioni.
 *
 * La schermata attiva è guidata dal query param `?page=<id>`: così il tasto
 * indietro del browser/telefono torna naturalmente alla panoramica. Tutte le
 * modifiche restano in un'unica bozza locale (`draft`) e si pubblicano con
 * "Salva sito" (PUT /api/seller/site). Dopo il salvataggio si torna alla
 * panoramica; un guard `beforeunload` avvisa se si lascia l'editor con modifiche
 * non salvate.
 */
/** Tempo massimo del salvataggio del sito. */
const TEMPO_SALVATAGGIO_MS = 20_000;

export default function SiteEditor() {
  const qc = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const editingId = searchParams.get('page');
  const showDetails = searchParams.get('details') === '1';

  // select('*'): servono store_site + le colonne vetrina (logo, nome, contatti, orari,
  // personalizzazione) per la schermata "Dettagli negozio". Stessa shape e stessa
  // queryKey della pagina /seller/profile, così la cache resta coerente.
  const { data: profile, isLoading, isError, refetch } = useQuery({
    queryKey: queryKeys.seller.profile,
    queryFn: async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Non autenticato');
      const { data, error } = await supabase.from('profiles').select('*').eq('id', user.id).single();
      if (error) throw error;
      return data;
    },
  });

  // Lettura tollerante: oltre al sito, dice cosa ha dovuto lasciare fuori (un blocco non valido, una pagina,
  // un link). Il primo «Salva sito» le toglie davvero dal database, quindi si dicono prima di salvare.
  const lettura = useMemo(() => (profile ? leggiSito(profile.store_site) : null), [profile]);
  const initial = lettura?.site ?? null;
  const scartate = lettura?.scartate ?? [];
  const [draft, setDraft] = useState<StoreSite | null>(null);
  // dirty = bozza modificata ma non ancora salvata (guida l'avviso "uscire senza salvare?").
  const [dirty, setDirty] = useState(false);
  const site = draft ?? initial;
  // La bozza di adesso, letta anche quando il salvataggio torna: se non e' piu' quella che e' partita,
  // il negoziante ha scritto ancora nel frattempo (le bozze sono immutabili: un oggetto nuovo per modifica).
  const bozzaCorrente = useRef<StoreSite | null>(null);

  // Ogni modifica dei sub-editor passa di qui: aggiorna la bozza e segna "non salvato".
  const commit = (next: StoreSite) => {
    bozzaCorrente.current = next;
    setDraft(next);
    setDirty(true);
  };

  // Avviso del browser se si esce (refresh/chiusura/navigazione esterna) con
  // modifiche non salvate, per non perdere la bozza non ancora pubblicata.
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  // 324 — beforeunload non vede i collegamenti interni (il menu del pannello): con
  // la bozza non salvata un clic su un'altra voce la perdeva senza avviso.
  useEffect(() => {
    if (!dirty) return;
    const alClic = (e: MouseEvent) => {
      if (clicDaFermare(e, dirty, pathname, (m) => window.confirm(m))) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener('click', alClic, true);
    return () => document.removeEventListener('click', alClic, true);
  }, [dirty, pathname]);

  const save = useMutation({
    mutationFn: async (next: StoreSite) => {
      // Si controlla anche il sito come lo pulirà il server: un testo che la pulizia allunga oltre
      // il tetto (il contatore lo segna in rosso) non parte, invece di finire in «Sito salvato!».
      const parsed = storeSiteSchema.safeParse(next);
      const controllo = parsed.success ? storeSiteSchema.safeParse(comeLoPulisceIlServer(parsed.data)) : parsed;
      if (!parsed.success || !controllo.success) {
        const problema = controllo.error?.issues[0];
        const dove = problema ? doveEilProblema(problema.path, next) : '';
        throw new Error(`${dove ? `${dove}: ` : ''}${problema?.message ?? 'Sito non valido'}`);
      }
      const { data: { session } } = await supabase.auth.getSession();
      // Tempo massimo: un salvataggio che non risponde non tiene il pulsante in attesa per sempre.
      // La bozza resta com'e' (e «da salvare»): onSuccess non parte.
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), TEMPO_SALVATAGGIO_MS);
      let res: Response;
      let json: { ok?: boolean; data?: { site: StoreSite }; error?: { message?: string } } | null;
      try {
        res = await fetch('/api/seller/site', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
          },
          body: JSON.stringify({ site: parsed.data }),
          signal: ctrl.signal,
        });
        json = await res.json().catch(() => null);
      } catch (e) {
        if (ctrl.signal.aborted) {
          throw new Error('Il salvataggio non ha risposto in tempo. Le tue modifiche sono ancora qui: riprova a salvare.');
        }
        throw e;
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok || !json?.ok) throw new Error(json?.error?.message ?? 'Errore di salvataggio');
      return json.data!.site as StoreSite;
    },
    onSuccess: (saved, partito) => {
      qc.invalidateQueries({ queryKey: queryKeys.seller.profile });
      if (profile?.id) qc.invalidateQueries({ queryKey: queryKeys.stores.detail(profile.id) });
      // Se nel frattempo e' cambiato qualcosa, la bozza di adesso e' piu' nuova di quella salvata:
      // si tiene (e si resta «da salvare»), invece di sovrascriverla con la risposta del server.
      if (bozzaCorrente.current !== null && bozzaCorrente.current !== partito) {
        toast.success('Sito salvato! Quello che hai scritto dopo resta da salvare.');
        return;
      }
      bozzaCorrente.current = saved;
      setDraft(saved);
      setDirty(false);
      toast.success('Sito salvato!');
      router.push(pathname); // torna alla panoramica
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    onError: (e: unknown) => toast.error(friendlyError(e)),
  });

  if (isLoading) return <LoadingState />;
  // Prima una lettura caduta lasciava lo scheletro per sempre.
  if (isError && !site) {
    return (
      <div role="alert" className="rounded-xl border border-secondary-200 bg-white p-6 text-sm text-ink-700">
        <p className="font-semibold text-ink-900">Non riesco a leggere la tua vetrina</p>
        <p className="mt-1">La lettura non è riuscita: la vetrina c&apos;è, riprova fra un momento.</p>
        <button type="button" onClick={() => { void refetch(); }} className="mt-3 font-semibold text-primary-700 underline">Riprova</button>
      </div>
    );
  }
  if (!site) return <LoadingState />;

  const openPage = (id: string) => router.push(`${pathname}?page=${encodeURIComponent(id)}`);
  const openDetails = () => router.push(`${pathname}?details=1`);
  const backToOverview = () => router.push(pathname);
  const editing = editingId ? site.pages.find((p) => p.id === editingId) : undefined;

  const setEditingPage = (next: SitePage) =>
    commit({ ...site, pages: site.pages.map((p) => (p.id === next.id ? next : p)) });

  // Accent + nome del negozio per tingere/intestare l'anteprima dal vivo. L'accent
  // vive in store_customization (salvato a parte dalla schermata "Dettagli negozio"):
  // qui lo leggiamo in sola lettura per l'anteprima, senza toccarne la persistenza.
  const accent = accentHex(normalizeCustomization(profile?.store_customization));
  const storeName = (profile?.store_name as string | null) ?? '';
  const storeSlug = storeName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'il-tuo-negozio';

  // mr-16 su mobile: lascia libero l'angolo in basso a destra dove sta il FAB
  // assistenza (SupportChatButton, fixed bottom-24 right-4), così non copre il
  // bottone. Badge impilato sopra per non rubare larghezza.
  // 9/12/2026 — Nello stesso angolo il guscio del venditore mette «Scrivi all'AD»
  // (components/seller/SellerShell.tsx), largo con la sua parola dal tablet in su:
  // lì la barra sale a 96 pixel e resta sopra il pulsante, invece di finirci sotto.
  // Prova: tests/unit/scrivi-all-ad-non-copre-salva-sito.test.ts.
  const saveBar = (
    <div className="sticky z-30 flex justify-end bottom-[calc(5rem+env(safe-area-inset-bottom))] md:bottom-24">
      <div className="flex flex-col items-end gap-2 mr-16 md:mr-0">
        {dirty && (
          <span className="text-xs font-semibold text-accent-800 bg-accent-50 border border-accent-200 rounded-full px-3 py-1.5 shadow-warm-sm">
            Modifiche non salvate
          </span>
        )}
        <button
          type="button"
          onClick={() => save.mutate(site)}
          disabled={save.isPending}
          className="inline-flex items-center gap-2 bg-primary-600 hover:bg-primary-700 disabled:opacity-50 text-white px-6 py-3 rounded-lg font-semibold shadow-warm-sm"
        >
          <Save size={18} aria-hidden /> {save.isPending ? 'Salvataggio…' : 'Salva sito'}
        </button>
      </div>
    </div>
  );

  // L'avviso sta ovunque c'è «Salva sito»: la panoramica e l'editor di pagina (si arriva anche con `?page=`).
  // Dopo un salvataggio riuscito la lettura si rifà dal sito salvato e l'avviso sparisce.
  const avvisoScartate = scartate.length > 0 ? (
    <div role="alert" className="rounded-xl border border-secondary-200 bg-secondary-50 px-f3 py-f2 text-sm text-secondary-800">
      <strong>{scartate.length === 1 ? 'Una parte del sito salvato non era valida ed è stata tolta' : `${scartate.length} parti del sito salvato non erano valide e sono state tolte`}</strong>
      {' '}({scartate.map((x) => `${x.dove}: ${x.motivo}`).join('; ')}). Se premi «Salva sito» adesso, il sito pubblico resterà senza: ricontrolla le pagine prima di salvare.
    </div>
  ) : null;

  // ---- Schermata: dettagli negozio (logo, nome, contatti, orari, aspetto) ----
  // Ha un proprio salvataggio (VendorForm), quindi niente saveBar del sito.
  if (showDetails && profile) {
    return (
      <div className="space-y-6">
        <StoreDetailsEditor profile={profile} onBack={backToOverview} />
      </div>
    );
  }

  // ---- Schermata: editor di una pagina ----
  if (editing) {
    return (
      <div className="space-y-6">
        <PageEditor
          site={site}
          page={editing}
          onChange={setEditingPage}
          onBack={backToOverview}
          theme={site.theme}
          accent={accent}
          storeName={storeName}
          storeSlug={storeSlug}
        />
        {avvisoScartate}
        {saveBar}
      </div>
    );
  }

  // ---- Schermata: panoramica ----
  const previewBtn = profile?.is_approved && profile?.id ? (
    <Link
      href={`/store/${profile.id}`}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-2 bg-white border border-cream-300 hover:border-primary-300 text-ink-800 px-4 py-2.5 rounded-xl text-sm font-semibold shadow-warm-sm shrink-0 transition-colors"
    >
      <ExternalLink size={16} aria-hidden /> Anteprima vetrina
    </Link>
  ) : null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <SellerPageTitle
        eyebrow="Negozio"
        title="La tua vetrina"
        sub="Dettagli, tema, pagine e menu. Le modifiche diventano pubbliche quando premi Salva sito."
        className="mb-0"
        action={previewBtn}
      />

      {avvisoScartate}

      {/* Dettagli negozio (navigabile) */}
      <button
        type="button"
        onClick={openDetails}
        className="group w-full text-left bg-white border border-cream-300 rounded-2xl shadow-warm p-5 hover:shadow-warm-lg hover:border-primary-300 transition-all"
      >
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-primary-100 text-primary-700 flex items-center justify-center shrink-0">
            <Store size={22} strokeWidth={2.2} aria-hidden />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold text-ink-900">Dettagli negozio</h2>
            <p className="text-sm text-ink-500">Logo, nome, copertina, descrizione e aspetto della vetrina.</p>
          </div>
          <ChevronRight size={20} className="text-ink-300 shrink-0 transition-all group-hover:text-primary-600 group-hover:translate-x-0.5" aria-hidden />
        </div>
      </button>

      {/* Tema */}
      <section className="bg-white border border-cream-300 rounded-2xl shadow-warm p-6">
        <PanelHeader icon={Palette} tintBg="bg-accent-100" tintFg="text-accent-700" title="Tema del sito" desc="Lo stile generale della tua vetrina." />
        {/* 322 — Senza `accent`: il colore si cambia in un posto solo (Dettagli negozio). Qui
            ThemePicker lo salvava subito, mentre la pagina dice che serve «Salva sito». */}
        <ThemePicker value={site.theme} onChange={(theme) => commit({ ...site, theme })} />
        {/* Colore del negozio (accent): vive in store_customization, si modifica nei
            Dettagli negozio. Qui lo mostriamo per dare il quadro completo del look. */}
        <button
          type="button"
          onClick={openDetails}
          className="group mt-4 flex w-full items-center gap-3 rounded-xl border border-cream-200 bg-cream-50/60 px-4 py-3 text-left transition-colors hover:border-primary-300"
        >
          <span className="h-7 w-7 shrink-0 rounded-full ring-2 ring-white shadow-warm-sm" style={{ backgroundColor: accent }} aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-ink-900">Colore del negozio</span>
            <span className="block text-xs text-ink-500">Tinge intestazione, badge e pulsanti. Si cambia nei Dettagli negozio.</span>
          </span>
          <ChevronRight size={18} className="shrink-0 text-ink-300 transition-all group-hover:text-primary-600 group-hover:translate-x-0.5" aria-hidden />
        </button>
      </section>

      {/* Pagine */}
      <section className="bg-white border border-cream-300 rounded-2xl shadow-warm p-6">
        <PanelHeader icon={LayoutTemplate} tintBg="bg-olive-100" tintFg="text-olive-700" title="Pagine" desc="Home e pagine extra (es. Chi siamo). Tocca una pagina per modificarne sezioni e impostazioni." />
        <PageListEditor site={site} onChange={commit} onOpen={openPage} />
      </section>

      {/* Menu */}
      <section className="bg-white border border-cream-300 rounded-2xl shadow-warm p-6">
        <PanelHeader icon={MenuIcon} tintBg="bg-secondary-100" tintFg="text-secondary-700" title="Menu di navigazione" desc="Collega le pagine con un menu in cima alla vetrina." />
        <MenuEditor site={site} onChange={commit} />
      </section>

      {saveBar}
    </div>
  );
}

function PanelHeader({ icon: Icon, title, desc, tintBg, tintFg }: {
  icon: LucideIcon; title: string; desc: string; tintBg: string; tintFg: string;
}) {
  return (
    <div className="flex items-start gap-3 mb-4">
      <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${tintBg} ${tintFg}`}>
        <Icon size={20} strokeWidth={2.2} aria-hidden />
      </div>
      <div className="min-w-0">
        <h2 className="font-serif font-semibold text-ink-900">{title}</h2>
        <p className="text-sm text-ink-500">{desc}</p>
      </div>
    </div>
  );
}
