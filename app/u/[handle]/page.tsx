import * as React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import caricatoreFotoRemote from '@/lib/image-loader';
import { notFound } from 'next/navigation';
import { logger } from '@/lib/logger';
import { handleEsatto, handleValido } from './handle';
import { getAdminSupabase } from '@/lib/supabase/server';
import { Trophy, Sparkles, MapPin } from 'lucide-react';

/**
 * 28/11/2026 (onda3 R15-002) — NESSUNA COPIA DICHIARATA CHE IL SITO NON USA.
 *
 * Qui c'era `revalidate = 300`, ma `dynamic = 'force-dynamic'` in app/layout.tsx (la parola d'ordine
 * degli script) costruisce ogni pagina a ogni visita: la copia di cinque minuti non è mai esistita, e chi
 * leggeva il codice ci credeva. Il giorno in cui quella riga venisse tolta, chi spegne il profilo
 * pubblico resterebbe visibile fino a cinque minuti. Zero dice il vero oggi e regge domani, come
 * prodotto, categoria, vetrina e pagine su misura (R04-013, R10-004).
 */
export const revalidate = 0;

type Profile = {
  id: string;
  public_handle: string | null;
  public_bio: string | null;
  public_avatar_url: string | null;
  full_name: string | null;
};

/**
 * 27/8/2026 (R010) — le variabili di Supabase si leggevano qui a mano, e se mancavano si tornava
 * `null` senza dirlo: il profilo pubblico di una persona vera spariva come se non esistesse.
 * `creaClientAnonimo()` si ferma e dice quali variabili mancano.
 *
 * 18/10/2026 — Il profilo si legge col client di servizio, qui sul server. Prima lo leggeva il
 * client pubblico, grazie alla regola «chi ha il profilo pubblico si legge da tutti» che le
 * migrazioni 110 e 161 tolgono: dopo, ogni /u/… avrebbe risposto «pagina non trovata», anche per
 * chi il profilo l'ha attivato. Il client di servizio non guarda le regole, quindi i due limiti
 * stanno qui e non vanno mai tolti: SOLO le colonne che la pagina mostra, e SOLO se la persona ha
 * acceso il profilo pubblico (`public_profile_enabled = true`).
 */
/**
 * 5/11/2026 — Qualunque guasto (database fermo, chiave mancante, due righe) diventava «la
 * persona non esiste», senza una riga nei registri. Adesso un guasto si scrive e si lancia
 * (pagina d'errore con «Riprova»); «non trovato» solo quando la lettura riesce e non c'è niente.
 */
/**
 * 21/11/2026 (R10-016) — `generateMetadata` e la pagina chiedevano lo stesso profilo due volte a
 * ogni visita, due letture vere col client di servizio. Con `cache()` di React (c'è nei componenti
 * del server, dove Next usa il suo React) la stessa richiesta lo legge una volta sola. Dove `cache`
 * non c'è (le prove, col React 18 del progetto) si legge e basta, come prima.
 */
type Memorizzatore = <F extends (...argomenti: never[]) => unknown>(f: F) => F;
const cacheDiReact = (React as unknown as { cache?: Memorizzatore }).cache;
const unaVoltaPerRichiesta: Memorizzatore = (f) => (typeof cacheDiReact === 'function' ? cacheDiReact(f) : f);

const fetchProfileByHandle = unaVoltaPerRichiesta(leggiProfiloPerHandle);

async function leggiProfiloPerHandle(handle: string) {
  if (!handleValido(handle)) return null;
  let supabase;
  try {
    supabase = getAdminSupabase();
  } catch (e) {
    logger.error('[profilo-pubblico] client di servizio non disponibile', { errore: e instanceof Error ? e.message : 'errore' });
    throw e;
  }
  const { data, error } = await supabase
    .from('profiles')
    .select('id, public_handle, public_bio, public_avatar_url, full_name')
    .ilike('public_handle', handleEsatto(handle))
    .eq('public_profile_enabled', true)
    .maybeSingle();
  if (error) {
    logger.error('[profilo-pubblico] lettura del profilo non riuscita', { message: error.message });
    throw new Error('Profilo pubblico non leggibile');
  }
  return data as Profile | null;
}

/**
 * 5/11/2026 — Si leggevano col client pubblico, ma l'unica regola su user_achievements lascia
 * leggere solo i propri: chi guardava il profilo di un altro vedeva sempre zero. Si leggono qui
 * sul server col client di servizio, e solo per chi ha acceso il profilo pubblico (la pagina li
 * chiede solo dopo averlo trovato con `public_profile_enabled = true`).
 */
async function fetchAchievements(userId: string) {
  try {
    const supabase = getAdminSupabase();
    const { data } = await supabase
      .from('user_achievements')
      .select('achievement_id, unlocked_at, achievement:achievements!user_achievements_achievement_id_fkey ( title, icon, tier )')
      .eq('user_id', userId)
      .order('unlocked_at', { ascending: false })
      .limit(12);
    type UserAchievementRow = {
      achievement_id: string;
      unlocked_at: string;
      achievement: { title: string; icon: string | null; tier: string | null } | null;
    };
    return (data ?? []) as unknown as UserAchievementRow[];
  } catch {
    return [];
  }
}

