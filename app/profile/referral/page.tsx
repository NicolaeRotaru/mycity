'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Check, Clipboard, MessageCircle, Mail, Lightbulb, Trophy } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { toast } from 'sonner';
import { formatPrice } from '@/lib/format';
import { LoadingState } from '@/components/ui/LoadingState';
import { ErrorState } from '@/components/ui/ErrorState';
import { queryKeys } from '@/lib/queries/keys';
import { trackReferralSent } from '@/lib/analytics/events';
import { CLASSIFICA_INVITI_ACCESA, INVITI_E_PUNTI_ACCESI } from '@/lib/funzioni-al-lancio';

export default function ReferralPage() {
  const [copied, setCopied] = useState(false);
  // R10-009 — Se il telefono rifiuta la copia, lo diciamo e mostriamo il link da copiare a mano.
  const [copiaRifiutata, setCopiaRifiutata] = useState(false);

  const { data: profile, isLoading, isError: profiloNonLetto, refetch: rileggiProfilo } = useQuery({
    queryKey: queryKeys.referrals.mine,
    enabled: INVITI_E_PUNTI_ACCESI,
    queryFn: async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Non autenticato');
      // 5/11/2026 — L'errore veniva buttato: profile restava null e la rotellina girava per sempre.
      const { data, error } = await supabase
        .from('profiles')
        .select('referral_code, full_name')
        .eq('id', user.id)
        .single();
      if (error) throw error;
      return data;
    },
  });

  const { data: stats, isError: invitiNonLetti } = useQuery({
    queryKey: queryKeys.referrals.stats(profile?.referral_code ?? ''),
    enabled: !!profile?.referral_code,
    queryFn: async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return { total: 0, rewarded: 0, earned: 0 };
      // 5/11/2026 — Una lettura caduta mostrava «0 invitati» e «€0,00 guadagnati».
      const { data: referrals, error } = await supabase
        .from('referrals')
        .select('reward_amount, rewarded')
        .eq('referrer_id', user.id);
      if (error) throw error;
      const list = referrals ?? [];
      return {
        total: list.length,
        rewarded: list.filter((r) => r.rewarded).length,
        earned: list
          .filter((r) => r.rewarded)
          .reduce((s, r) => s + Number(r.reward_amount), 0),
      };
    },
  });

  // 31/10/2026 — Inviti e punti spenti al lancio (INVITI_E_PUNTI_ACCESI): niente link
  // da condividere che prometta €5 che oggi nessuno registra.
  if (!INVITI_E_PUNTI_ACCESI) {
    return (
      <div className="container mx-auto px-4 py-8 max-w-2xl space-y-4">
        <Link href="/profile" className="text-sm text-primary-700 hover:underline">← Profilo</Link>
        <h1 className="text-2xl font-bold text-ink-900">Invita un amico</h1>
        <p className="text-sm text-ink-600">Gli inviti non sono ancora attivi: al lancio non c&apos;è un premio per chi invita un amico. Quando lo accendiamo te lo diciamo qui.</p>
      </div>
    );
  }

  if (profiloNonLetto) {
    return (
      <ErrorState
        title="Non riusciamo a caricare i tuoi inviti"
        description="Controlla la connessione e riprova."
        onRetry={() => void rileggiProfilo()}
      />
    );
  }
  if (isLoading || !profile) return <LoadingState />;

  const baseUrl = typeof window !== 'undefined' ? window.location.origin : 'https://mycity.it';
  const inviteLink = `${baseUrl}/sign-up?ref=${profile.referral_code}`;
  // 3/9/2026 — QUI SI PROMETTEVA «ABBIAMO ENTRAMBI €5 DI SCONTO».
  //
  // Il codice fa un'altra cosa: alla prima consegna dell'ordine dell'invitato,
  // il credito va SOLO a chi ha invitato (migrazione 089). Per l'invitato non
  // esiste nessuno sconto legato all'invito — quello che riceve è il benvenuto
  // che spetta a chiunque si iscriva. Chi si fida di un amico e poi paga il
  // prezzo pieno si sente preso in giro, e l'amico fa la figura di chi ha
  // promesso una cosa falsa: è il canale del passaparola, qui una promessa non
  // mantenuta costa fiducia a due persone per volta.
  const shareText = `Iscriviti a MyCity Piacenza, il marketplace dei negozi locali. Usa il mio codice ${profile.referral_code}: appena ricevi il tuo primo ordine io ricevo 5 € di credito, e tu parti col benvenuto di MyCity.\n${inviteLink}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink);
    } catch {
      // Permesso negato o pagina non sicura: niente «Link copiato!», e il link resta a video.
      setCopiaRifiutata(true);
      toast.error('Non siamo riusciti a copiare il link: copialo a mano qui sotto.');
      return;
    }
    setCopiaRifiutata(false);
    // #224 — L'invito partito non si contava da nessuna parte: si vedevano gli
    // iscritti col codice, mai quanti inviti erano stati mandati. Senza il
    // numero di partenza il tasso di conversione dell'invito non esiste.
    void trackReferralSent('copy_link');
    setCopied(true);
    toast.success('Link copiato!');
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="container mx-auto px-4 py-8 max-w-2xl space-y-6">
      <div>
        <Link href="/profile" className="text-sm text-primary-700 hover:underline">← Profilo</Link>
        <h1 className="text-2xl font-bold text-ink-900 mt-1">Invita un amico, ricevi 5 € di credito</h1>
        <p className="text-sm text-ink-500">Condividi il tuo codice: quando il tuo amico riceve il suo primo ordine, tu ricevi 5 € di credito MyCity, da usare sugli ordini pagati alla consegna.</p>
        {/* 🟡-21: la pagina leaderboard era orfana (nessun link la raggiungeva). */}
        {/* Spenta al lancio (carta #209): niente link a una classifica non attiva. */}
        {CLASSIFICA_INVITI_ACCESA && (
        <Link
          href="/profile/referral/leaderboard"
          className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-primary-700 hover:underline"
        >
          <Trophy size={16} aria-hidden /> Classifica inviti
        </Link>
        )}
      </div>

      {/* CODICE */}
      <div className="bg-gradient-to-br from-primary-600 to-secondary-600 text-white rounded-2xl p-6 text-center">
        <p className="text-xs uppercase tracking-label text-white mb-2">Il tuo codice</p>
        {/* Stesso motivo del codice di consegna: niente terzo carattere fuori dal design system.
            Le cifre restano allineate con `tabular-nums`, il codice resta in Inter. */}
        <p className="font-sans tabular-nums text-4xl font-extrabold tracking-wider mb-4">{profile.referral_code}</p>
        <button
          onClick={copy}
          className="inline-flex items-center gap-2 bg-white text-primary-800 hover:bg-primary-50 px-6 py-2.5 rounded-lg font-bold"
        >
          {copied ? (
            <>
              <Check size={18} className="text-primary-800" aria-hidden />
              Copiato!
            </>
          ) : (
            <>
              <Clipboard size={18} className="text-primary-800" aria-hidden />
              Copia link invito
            </>
          )}
        </button>
        {copiaRifiutata && (
          <div role="alert" className="mt-4 rounded-lg bg-white p-3 text-left text-sm text-ink-900">
            <p className="font-semibold">Non siamo riusciti a copiare il link.</p>
            <p className="mt-1 text-ink-700">Tieni premuto sul link qui sotto, selezionalo e copialo a mano.</p>
            <input
              readOnly
              value={inviteLink}
              aria-label="Link di invito"
              onFocus={(e) => e.currentTarget.select()}
              className="mt-2 w-full rounded-md border border-cream-300 bg-cream-50 px-2 py-1.5 text-sm text-ink-900"
            />
          </div>
        )}
      </div>

      {/* SHARE */}
      <div className="bg-white border rounded-xl p-5 space-y-3">
        <h2 className="font-bold text-ink-900">Condividi</h2>
        <div className="grid grid-cols-2 gap-2">
          <a
            href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => void trackReferralSent('whatsapp')}
            className="inline-flex items-center justify-center gap-2 bg-olive-600 hover:bg-olive-700 text-white px-4 py-2.5 rounded-lg font-semibold text-sm text-center"
          >
            <MessageCircle size={16} className="text-white" aria-hidden />
            WhatsApp
          </a>
          <a
            href={`mailto:?subject=${encodeURIComponent('Iscriviti a MyCity Piacenza')}&body=${encodeURIComponent(shareText)}`}
            onClick={() => void trackReferralSent('email')}
            className="inline-flex items-center justify-center gap-2 bg-ink-700 hover:bg-ink-800 text-white px-4 py-2.5 rounded-lg font-semibold text-sm text-center"
          >
            <Mail size={16} className="text-white" aria-hidden />
            Email
          </a>
        </div>
      </div>

      {/* STATS */}
      {invitiNonLetti ? (
        <p role="alert" className="bg-white border rounded-xl p-4 text-center text-sm text-ink-700">
          Non riusciamo a leggere i tuoi inviti in questo momento: ricarica la pagina fra poco.
        </p>
      ) : (
      <div className="grid grid-cols-3 gap-3">
        <div className="bg-white border rounded-xl p-4 text-center">
          <p className="text-3xl font-bold font-serif text-primary-700">{stats?.total ?? 0}</p>
          <p className="text-xs text-ink-500 uppercase tracking-wide mt-1">Invitati</p>
        </div>
        <div className="bg-white border rounded-xl p-4 text-center">
          <p className="text-3xl font-bold font-serif text-accent-600">{stats?.rewarded ?? 0}</p>
          <p className="text-xs text-ink-500 uppercase tracking-wide mt-1">Confermati</p>
        </div>
        <div className="bg-white border rounded-xl p-4 text-center">
          <p className="text-2xl font-bold font-serif text-olive-600">{formatPrice(stats?.earned ?? 0)}</p>
          <p className="text-xs text-ink-500 uppercase tracking-wide mt-1">Guadagnati</p>
        </div>
      </div>
      )}

      <div className="bg-accent-50 border border-accent-200 rounded-xl p-4 text-sm text-accent-900 flex items-start gap-2">
        <Lightbulb size={18} className="text-accent-500 shrink-0 mt-0.5" aria-hidden />
        <span><strong>Come funziona</strong>: il tuo amico si iscrive col tuo codice → riceve il suo primo ordine → tu ricevi 5 € di credito MyCity, spendibile sugli ordini pagati alla consegna.</span>
      </div>
    </div>
  );
}
