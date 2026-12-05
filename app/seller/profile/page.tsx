'use client';

import { QUANDO_SI_PUO_LA_VELOCE, VELOCE_IN_MINUTI } from '@/lib/promessa-consegna';
import { useState } from 'react';
import Link from 'next/link';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Zap, Palette, CheckCircle2, Clock, EyeOff } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { toast } from 'sonner';
import { LoadingState } from '@/components/ui/LoadingState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Card } from '@/components/ui/Card';
import { vistaDaQuery } from '@/lib/vista-query';
import { friendlyError } from '@/lib/errors';
import { queryKeys, invalidaProfiloDiChiEntrato } from '@/lib/queries/keys';
import type { StoreHours } from '@/lib/store-hours';
import VendorForm, { type VendorFormData } from '@/components/VendorForm';
import GestisciAbbonamento from '@/components/seller/GestisciAbbonamento';
import PianoNelProfilo from '@/components/seller/PianoNelProfilo';
import PushNotificationOptIn from '@/components/PushNotificationOptIn';
import DatiPerIBonifici from '@/components/seller/DatiPerIBonifici';
import DatiDelTitolare from '@/components/seller/DatiDelTitolare';
import CanaliDelNegozio from '@/components/seller/CanaliDelNegozio';
import { useNegozioInVetrina } from '@/components/seller/RiquadroAbbonamento';
import { statoDelNegozio } from '@/lib/agenzia/riquadro-abbonamento';
import PartitaIvaDelNegozio from '@/components/seller/PartitaIvaDelNegozio';
import { cosaMancaAlNegozioPerLApprovazione, cosaMancaInDettaglio, inUnaFrase } from '@/lib/admin/regole-approvazione';
import { cosaMancaAllaVetrina } from '@/lib/seller/cosa-manca-alla-vetrina';
import { dentroLAreaServita, FRASE_NEGOZIO_FUORI_AREA } from '@/lib/ordini/zona-di-consegna';

class PosizioneFuoriArea extends Error {
  constructor() {
    super(FRASE_NEGOZIO_FUORI_AREA);
  }
}

/**
 * Profilo negozio = dati di CONTATTO + impostazioni operative/private.
 * Telefono, indirizzo+mappa e orari si gestiscono qui (mode="contact"); il
 * branding della vetrina (logo, nome, copertina, descrizione, personalizzazione)
 * sta in "Costruisci il sito" → Dettagli negozio.
 */
