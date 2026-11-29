'use client';

import PushNotificationOptIn from '@/components/PushNotificationOptIn';
import CambiaAccount from '@/components/account/CambiaAccount';
import InterruttoreNotturno from '@/components/account/InterruttoreNotturno';
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase/client';
import { esciEVaiAllAccesso } from '@/lib/auth/uscita';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { LoadingState } from '@/components/ui/LoadingState';
import { ErrorState } from '@/components/ui/ErrorState';
import { friendlyError } from '@/lib/errors';
import { queryKeys, invalidaProfiloDiChiEntrato } from '@/lib/queries/keys';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/Field';
import { giornoPiacenza } from '@/lib/tempo-piacenza';
import { identitaCambiataDopoLApprovazione } from '@/lib/kyc/esame-del-documento';
import Link from 'next/link';
import {
  Bike, Car, MapPin, ChevronRight, Star, Clock, FileText, HelpCircle, Package,
  Banknote, IdCard, ShieldCheck, FileCheck, CircleCheck, CircleAlert, LogOut,
  type LucideIcon,
} from 'lucide-react';

const VEHICLE_LABELS: Record<string, string> = { BIKE: 'Bici', EBIKE: 'E-bike', SCOOTER: 'Scooter', CAR: 'Auto' };

const SETTINGS_LINKS: { href: string; Icon: LucideIcon; label: string }[] = [
  { href: '/rider/reviews', Icon: Star, label: 'Le mie recensioni' },
  { href: '/rider/history', Icon: Package, label: 'Storico consegne' },
  { href: '/rider/availability', Icon: Clock, label: 'Turni' },
  { href: '/rider/earnings', Icon: Banknote, label: 'Guadagni e compensi' },
  { href: '/rider/onboarding', Icon: FileText, label: 'Documenti e verifica' },
  { href: '/rider/help', Icon: HelpCircle, label: 'Aiuto' },
];

/**
 * R16-004 / R16-005 — Etichette dei documenti del fattorino.
 *  - respinto o sospeso: la riga lo dice, non «in attesa di verifica» (nessuno sta esaminando niente);
 *  - HACCP caricato: resta «in verifica» anche da approvato, perché nessuna colonna dice che l'hanno guardato.
 */
type StatoDocumento = 'ok' | 'review' | 'missing' | 'blocked';

type EsitoDocumento = { sub: string; status: StatoDocumento };

type StatoAccountFattorino = 'approvato' | 'in_attesa' | 'respinto' | 'sospeso';

function statoAccountFattorino(
  approvalStatus: string | null | undefined,
  isApproved: boolean | null | undefined,
): StatoAccountFattorino {
  if (approvalStatus === 'rejected') return 'respinto';
  if (approvalStatus === 'suspended') return 'sospeso';
  if (isApproved === true) return 'approvato';
  return 'in_attesa';
}

const FERMO: Record<'respinto' | 'sospeso', string> = {
  respinto: 'Caricato · Richiesta respinta',
  sospeso: 'Caricato · Account sospeso',
};

/**
 * Documento d'identità: «Verificato» se l'account è stato approvato DOPO il caricamento.
 * R08-003 (onda 3) — Un documento cambiato dopo l'approvazione nessuno l'ha guardato: resta
 * «In attesa di verifica» (lib/kyc/esame-del-documento.ts).
 */
function esitoDocumentoIdentita(
  caricato: boolean,
  account: StatoAccountFattorino,
  cambiatoDopoLApprovazione: boolean,
): EsitoDocumento {
  if (!caricato) return { sub: 'Da caricare', status: 'missing' };
  if (account === 'respinto' || account === 'sospeso') return { sub: FERMO[account], status: 'blocked' };
  if (account === 'approvato' && !cambiatoDopoLApprovazione) return { sub: 'Verificato', status: 'ok' };
  return { sub: 'Caricato · In attesa di verifica', status: 'review' };
}

/** Attestato HACCP senza scadenza scritta: caricato resta «in verifica», mai «ok» da solo. */
function esitoAttestatoHaccp(caricato: boolean, account: StatoAccountFattorino): EsitoDocumento | null {
  if (!caricato) return null;
  if (account === 'respinto' || account === 'sospeso') return { sub: FERMO[account], status: 'blocked' };
  return { sub: 'Caricato · In attesa di verifica', status: 'review' };
}

