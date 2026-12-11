'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Eye, Clock, Globe, Smartphone, Tablet, Monitor, Bot, Users, Activity,
  LogIn, ShoppingBag, Package, MessageSquare, ShieldAlert, Cpu, Radio, User,
} from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { leggiTutteLeRighe } from '@/lib/supabase/blocchi';
import { queryKeys } from '@/lib/queries/keys';
import { AdminPageTitle } from '@/components/admin/AdminUI';

type EventRow = {
  id: string;
  category: string;
  event_type: string;
  action: string | null;
  summary: string | null;
  actor_id: string | null;
  user_id: string | null;
  anon_id: string | null;
  session_id: string | null;
  target_table: string | null;
  target_id: string | null;
  path: string | null;
  referrer: string | null;
  ip: string | null;
  user_agent: string | null;
  device_type: string | null;
  browser: string | null;
  os: string | null;
  country: string | null;
  city: string | null;
  is_bot: boolean;
  metadata: Record<string, unknown> | null;
  created_at: string;
  user: { full_name: string | null; store_name: string | null; role: string | null } | null;
};

type Tone = 'primary' | 'accent' | 'olive' | 'secondary';

/**
 * Classi STATICHE per tono (niente `bg-${color}-…` interpolato: il JIT di Tailwind
 * non lo includerebbe nel safelist). Allineato alla palette warm del mockup admin.
 */
const TONE: Record<Tone, { soft: string; icon: string; kpiBorder: string; chip: string; chipText: string }> = {
  primary:   { soft: 'bg-primary-100',   icon: 'text-primary-600',   kpiBorder: 'border-primary-200',   chip: 'bg-primary-100',   chipText: 'text-primary-700' },
  accent:    { soft: 'bg-accent-100',    icon: 'text-accent-600',    kpiBorder: 'border-accent-200',    chip: 'bg-accent-100',    chipText: 'text-accent-700' },
  olive:     { soft: 'bg-olive-100',     icon: 'text-olive-600',     kpiBorder: 'border-olive-200',     chip: 'bg-olive-100',     chipText: 'text-olive-700' },
  secondary: { soft: 'bg-secondary-100', icon: 'text-secondary-600', kpiBorder: 'border-secondary-200', chip: 'bg-secondary-100', chipText: 'text-secondary-700' },
};

const CATEGORY_META: Record<string, { label: string; icon: typeof Eye; color: Tone }> = {
  visitor:    { label: 'Visite',      icon: Globe,        color: 'primary' },
  auth:       { label: 'Accessi',     icon: LogIn,        color: 'accent' },
  commerce:   { label: 'Commercio',   icon: ShoppingBag,  color: 'olive' },
  catalog:    { label: 'Catalogo',    icon: Package,      color: 'accent' },
  content:    { label: 'Contenuti',   icon: MessageSquare,color: 'primary' },
  user:       { label: 'Utenti',      icon: Users,        color: 'primary' },
  moderation: { label: 'Moderazione', icon: ShieldAlert,  color: 'secondary' },
  system:     { label: 'Sistema',     icon: Cpu,          color: 'olive' },
};