export async function generateMetadata(props: { params: Promise<{ handle: string }> }) {
  const params = await props.params;
  const profile = await fetchProfileByHandle(params.handle);
  // R21-007 — canonical nullo, come prodotto, negozio e categoria: senza, «non trovato» ereditava quello
  // della home, e noindex più canonical alla home sono due segnali in contraddizione.
  if (!profile) return { title: 'Profilo non trovato · MyCity', robots: { index: false }, alternates: { canonical: null } };
  const name = profile.full_name?.split(' ')[0] ?? profile.public_handle;
  // 11/12/2026 — Il profilo si legge senza maiuscole: /u/MarioRossi e /u/mariorossi aprivano la stessa
  // pagina senza dire quale fosse quella vera. L'indirizzo ufficiale usa l'handle come è salvato.
  const indirizzo = `/u/${profile.public_handle ?? params.handle}`;
  return {
    title: `@${profile.public_handle} · ${name} · MyCity`,
    description: profile.public_bio?.slice(0, 160) ?? `Il profilo pubblico di ${name} su MyCity Piacenza.`,
    openGraph: {
      title: `${name} su MyCity`,
      description: profile.public_bio ?? undefined,
      images: profile.public_avatar_url ? [profile.public_avatar_url] : undefined,
      url: indirizzo,
    },
    alternates: { canonical: indirizzo },
  };
}

export default async function PublicProfilePage(props: { params: Promise<{ handle: string }> }) {
  const params = await props.params;
  const profile = await fetchProfileByHandle(params.handle);
  if (!profile) notFound();
  const achievements = await fetchAchievements(profile.id);

  return (
    <div className="container mx-auto px-4 sm:px-6 py-8 max-w-2xl space-y-6">
      {/* Hero profilo */}
      <div className="bg-gradient-to-br from-primary-700 to-secondary-700 text-white rounded-2xl p-8 shadow-warm-lg text-center">
        <div className="w-24 h-24 mx-auto rounded-full bg-white/20 ring-4 ring-white/30 overflow-hidden flex items-center justify-center text-3xl font-serif font-bold mb-3">
          {profile.public_avatar_url ? (
            <Image src={profile.public_avatar_url} alt={profile.public_handle ?? ''} width={96} height={96} loader={caricatoreFotoRemote} className="object-cover" />
          ) : (
            (profile.full_name ?? profile.public_handle ?? '?')[0]?.toUpperCase()
          )}
        </div>
        <h1 className="text-2xl font-serif font-bold">@{profile.public_handle}</h1>
        {profile.full_name && <p className="text-sm opacity-90 mt-1">{profile.full_name}</p>}
        {profile.public_bio && (
          <p className="text-sm opacity-95 mt-3 italic max-w-md mx-auto">&laquo;{profile.public_bio}&raquo;</p>
        )}
        <div className="inline-flex items-center gap-1.5 text-xs bg-white/15 rounded-full px-3 py-1 mt-4">
          <MapPin size={12} />
          {/* 5/11/2026 — Diceva «Buyer», in inglese e anche sul profilo di un negoziante. */}
          Su MyCity Piacenza
        </div>
      </div>

      {/* Achievement showcase */}
      <section>
        <h2 className="font-serif font-bold text-lg text-ink-900 mb-3 flex items-center gap-2">
          <Trophy size={20} className="text-accent-600" />
          Achievement sbloccati ({achievements.length})
        </h2>
        {achievements.length === 0 ? (
          <div className="bg-white border border-cream-300 rounded-2xl p-8 text-center">
            <Sparkles size={28} className="mx-auto text-ink-300 mb-2" />
            <p className="text-sm text-ink-500">Nessun achievement ancora</p>
          </div>
        ) : (
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
            {achievements.map((a, i) => (
              <div key={i} className="bg-white border border-cream-300 rounded-xl p-3 text-center">
                <div className="text-3xl mb-1 flex items-center justify-center">{a.achievement?.icon ?? <Trophy size={28} strokeWidth={2.2} className="text-accent-600" aria-hidden />}</div>
                <p className="text-xs font-semibold text-ink-700 leading-tight">{a.achievement?.title}</p>
                <p className="text-2xs text-ink-400 uppercase tracking-label mt-1">{a.achievement?.tier}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Footer CTA */}
      <div className="bg-cream-100 border border-cream-300 rounded-2xl p-5 text-center text-sm text-ink-600">
        <p>Vuoi un profilo pubblico come questo?</p>
        <Link href="/profile/settings" className="inline-block mt-2 text-primary-700 hover:underline font-semibold">
          Attiva profilo pubblico →
        </Link>
      </div>
    </div>
  );
}