export default function SellerProfilePage() {
  const qc = useQueryClient();
  // 2/12/2026 (collaudo) — Salvata la partita IVA, il riquadro resta con la conferma: senza, spariva insieme a lei.
  const [partitaIvaAppenaSalvata, setPartitaIvaAppenaSalvata] = useState(false);

  const queryProfile = useQuery({
    queryKey: queryKeys.seller.profile,
    queryFn: async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Non autenticato');
      // #97 — Le colonne per nome. Con `*` il browser del negoziante riceveva
      // anche i campi che non mostra: identificativi Stripe, dati di
      // verifica dell'identita', tracce amministrative. Meno dati escono, meno
      // dati si possono perdere.
      const { data, error } = await supabase
        .from('profiles')
        .select(`
          id, role, full_name, email_marketing, store_name, store_logo, store_address,
          store_lat, store_lng, store_phone, store_hours, store_description, store_media,
          store_customization, store_site, offers_express, founded_year, is_approved,
          approval_status, subscription_status, created_at, billing_iban, business_legal_name,
          business_vat_number, business_address, business_city, business_zip, business_pec, business_sdi,
          legal_first_name, legal_last_name, legal_fiscal_code, legal_birth_date,
          legal_residence_addr, legal_residence_city, legal_residence_zip
        `)
        .eq('id', user.id)
        .single();
      if (error) throw error;
      return data;
    },
  });
  // 4/12/2026 — La riga in cima diceva «I tuoi prodotti sono visibili nel marketplace» guardando solo l'approvazione,
  // mentre il cruscotto, al negozio in modalità demo, diceva di no. Ora legge la stessa regola (`negozio_in_vetrina`).
  const inVetrina = useNegozioInVetrina(queryProfile.data?.id ?? '', queryProfile.data?.is_approved === true);

  // Salva SOLO contatti + orari (il branding si salva dal site builder).
  const updateContact = useMutation({
    mutationFn: async (form: VendorFormData) => {
      // 26/11/2026 — Il profilo scrive le coordinate direttamente nel database, senza una rotta che le
      // guardi: una posizione fuori da Piacenza e dintorni (un «Cerca» finito in un'altra città, il GPS
      // di chi aggiorna da casa) si salvava e il negozio smetteva di ricevere consegne. Qui si ferma.
      if (!dentroLAreaServita(form.storeLat, form.storeLng)) throw new PosizioneFuoriArea();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Non autenticato');
      const { error } = await supabase.from('profiles').update({
        store_phone:   form.storePhone,
        store_address: form.storeAddress,
        store_lat:     form.storeLat,
        store_lng:     form.storeLng,
        store_hours:   form.storeHours,
      }).eq('id', user.id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.seller.profile });
      invalidaProfiloDiChiEntrato(qc);
      toast.success('Contatti e orari aggiornati!');
    },
    onError: (err: unknown) => toast.error(err instanceof PosizioneFuoriArea ? err.message : friendlyError(err)),
  });

  const updateExpress = useMutation({
    mutationFn: async (value: boolean) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Non autenticato');
      const { error } = await supabase.from('profiles').update({ offers_express: value }).eq('id', user.id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.seller.profile });
      toast.success('Preferenza Express aggiornata');
    },
    onError: (err: unknown) => toast.error(friendlyError(err)),
  });

  const vistaqueryProfile = vistaDaQuery(queryProfile);
  if (vistaqueryProfile.mostraScheletro) return <LoadingState />;
  if (vistaqueryProfile.mostraErrore) {
    return (
      <ErrorState
        title="Non sono riuscito a leggere il profilo del negozio"
        description="La lettura non è riuscita. Riprova fra un momento."
        onRetry={() => queryProfile.refetch()}
      />
    );
  }
  // Dopo i due rami qui sopra il dato c'è: `mostraScheletro` è falso solo con un dato in mano.
  // Resta tipato come «può mancare» perché la pagina lo legge già con `?.` in una ventina di punti,
  // e cambiare quello sarebbe una riscrittura che non c'entra con questo difetto.
  const profile = vistaqueryProfile.dati;
  // 2/12/2026 — La pagina si apre anche al negozio in verifica (lib/auth/decisione-portiere.ts): la riga in
  // cima dice il vero, e cosa manca per l'approvazione e per la vetrina, con le stesse regole di chi approva.
  const approvato = Boolean(profile?.is_approved);
  const statoNegozio = statoDelNegozio(approvato, inVetrina);
  const mancaPerApprovare = approvato || !profile ? [] : cosaMancaAlNegozioPerLApprovazione(profile);
  const dettaglio = profile ? cosaMancaInDettaglio(profile) : { partitaIva: null, chiFirma: [] };
  const mancaAllaVetrina = profile ? cosaMancaAllaVetrina(profile) : [];
  const senzaPartitaIva = !profile?.business_vat_number || String(profile.business_vat_number).trim() === '';

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold font-serif text-ink-900">Profilo negozio</h1>
          <p className="text-sm text-ink-500">Contatti e impostazioni private del tuo negozio</p>
        </div>
        {profile?.is_approved && profile?.id && (
          <Link
            href={`/store/${profile.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 bg-white border border-cream-300 hover:border-primary-300 text-ink-800 px-4 py-2 rounded-lg text-sm font-semibold shadow-warm-sm transition-colors"
          >
            <ExternalLink size={16} aria-hidden />
            Vedi la tua vetrina
          </Link>
        )}
      </div>

      {approvato && statoNegozio.tipo === 'nascosto' ? (
        <div role="status" className="bg-amber-50 border border-amber-300 rounded-lg p-4 text-ink-800 text-sm flex items-start gap-2">
          <EyeOff size={16} aria-hidden className="shrink-0 mt-0.5" />
          <p><strong>{statoNegozio.etichetta}</strong> · {statoNegozio.dettaglio}</p>
        </div>
      ) : approvato ? (
        <div className="bg-olive-50 border border-olive-200 rounded-lg p-4 text-olive-800 text-sm flex items-center gap-2">
          <CheckCircle2 size={16} aria-hidden className="shrink-0" /> {statoNegozio.etichetta}{statoNegozio.dettaglio ? ` · ${statoNegozio.dettaglio}` : ''}
        </div>
      ) : (
        // Una riga sola: sopra c'è già l'avviso «in verifica» del guscio (app/seller/layout.tsx).
        <div role="status" className="bg-accent-50 border border-accent-200 rounded-lg p-f3 text-ink-800 text-sm flex items-start gap-f1">
          <Clock size={16} aria-hidden className="shrink-0 mt-0.5" />
          {mancaPerApprovare.length > 0 ? (
            <p>
              Per approvarlo ci manca {inUnaFrase(mancaPerApprovare)}.
              {dettaglio.partitaIva === 'manca' && ' La partita IVA la scrivi nel riquadro qui sotto.'}
              {dettaglio.partitaIva === 'non-valida' && (
                <> La partita IVA la correggi con «Modifica la richiesta», nella <Link href="/sell" className="underline">pagina della richiesta</Link>.</>
              )}
              {dettaglio.chiFirma.length > 0 && ' I dati di chi firma li scrivi più in basso.'}
            </p>
          ) : (
            <p>Per l’approvazione hai scritto tutto: la verifichiamo e ti avvisiamo.</p>
          )}
        </div>
      )}
      {mancaAllaVetrina.length > 0 && (
        <p className="rounded-lg border border-cream-300 bg-white px-f3 py-f2 text-sm text-ink-700">
          Per una vetrina completa {mancaAllaVetrina.length === 1 ? 'manca ancora' : 'mancano ancora'} {inUnaFrase(mancaAllaVetrina)}: {mancaAllaVetrina.length === 1 ? 'si scrive' : 'si scrivono'} in «Contatti e orari».
        </p>
      )}

      {/* 2/12/2026 — La partita IVA, una volta sola: senza, il negozio non si approva. */}
      {(senzaPartitaIva || partitaIvaAppenaSalvata) && (
        <Card variant="elevated" radius="2xl" padding="lg">
          <h2 className="font-semibold text-ink-900 mb-1">Partita IVA</h2>
          <p className="text-sm text-ink-500 mb-f3">
            Serve per approvare il negozio, e i clienti la leggono in «Venduto da». Si scrive una volta: per cambiarla dopo, scrivi all&apos;assistenza.
          </p>
          <PartitaIvaDelNegozio quandoSalvata={() => { setPartitaIvaAppenaSalvata(true); qc.invalidateQueries({ queryKey: queryKeys.seller.profile }); invalidaProfiloDiChiEntrato(qc); }} />
        </Card>
      )}

      {/* 24/11/2026 — Nicola: «lo metti nelle impostazioni, però è sempre visibile». Il piano sta
          qui, in cima alle impostazioni, e in fondo al menu sotto il nome del negozio. */}
      <PianoNelProfilo />

      {/* 5/11/2026 (S08) — Le notifiche sul telefono si accendevano solo dalle impostazioni del
          cliente, che dal pannello del negozio non si raggiungono: un nuovo ordine arrivava
          senza avviso a schermo bloccato. */}
      <div className="flex items-start justify-between gap-4 rounded-xl border border-cream-300 bg-white p-4">
        <div>
          <p className="font-semibold text-ink-900">Notifiche sul telefono</p>
          <p className="text-xs text-ink-500">Un avviso per ogni nuovo ordine, anche a schermo bloccato.</p>
        </div>
        <PushNotificationOptIn />
      </div>

      {/* Contatti & orari */}
      <Card variant="elevated" radius="2xl" padding="lg">
        <h2 className="font-semibold text-ink-900 mb-1">Contatti e orari</h2>
        <p className="text-sm text-ink-500 mb-4">Telefono, indirizzo sulla mappa e orari di apertura del negozio.</p>
        <VendorForm
          mode="contact"
          defaultValues={{
            storeName:    profile?.store_name    ?? '',
            storePhone:   profile?.store_phone   ?? '',
            storeAddress: profile?.store_address ?? '',
            storeLat:     profile?.store_lat     ?? undefined,
            storeLng:     profile?.store_lng     ?? undefined,
            storeHours:   (profile?.store_hours && typeof profile.store_hours === 'object' && !Array.isArray(profile.store_hours))
                            ? (profile.store_hours as StoreHours)
                            : {},
          }}
          onSubmit={(d) => updateContact.mutate(d)}
          isLoading={updateContact.isPending}
          salvataggioRiuscito={updateContact.isSuccess ? updateContact.submittedAt : 0}
        />
      </Card>

      {/* 24/11/2026 — I canali per l'analisi del business (Nicola: «un luogo dove l'imprenditore deve
          inserire l'id dei social e google»): lo stesso modulo della pagina dell'analisi. */}
      <CanaliDelNegozio titolo="I tuoi canali, per l’analisi del business" />

      {/* 25/11/2026 — Chi firma per l'attività: il modulo d'iscrizione corto non lo chiede più. */}
      <DatiDelTitolare
        iniziali={{
          legalFirstName:     profile?.legal_first_name     ?? '',
          legalLastName:      profile?.legal_last_name      ?? '',
          legalFiscalCode:    profile?.legal_fiscal_code    ?? '',
          legalBirthDate:     profile?.legal_birth_date     ?? '',
          legalResidenceAddr: profile?.legal_residence_addr ?? '',
          legalResidenceCity: profile?.legal_residence_city ?? '',
          legalResidenceZip:  profile?.legal_residence_zip  ?? '',
        }}
        quandoSalvati={() => { qc.invalidateQueries({ queryKey: queryKeys.seller.profile }); invalidaProfiloDiChiEntrato(qc); }}
      />

      {/* R11-003 — IBAN e dati della ditta: prima si scrivevano solo dal modulo d'iscrizione,
          che a un negozio approvato non si apre più. */}
      <DatiPerIBonifici
        iniziali={{
          billingIban:       profile?.billing_iban        ?? '',
          businessLegalName: profile?.business_legal_name ?? '',
          businessVatNumber: profile?.business_vat_number ?? '',
          businessAddress:   profile?.business_address    ?? '',
          businessCity:      profile?.business_city       ?? '',
          businessZip:       profile?.business_zip        ?? '',
          businessPec:       profile?.business_pec        ?? '',
          businessSdi:       profile?.business_sdi        ?? '',
        }}
        quandoSalvati={() => { qc.invalidateQueries({ queryKey: queryKeys.seller.profile }); invalidaProfiloDiChiEntrato(qc); }}
      />

      {/* 22/8/2026 — la rotta che apre il portale Stripe esisteva da sempre e
          non la chiamava nessuno: il negoziante non aveva alcun modo di
          cambiare la carta o disdire. */}
      <GestisciAbbonamento stato={profile?.subscription_status} />

      {/* Aspetto e dati della vetrina → si gestiscono nel site builder */}
      <Card variant="elevated" radius="2xl" padding="lg">
        <div className="flex items-start gap-3">
          <Palette size={20} className="text-primary-600 shrink-0 mt-0.5" aria-hidden />
          <div className="flex-1 min-w-0">
            <p className="font-bold text-ink-900">Aspetto della vetrina</p>
            <p className="text-sm text-ink-500 mt-0.5">
              Logo, nome, copertina, descrizione e personalizzazione si gestiscono in{' '}
              <span className="font-medium text-ink-700">Costruisci il sito</span> → Dettagli negozio.
            </p>
            {/* 2/12/2026 (collaudo) — Al negozio in verifica il costruttore della vetrina è ancora chiuso: si dice. */}
            {!approvato ? (
              <p className="text-sm text-ink-700 mt-f2">Si apre quando il negozio è approvato.</p>
            ) : (
            <Link
              href="/seller/site?details=1"
              className="inline-flex items-center gap-2 mt-3 bg-primary-600 hover:bg-primary-700 text-white px-4 py-2 rounded-lg text-sm font-semibold transition-colors"
            >
              <Palette size={16} aria-hidden /> Vai ai dettagli del negozio
            </Link>
            )}
          </div>
        </div>
      </Card>

      {/* Consegna Express a livello negozio (default per i prodotti) — impostazione operativa */}
      <Card variant="elevated" radius="2xl" padding="lg">
        <div className="flex items-start justify-between gap-4">
          <div>
            <label htmlFor="profilo-consegna-express" className="font-bold text-ink-900 flex items-center gap-2 cursor-pointer">
              <Zap size={18} strokeWidth={2.4} className="text-amber-500" aria-hidden /> Offro consegna Express
            </label>
            <p id="profilo-consegna-express-aiuto" className="text-sm text-ink-500 mt-0.5">
              Per ora non cambia cosa vede il cliente: in cassa sceglie l&apos;ora della consegna, e la {VELOCE_IN_MINUTI} gliela proponiamo solo {QUANDO_SI_PUO_LA_VELOCE}.
            </p>
          </div>
          <input
            id="profilo-consegna-express"
            aria-describedby="profilo-consegna-express-aiuto"
            type="checkbox"
            className="mt-1 h-5 w-5 shrink-0 accent-amber-500"
            checked={Boolean((profile as { offers_express?: boolean } | undefined)?.offers_express)}
            disabled={updateExpress.isPending}
            onChange={(e) => updateExpress.mutate(e.target.checked)}
          />
        </div>
      </Card>
    </div>
  );
}