const DEVICE_ICON: Record<string, typeof Eye> = {
  mobile: Smartphone, tablet: Tablet, desktop: Monitor, bot: Bot,
};

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('it-IT', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

const SELECT = `
  id, category, event_type, action, summary, actor_id, user_id, anon_id, session_id,
  target_table, target_id, path, referrer, ip, user_agent, device_type, browser, os,
  country, city, is_bot, metadata, created_at,
  user:profiles!activity_events_user_id_fkey ( full_name, store_name, role )
`;

/** Etichetta leggibile per un utente loggato (profiles non espone l'email). */
function userLabel(u: EventRow['user']): string | null {
  if (!u) return null;
  return u.full_name || u.store_name || (u.role ? `${u.role}` : null);
}

// Quante righe legge il feed: è anche la soglia oltre cui la ricerca può aver perso eventi più vecchi.
const LIMITE_FEED = 300;

export default function AdminActivityPage() {
  const [tab, setTab] = useState<'feed' | 'visitors'>('feed');
  const [category, setCategory] = useState<string>('');
  const [search, setSearch] = useState('');
  const [hideBots, setHideBots] = useState(true);

  // ---- Feed principale (live) -------------------------------------------------
  const { data: rows = [], isLoading, isError: feedCaduto } = useQuery({
    queryKey: queryKeys.admin.activity({ category, hideBots }),
    refetchInterval: 15_000,
    queryFn: async (): Promise<EventRow[]> => {
      let q = supabase
        .from('activity_events')
        .select(SELECT)
        .order('created_at', { ascending: false })
        .limit(LIMITE_FEED);
      if (category) q = q.eq('category', category);
      if (hideBots) q = q.eq('is_bot', false);
      const { data, error } = await q;
      // Una lettura caduta non è «nessuna visita»: si dice che non si sa.
      if (error) throw error;
      return (data ?? []) as unknown as EventRow[];
    },
  });

  // ---- Sintesi ultime 24h (aggregazione client-side) --------------------------
  const { data: sintesi, isError: sintesiCaduta } = useQuery({
    queryKey: queryKeys.admin.activitySummary,
    refetchInterval: 30_000,
    queryFn: async (): Promise<{ righe: EventRow[]; campione: boolean }> => {
      const since = new Date(Date.now() - 24 * 3600_000).toISOString();
      // Il taglio a 3000 righe resta (è una pagina, non un rendiconto), ma va
      // detto: prima le 24 ore sembravano complete anche quando erano un
      // troncone. Chi legge deve sapere che sta guardando un campione.
      // 12/11/2026 (R06-021) — `.limit(3000)` non bastava: il database ne
      // consegna al massimo mille per richiesta, quindi i «Visitatori 24h» si
      // contavano sulle ultime mille righe e l'avviso del campione (che
      // aspettava 3000 righe) non compariva mai. Ora si legge a finestre fino a
      // 3000, e `campione` dice se il tetto e' scattato.
      const { data, error, troncato } = await leggiTutteLeRighe<EventRow>(
        (da, a) =>
          supabase
            .from('activity_events')
            .select(SELECT)
            .gte('created_at', since)
            .order('created_at', { ascending: false })
            // Seconda chiave: la tabella riceve scritture di continuo e i pareggi
            // su created_at farebbero doppiare o saltare righe fra le finestre.
            .order('id', { ascending: true })
            .range(da, a) as unknown as PromiseLike<{ data: EventRow[] | null; error: { message?: string } | null }>,
        3000,
      );
      if (error) throw error;
      return { righe: data, campione: troncato };
    },
  });
  const recent = useMemo(() => sintesi?.righe ?? [], [sintesi]);

  // Il registro sta salvando? Senza la chiave di servizio /api/track risponde
  // ma non scrive niente: qui lo si dice, invece di mostrare zero visitatori.
  const { data: registro } = useQuery({
    queryKey: ['admin', 'registro-visite'],
    staleTime: 60_000,
    queryFn: async (): Promise<'acceso' | 'spento' | 'non_so'> => {
      try {
        const res = await fetch('/api/admin/registro-visite');
        // 503 = la chiave di servizio manca: è proprio il registro spento.
        if (res.status === 503) return 'spento';
        if (!res.ok) return 'non_so';
        const j = (await res.json()) as { data?: { acceso?: boolean } };
        return j.data?.acceso === false ? 'spento' : j.data?.acceso === true ? 'acceso' : 'non_so';
      } catch {
        return 'non_so';
      }
    },
  });
  const numeriNonLetti = sintesiCaduta;

  const summary = useMemo(() => {
    const realtime = recent.filter((r) => !r.is_bot);
    const now = Date.now();
    const fiveMin = now - 5 * 60_000;
    const onlineSet = new Set<string>();
    const uniqueVisitors = new Set<string>();
    const byCategory: Record<string, number> = {};
    const byDevice: Record<string, number> = {};
    let logins = 0;
    let loggedInViews = 0;
    let anonViews = 0;

    for (const r of realtime) {
      // Solo le righe scritte da un BROWSER contano come visitatore.
      //
      // Il difetto: la chiave del visitatore ricadeva su `r.id`, che è l'id
      // della riga — quindi ogni riga senza identificatore di browser diventava
      // «un visitatore in più». E le righe scritte dai trigger del database (un
      // ordine che cambia stato, un profilo aggiornato) non hanno anon_id né
      // sessione né indirizzo: erano tutte contate. «Visitatori 24h» e «Online
      // ora» crescevano col traffico interno della macchina, non con le persone.
      const visitorKey = r.anon_id || r.session_id || r.ip;
      if (!visitorKey) continue;
      if (new Date(r.created_at).getTime() >= fiveMin) onlineSet.add(visitorKey);
      uniqueVisitors.add(visitorKey);
      byCategory[r.category] = (byCategory[r.category] ?? 0) + 1;
      if (r.category === 'visitor' && r.event_type === 'page_view') {
        if (r.user_id) loggedInViews++; else anonViews++;
        if (r.device_type) byDevice[r.device_type] = (byDevice[r.device_type] ?? 0) + 1;
      }
      if (r.event_type === 'login') logins++;
    }

    const topPaths = Object.entries(
      realtime
        .filter((r) => r.path)
        .reduce<Record<string, number>>((acc, r) => {
          acc[r.path as string] = (acc[r.path as string] ?? 0) + 1;
          return acc;
        }, {}),
    ).sort((a, b) => b[1] - a[1]).slice(0, 6);

    const topIps = Object.entries(
      realtime
        .filter((r) => r.ip)
        .reduce<Record<string, number>>((acc, r) => {
          acc[r.ip as string] = (acc[r.ip as string] ?? 0) + 1;
          return acc;
        }, {}),
    ).sort((a, b) => b[1] - a[1]).slice(0, 6);

    return {
      online: onlineSet.size,
      uniqueVisitors: uniqueVisitors.size,
      logins,
      loggedInViews,
      anonViews,
      byCategory,
      byDevice,
      topPaths,
      topIps,
    };
  }, [recent]);

  // ---- Vista visitatori (raggruppa per anon_id/ip) ----------------------------
  const visitors = useMemo(() => {
    const map = new Map<string, {
      key: string; ip: string | null; device: string | null; browser: string | null;
      os: string | null; country: string | null; pages: number; first: string; last: string;
      loggedIn: boolean; userLabel: string | null;
    }>();
    for (const r of recent) {
      if (hideBots && r.is_bot) continue;
      const key = r.anon_id || r.ip || r.session_id || r.id;
      const existing = map.get(key);
      const label = userLabel(r.user);
      if (!existing) {
        map.set(key, {
          key, ip: r.ip, device: r.device_type, browser: r.browser, os: r.os,
          country: r.country, pages: r.event_type === 'page_view' ? 1 : 0,
          first: r.created_at, last: r.created_at,
          loggedIn: !!r.user_id, userLabel: label,
        });
      } else {
        if (r.event_type === 'page_view') existing.pages++;
        if (r.created_at < existing.first) existing.first = r.created_at;
        if (r.created_at > existing.last) existing.last = r.created_at;
        if (r.user_id) { existing.loggedIn = true; existing.userLabel = label ?? existing.userLabel; }
        existing.ip = existing.ip ?? r.ip;
        existing.device = existing.device ?? r.device_type;
      }
    }
    return Array.from(map.values()).sort((a, b) => (a.last > b.last ? -1 : 1)).slice(0, 100);
  }, [recent, hideBots]);

  const filteredRows = useMemo(() => {
    const s = search.trim().toLowerCase();
    if (!s) return rows;
    return rows.filter((r) =>
      (r.ip ?? '').toLowerCase().includes(s) ||
      (r.anon_id ?? '').toLowerCase().includes(s) ||
      (userLabel(r.user) ?? '').toLowerCase().includes(s) ||
      (r.summary ?? '').toLowerCase().includes(s) ||
      (r.path ?? '').toLowerCase().includes(s),
    );
  }, [rows, search]);

  // La ricerca filtra solo le righe lette: se la lettura ha toccato il tetto, ce ne possono essere di più vecchie.
  const ricercaTroncata = search.trim() !== '' && rows.length >= LIMITE_FEED;
  const avvisoTetto = `La ricerca ha guardato solo gli ultimi ${LIMITE_FEED} eventi: un evento più vecchio non compare qui.`;

  return (
    <div className="space-y-6 overflow-x-hidden">
      <AdminPageTitle
        eyebrow="Sistema"
        title="Attività"
        sub="Flusso live degli eventi del marketplace: visite (anche anonime), accessi, ordini, modifiche. Aggiornamento automatico ogni 15s."
      />

      {registro === 'spento' && (
        <div role="alert" className="rounded-xl border border-secondary-200 bg-secondary-50 px-4 py-3 text-sm text-secondary-800">
          <strong>Registro visite spento:</strong> le visite e gli accessi non vengono salvati (manca la chiave di servizio sul server). Gli zeri qui sotto non vogliono dire che non entra nessuno.
        </div>
      )}
      {(feedCaduto || sintesiCaduta) && (
        <div role="alert" className="rounded-xl border border-secondary-200 bg-secondary-50 px-4 py-3 text-sm text-secondary-800">
          <strong>Non sono riuscito a leggere</strong> il registro delle attività: i numeri e l&apos;elenco qui sotto non sono affidabili. Riprovo da solo fra pochi secondi.
        </div>
      )}

      {/* KPI in tempo reale */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <Kpi icon={Radio} label="Online ora" value={numeriNonLetti ? '—' : summary.online} color="olive" hint="ultimi 5 min" />
        <Kpi icon={Users} label="Visitatori 24h" value={numeriNonLetti ? '—' : summary.uniqueVisitors} color="primary" hint={sintesi?.campione ? `unici — campione: ultime ${recent.length} righe` : 'unici'} />
        <Kpi icon={LogIn} label="Accessi 24h" value={numeriNonLetti ? '—' : summary.logins} color="accent" />
        <Kpi icon={Globe} label="Viste anonime" value={numeriNonLetti ? '—' : summary.anonViews} color="primary" />
        <Kpi icon={Activity} label="Viste loggati" value={numeriNonLetti ? '—' : summary.loggedInViews} color="secondary" />
      </div>

      {/* Categorie (clic per filtrare) */}
      <div>
        <h2 className="font-bold text-ink-900 mb-2 text-sm">Categorie (ultime 24h)</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
          {Object.entries(CATEGORY_META).map(([key, meta]) => {
            const Icon = meta.icon;
            const active = category === key;
            return (
              <button
                key={key}
                onClick={() => { setCategory(active ? '' : key); setTab('feed'); }}
                className={`flex flex-col items-start gap-1 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                  active ? 'border-primary-400 bg-primary-50' : 'border-cream-300 bg-white hover:bg-cream-50'
                }`}
              >
                <Icon size={16} className={TONE[meta.color].icon} strokeWidth={2.2} aria-hidden />
                <span className="text-lg font-bold text-ink-900 leading-none">{summary.byCategory[key] ?? 0}</span>
                <span className="text-xs text-ink-500 truncate w-full">{meta.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Device + top liste */}
      <div className="grid md:grid-cols-3 gap-3">
        <Panel title="Dispositivi (viste 24h)">
          {Object.keys(summary.byDevice).length === 0 ? (
            <Empty />
          ) : (
            <ul className="space-y-1.5">
              {Object.entries(summary.byDevice).sort((a, b) => b[1] - a[1]).map(([d, n]) => {
                const Icon = DEVICE_ICON[d] ?? Monitor;
                return (
                  <li key={d} className="flex items-center justify-between text-sm gap-2">
                    <span className="inline-flex items-center gap-1.5 text-ink-700 capitalize min-w-0 truncate">
                      <Icon size={14} className="shrink-0" aria-hidden /> {d}
                    </span>
                    <span className="font-bold text-ink-900 shrink-0">{n}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
        <Panel title="Pagine più viste">
          {summary.topPaths.length === 0 ? <Empty /> : (
            <ul className="space-y-1.5">
              {summary.topPaths.map(([p, n]) => (
                <li key={p} className="flex items-center justify-between text-sm gap-2">
                  <span className="text-ink-700 truncate min-w-0">{p}</span>
                  <span className="font-bold text-ink-900 shrink-0">{n}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="IP più attivi">
          {summary.topIps.length === 0 ? <Empty /> : (
            <ul className="space-y-1.5">
              {summary.topIps.map(([ip, n]) => (
                <li key={ip} className="flex items-center justify-between text-sm gap-2">
                  <button onClick={() => { setSearch(ip); setTab('feed'); }} className="text-primary-700 hover:underline truncate min-w-0 font-mono text-xs text-left">{ip}</button>
                  <span className="font-bold text-ink-900 shrink-0">{n}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {/* Tabs + filtri */}
      <div className="flex items-center justify-between flex-wrap gap-3 border-b border-cream-200 pb-2">
        <div className="flex gap-1">
          {(['feed', 'visitors'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-3 py-1.5 rounded-lg text-sm font-semibold transition-colors ${
                tab === t ? 'bg-primary-600 text-white' : 'text-ink-600 hover:bg-cream-100'
              }`}
            >
              {t === 'feed' ? 'Feed eventi' : 'Visitatori'}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cerca IP, utente, pagina…"
            className="bg-cream-50 border border-cream-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-700 w-48"
          />
          <label className="inline-flex items-center gap-1.5 text-xs text-ink-600 cursor-pointer">
            <input type="checkbox" checked={hideBots} onChange={(e) => setHideBots(e.target.checked)} />
            Nascondi bot
          </label>
        </div>
      </div>

      {tab === 'feed' ? (
        isLoading ? (
          <div className="space-y-2">{[...Array(8)].map((_, i) => <div key={i} className="h-14 rounded-xl skeleton" />)}</div>
        ) : feedCaduto && rows.length === 0 ? (
          <div className="bg-white border border-cream-300 rounded-2xl p-12 text-center">
            <p className="text-ink-600 font-medium">Non sono riuscito a leggere gli eventi</p>
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="bg-white border border-cream-300 rounded-2xl p-f5 text-center">
            <Clock size={36} className="mx-auto text-ink-300 mb-3" />
            {search.trim() ? (
              <>
                <p className="text-ink-600 font-medium">Nessun evento trovato</p>
                {ricercaTroncata && <p className="text-sm text-ink-400 mt-1">{avvisoTetto}</p>}
              </>
            ) : (
              <>
                <p className="text-ink-600 font-medium">Nessun evento</p>
                <p className="text-sm text-ink-400 mt-1">Gli eventi compariranno qui in tempo reale.</p>
              </>
            )}
          </div>
        ) : (
          <>
            {ricercaTroncata && <p className="text-sm text-ink-400 mb-2">{avvisoTetto}</p>}
            <div className="bg-white border border-cream-300 rounded-2xl divide-y divide-cream-200 overflow-hidden">
              {filteredRows.map((r) => <FeedRow key={r.id} row={r} />)}
            </div>
          </>
        )
      ) : (
        <div className="bg-white border border-cream-300 rounded-2xl overflow-hidden">
          <div className="hidden md:grid grid-cols-12 gap-2 px-4 py-2 bg-cream-50 text-xs font-semibold text-ink-600">
            <span className="col-span-3">Visitatore</span>
            <span className="col-span-2">IP</span>
            <span className="col-span-2">Dispositivo</span>
            <span className="col-span-1 text-right">Pagine</span>
            <span className="col-span-2">Prima</span>
            <span className="col-span-2">Ultima</span>
          </div>
          <div className="divide-y divide-cream-200">
            {visitors.length === 0 ? <div className="p-8 text-center text-ink-500 text-sm">{sintesiCaduta ? 'Non sono riuscito a leggere i visitatori.' : 'Nessun visitatore.'}</div> :
              visitors.map((v) => (
                <div key={v.key} className="px-4 py-3 grid md:grid-cols-12 gap-1 md:gap-2 text-sm items-center hover:bg-cream-50">
                  <div className="md:col-span-3 min-w-0">
                    {v.loggedIn ? (
                      <span className="font-semibold text-ink-900 truncate flex items-center gap-1.5">
                        <User size={14} strokeWidth={2.2} className="shrink-0" aria-hidden />
                        {v.userLabel ?? 'Utente'}
                      </span>
                    ) : (
                      <span className="text-ink-500 truncate block">Anonimo · {v.key.slice(0, 8)}…</span>
                    )}
                  </div>
                  <div className="md:col-span-2 font-mono text-xs text-ink-600 truncate">{v.ip ?? '—'}</div>
                  <div className="md:col-span-2 text-ink-600 capitalize truncate">
                    {v.device ?? '—'}{v.browser ? ` · ${v.browser}` : ''}{v.country ? ` · ${v.country}` : ''}
                  </div>
                  <div className="md:col-span-1 md:text-right font-bold text-ink-900">{v.pages}</div>
                  <div className="md:col-span-2 text-xs text-ink-400">{formatDateTime(v.first)}</div>
                  <div className="md:col-span-2 text-xs text-ink-400">{formatDateTime(v.last)}</div>
                </div>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Kpi({ icon: Icon, label, value, color, hint }: { icon: typeof Eye; label: string; value: number | string; color: Tone; hint?: string }) {
  const t = TONE[color];
  return (
    <div className={`bg-white border-2 ${t.kpiBorder} rounded-xl p-4`}>
      <div className="flex items-center justify-between">
        <Icon size={18} className={t.icon} aria-hidden />
        {hint && <span className="text-2xs uppercase tracking-wide text-ink-400">{hint}</span>}
      </div>
      <p className="text-2xl font-bold text-ink-900 mt-1">{value}</p>
      <p className="text-xs text-ink-500">{label}</p>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-cream-300 rounded-xl p-4">
      <h3 className="text-xs font-bold text-ink-700 mb-2 uppercase tracking-wide">{title}</h3>
      {children}
    </div>
  );
}

function Empty() {
  return <p className="text-sm text-ink-400">Nessun dato.</p>;
}

function FeedRow({ row: r }: { row: EventRow }) {
  const meta = CATEGORY_META[r.category] ?? CATEGORY_META.system;
  const Icon = meta.icon;
  const DeviceIcon = r.device_type ? (DEVICE_ICON[r.device_type] ?? null) : null;
  const who = userLabel(r.user) ?? (r.anon_id ? `Anonimo ${r.anon_id.slice(0, 6)}…` : 'sistema');
  return (
    <div className="px-4 py-3 hover:bg-cream-50 transition-colors">
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <div className="min-w-0 flex items-start gap-2">
          <span className={`mt-0.5 inline-flex items-center justify-center w-6 h-6 rounded-lg ${TONE[meta.color].chip} shrink-0`}>
            <Icon size={13} className={TONE[meta.color].chipText} aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="font-semibold text-ink-900 text-sm break-words">{r.summary ?? r.event_type}</p>
            <p className="text-xs text-ink-500 flex items-center gap-1.5 flex-wrap break-all">
              <span className="font-medium">{who}</span>
              {r.is_bot && <span className="px-1.5 rounded bg-cream-200 text-ink-500">bot</span>}
              {r.ip && <span className="font-mono">{r.ip}</span>}
              {DeviceIcon && <span className="inline-flex items-center gap-0.5"><DeviceIcon size={11} />{r.browser ?? r.device_type}</span>}
              {r.country && <span>{r.country}</span>}
            </p>
          </div>
        </div>
        <span className="text-xs text-ink-400 shrink-0">{formatDateTime(r.created_at)}</span>
      </div>
      {r.metadata && Object.keys(r.metadata).length > 0 && (
        <details className="mt-1.5 ml-8">
          <summary className="text-xs text-ink-500 cursor-pointer hover:text-ink-700">Dettagli</summary>
          <pre className="mt-1 text-xs bg-cream-50 border border-cream-200 rounded p-2 overflow-x-auto">
            {JSON.stringify(r.metadata, null, 2)}
          </pre>
        </details>
      )}
    </div>
  );
}