export default function RiderProfilePage() {
  const qc = useQueryClient();
  const router = useRouter();
  const tStates = useTranslations('states');
  const tActions = useTranslations('actions');

  // 5/11/2026 — Con la lettura caduta i documenti risultavano tutti «Mancante»: si dice l'errore.
  const { data: profile, isLoading, isError, refetch } = useQuery({
    queryKey: queryKeys.rider.profile,
    queryFn: async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Non autenticato');
      const { data, error } = await supabase
        .from('profiles')
        .select('id, full_name, phone, is_approved, approval_status, approved_at, rider_vehicle_type, rider_vehicle_plate, rider_zones, rider_haccp_expires_on, rider_license_expires_on, rider_insurance_expires_on, kyc_id_doc_front_url, kyc_id_doc_back_url, kyc_selfie_url, rider_haccp_url')
        .eq('id', user.id)
        .single();
      if (error) throw error;
      return { ...data, email: user.email ?? '' };
    },
  });

  // Hero stats: media rating + consegne completate (come la testata della home rider).
  // Se non disponibili (rider nuovo / dati assenti) si ricade sull'email.
  const { data: heroStats } = useQuery({
    queryKey: ['rider', 'profile-hero-stats'],
    staleTime: 60_000,
    queryFn: async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return { avg: 0, ratingCount: 0, deliveries: 0 };
      const [reviewsRes, deliveriesRes] = await Promise.all([
        supabase.from('rider_reviews').select('rating').eq('rider_id', user.id),
        // 5/11/2026 — Dalla vista dello storico: `orders` tiene le consegne fatte solo 7 giorni.
        supabase.from('rider_consegne_storico').select('id', { count: 'exact', head: true }),
      ]);
      const ratings = (reviewsRes.data ?? []) as { rating: number }[];
      const avg = ratings.length > 0
        ? ratings.reduce((s, r) => s + Number(r.rating), 0) / ratings.length
        : 0;
      return { avg, ratingCount: ratings.length, deliveries: deliveriesRes.count ?? 0 };
    },
  });

  // 12/11/2026 (R03-017) — `null` = campo non toccato. I campi a video partono dal profilo
  // (defaultValue), ma gli stati partivano da '' e il salvataggio li scriveva sempre tutti e due:
  // chi correggeva il telefono cancellava il nome (e viceversa), e «Salva» senza toccare niente
  // li svuotava entrambi. Ora si scrive solo quello che è cambiato, e il nome non resta vuoto.
  const [fullName, setFullName] = useState<string | null>(null);
  const [phone, setPhone] = useState<string | null>(null);

  const update = useMutation({
    mutationFn: async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Non autenticato');
      const patch: { full_name?: string; phone?: string } = {};
      if (fullName !== null && fullName.trim() !== (profile?.full_name ?? '')) patch.full_name = fullName.trim();
      if (phone !== null && phone.trim() !== (profile?.phone ?? '')) patch.phone = phone.trim();
      if (patch.full_name === '') throw new Error('Il nome e cognome non può restare vuoto.');
      if (Object.keys(patch).length === 0) return false;
      const { error } = await supabase
        .from('profiles')
        .update(patch)
        .eq('id', user.id);
      if (error) throw error;
      return true;
    },
    onSuccess: (cambiato) => {
      if (!cambiato) {
        toast.info('Nessuna modifica da salvare');
        return;
      }
      qc.invalidateQueries({ queryKey: queryKeys.rider.profile });
      invalidaProfiloDiChiEntrato(qc);
      toast.success('Profilo aggiornato');
    },
    onError: (err: unknown) => toast.error(friendlyError(err)),
  });

  const handleSignOut = async () => {
    await esciEVaiAllAccesso(router);
  };

  if (isLoading) return <LoadingState />;
  if (isError) {
    return (
      <div className="px-4 py-10">
        <ErrorState
          title="Non riesco a leggere il tuo profilo"
          description="Sembra un problema di collegamento: i tuoi dati non sono spariti. Riprova."
          retry={() => { void refetch(); }}
        />
      </div>
    );
  }

  // Dati mezzo/zona/compliance (cast difensivo: indipendente dalla completezza dei tipi DB generati).
  const p = profile as Record<string, unknown> | undefined;
  const vehicleType = (p?.rider_vehicle_type as string | null) ?? null;
  const vehiclePlate = (p?.rider_vehicle_plate as string | null) ?? null;
  const riderZones = (p?.rider_zones as string[] | null) ?? [];
  const haccpExpires = (p?.rider_haccp_expires_on as string | null) ?? null;
  const licenseExpires = (p?.rider_license_expires_on as string | null) ?? null;
  const insuranceExpires = (p?.rider_insurance_expires_on as string | null) ?? null;
  const idUploaded = !!(p?.kyc_id_doc_front_url as string | null);
  // 13/11/2026 (R19-005) — La scadenza dell'HACCP non la scrive nessuno (non è
  // nel modulo né fra le colonne modificabili, migrazione 119): l'attestato
  // caricato si riconosce dal file, non dalla data.
  const haccpUploaded = !!(p?.rider_haccp_url as string | null);
  const vehicleLabel = vehicleType ? (VEHICLE_LABELS[vehicleType] ?? vehicleType) : 'Non specificato';
  const VehicleIcon = vehicleType === 'CAR' ? Car : Bike;

  const fullNameStr = String(profile?.full_name || profile?.email || 'Rider');
  const initials = fullNameStr.trim().split(/\s+/).map((w: string) => w[0] ?? '').slice(0, 2).join('').toUpperCase() || 'R';

  // Compliance / documenti: stato calcolato dalle scadenze reali.
  const fmtDate = (d: string | null) => (d ? new Date(d).toLocaleDateString('it-IT') : null);
  /**
   * 12/11/2026 (R03-018) — UN DOCUMENTO SCADUTO E' «SCADUTO», NON «IN SCADENZA».
   * «In scadenza» valeva per tutto quello che scadeva entro 60 giorni, comprese le date già
   * passate: la polizza scaduta il 31/10 diceva «Scade 31/10/2026 · In scadenza» in giallo. Ora
   * una data passata (giorno di Piacenza) è «Scaduto» in rosso, e il fattorino legge che non può
   * prendere consegne finché non carica il documento nuovo (il database lo ferma: migrazione 270).
   * E il documento d'identità appena caricato non è «Verificato» finché l'esame non è fatto.
   */
  const oggi = giornoPiacenza();
  const scaduto = (d: string | null) => !!d && d.slice(0, 10) < oggi;
  const soon = (d: string | null) => !!d && (new Date(d).getTime() - Date.now()) < 60 * 86400000; // <60gg
  // 'review': caricato, nessuno l'ha ancora esaminato (R19-005: prima diceva «In scadenza»).
  type DocStatus = 'ok' | 'soon' | 'expired' | 'missing' | 'review' | 'blocked';
  const statoDellaScadenza = (d: string | null): DocStatus => (!d ? 'missing' : scaduto(d) ? 'expired' : soon(d) ? 'soon' : 'ok');
  // Solo patente e polizza fermano le consegne (migrazione 270); l'HACCP è facoltativo.
  const testoDellaScadenza = (d: string, ferma = true) =>
    scaduto(d) ? `Scaduta il ${fmtDate(d)}${ferma ? ' · non puoi prendere consegne' : ''}` : `Scade ${fmtDate(d)}`;
  const account = statoAccountFattorino(p?.approval_status as string | null, p?.is_approved as boolean | null);
  // R08-003 — Fronte, retro e selfie: se uno è cambiato dopo l'approvazione, il documento è da rivedere.
  const identitaCambiata = identitaCambiataDopoLApprovazione(
    [p?.kyc_id_doc_front_url as string | null, p?.kyc_id_doc_back_url as string | null, p?.kyc_selfie_url as string | null],
    p?.approved_at as string | null,
  );
  const esitoIdentita = esitoDocumentoIdentita(idUploaded, account, identitaCambiata);
  const esitoHaccp = esitoAttestatoHaccp(haccpUploaded, account);
  // In bici patente e polizza non servono (lib/admin/regole-approvazione.ts): niente «Mancante» rosso.
  const inBici = vehicleType === 'BIKE' || vehicleType === 'EBIKE';
  const docs: { Icon: LucideIcon; label: string; sub: string; status: DocStatus }[] = [
    {
      Icon: IdCard, label: 'Patente di guida',
      sub: licenseExpires ? testoDellaScadenza(licenseExpires) : inBici ? 'Non serve in bici' : 'Da caricare',
      status: !licenseExpires && inBici ? 'ok' : statoDellaScadenza(licenseExpires),
    },
    {
      Icon: ShieldCheck, label: 'Assicurazione RC',
      sub: insuranceExpires ? testoDellaScadenza(insuranceExpires) : inBici ? 'Non obbligatoria in bici per ora' : 'Da caricare',
      status: !insuranceExpires && inBici ? 'ok' : statoDellaScadenza(insuranceExpires),
    },
    {
      Icon: FileCheck, label: 'Documento identità',
      sub: esitoIdentita.sub,
      status: esitoIdentita.status,
    },
    {
      Icon: ShieldCheck, label: 'Attestato HACCP',
      sub: haccpExpires
        ? testoDellaScadenza(haccpExpires, false)
        : esitoHaccp ? esitoHaccp.sub : 'Facoltativo (food)',
      status: haccpExpires || !esitoHaccp ? statoDellaScadenza(haccpExpires) : esitoHaccp.status,
    },
  ];
  const STATUS_META: Record<DocStatus, { bg: string; text: string; label: string; Icon: LucideIcon }> = {
    ok:      { bg: 'bg-olive-50',     text: 'text-olive-700',     label: 'OK',          Icon: CircleCheck },
    soon:    { bg: 'bg-accent-50',    text: 'text-accent-700',    label: 'In scadenza', Icon: Clock },
    expired: { bg: 'bg-secondary-50', text: 'text-secondary-700', label: 'Scaduto',     Icon: CircleAlert },
    missing: { bg: 'bg-secondary-50', text: 'text-secondary-600', label: 'Mancante',    Icon: CircleAlert },
    review:  { bg: 'bg-accent-50',    text: 'text-accent-700',    label: 'In verifica', Icon: Clock },
    blocked: { bg: 'bg-secondary-50', text: 'text-secondary-700', label: 'Non attivo',  Icon: CircleAlert },
  };

  return (
    <div className="pb-5">
      {/* Hero avatar con gradiente brand */}
      <div className="bg-gradient-to-br from-primary-700 to-secondary-700 px-5 py-6 text-center text-white">
        <span className="inline-flex h-[72px] w-[72px] items-center justify-center rounded-full border-[3px] border-white/30 bg-white/[0.18] text-[26px] font-extrabold">
          {initials}
        </span>
        <p className="mt-3 font-serif text-[22px] font-extrabold">{fullNameStr}</p>
        {heroStats && (heroStats.ratingCount > 0 || heroStats.deliveries > 0) ? (
          <p className="mt-0.5 inline-flex items-center gap-1.5 text-[13px] text-white/85">
            <Star size={14} className="text-accent-300" fill="currentColor" aria-hidden />
            {heroStats.ratingCount > 0 ? heroStats.avg.toFixed(1).replace('.', ',') : '—'}
            {' · '}
            {heroStats.deliveries} {heroStats.deliveries === 1 ? 'consegna' : 'consegne'}
          </p>
        ) : (
          <p className="mt-0.5 text-[13px] text-white/85">{profile?.email}</p>
        )}
      </div>

      {/* Mezzo + zona */}
      <div className="grid grid-cols-2 gap-2.5 p-4">
        <div className="rounded-lg border border-cream-300 bg-surface-0 p-3.5">
          <VehicleIcon size={18} className="text-primary-600" aria-hidden />
          <p className="mt-2 text-[11px] font-bold uppercase tracking-label text-ink-400">Veicolo</p>
          <p className="mt-0.5 text-sm font-semibold text-ink-900">{vehicleLabel}</p>
          {vehiclePlate && <p className="text-[11px] text-ink-500">Targa {vehiclePlate}</p>}
        </div>
        <div className="rounded-lg border border-cream-300 bg-surface-0 p-3.5">
          <MapPin size={18} className="text-primary-600" aria-hidden />
          <p className="mt-2 text-[11px] font-bold uppercase tracking-label text-ink-400">Zone base</p>
          <p className="mt-0.5 text-sm font-semibold text-ink-900">{riderZones.length > 0 ? riderZones.join(' · ') : 'Tutta la città'}</p>
        </div>
      </div>

      {/* 5/11/2026 (S08) — Le notifiche sul telefono si accendevano solo dalle impostazioni del
          cliente, che dal pannello del fattorino non si raggiungono. */}
      <div className="px-4 pb-4">
        <div className="flex items-start justify-between gap-4 rounded-xl border border-cream-300 bg-surface-0 p-4">
          <div>
            <p className="text-sm font-semibold text-ink-900">Notifiche sul telefono</p>
            <p className="text-xs text-ink-500">Un avviso quando c&apos;è una consegna per te, anche a schermo bloccato.</p>
          </div>
          <PushNotificationOptIn />
        </div>
      </div>

      {/* Dati personali (form esistente) */}
      <div className="px-4 pb-4">
        <p className="mb-2.5 text-[13px] font-bold uppercase tracking-label text-ink-700">Dati personali</p>
        <div className="space-y-4 rounded-xl border border-cream-300 bg-surface-0 p-4">
          <Input
            label="Nome e cognome"
            type="text"
            defaultValue={profile?.full_name ?? ''}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Mario Rossi"
          />
          <Input
            label="Telefono"
            type="tel"
            defaultValue={profile?.phone ?? ''}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="3331234567"
            inputMode="tel"
          />
          <button
            onClick={() => update.mutate()}
            disabled={update.isPending}
            className="w-full rounded-lg bg-primary-700 px-6 py-2.5 font-semibold text-white hover:bg-primary-800 disabled:opacity-50"
          >
            {update.isPending ? tStates('saving') : tActions('save')}
          </button>
        </div>
      </div>

      {/* Documenti & compliance */}
      <div className="px-4 pb-4">
        <p className="mb-2.5 text-[13px] font-bold uppercase tracking-label text-ink-700">Documenti & compliance</p>
        <div className="flex flex-col gap-2">
          {docs.map((d) => {
            const meta = STATUS_META[d.status];
            const StatusIcon = meta.Icon;
            return (
              <div key={d.label} className="flex items-center gap-3 rounded-lg border border-cream-300 bg-surface-0 px-3.5 py-3">
                <span className={`inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full ${meta.bg}`}>
                  <d.Icon size={18} className={meta.text} aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-ink-900">{d.label}</p>
                  <p className="text-xs text-ink-500">{d.sub}</p>
                </div>
                {d.status === 'missing' || d.status === 'expired' ? (
                  <Link
                    href="/rider/onboarding"
                    className={`shrink-0 rounded-full px-3 py-[7px] text-xs font-bold text-white ${d.status === 'missing' || d.status === 'expired' ? 'bg-secondary-600 hover:bg-secondary-700' : ''}`}
                  >
                    Carica
                  </Link>
                ) : (
                  <span className={`inline-flex shrink-0 items-center gap-1 text-xs font-bold ${meta.text}`}>
                    <StatusIcon size={14} aria-hidden /> {meta.label}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Scorciatoie + logout */}
      <div className="px-4">
        <div className="flex flex-col">
          {SETTINGS_LINKS.map(({ href, Icon, label }) => (
            <Link
              key={href}
              href={href}
              className="flex items-center gap-3 border-b border-cream-200 px-1 py-3.5 text-[15px] text-ink-800 hover:bg-cream-50"
            >
              <Icon size={19} className="shrink-0 text-ink-500" aria-hidden />
              <span className="flex-1">{label}</span>
              <ChevronRight size={17} className="shrink-0 text-ink-300" aria-hidden />
            </Link>
          ))}
          {/* 25/11/2026 — Più account, senza uscire (Nicola). */}
          <CambiaAccount />
          {/* 29/11/2026 — Il buio, su richiesta (Nicola): lib/design/tema-notturno.ts. */}
          <InterruttoreNotturno />
          <button
            type="button"
            onClick={handleSignOut}
            className="flex items-center gap-3 px-1 py-3.5 text-left text-[15px] font-medium text-secondary-600 hover:bg-secondary-50"
          >
            <LogOut size={19} className="shrink-0" aria-hidden />
            <span className="flex-1">Esci</span>
          </button>
        </div>
      </div>
    </div>
  );
}
