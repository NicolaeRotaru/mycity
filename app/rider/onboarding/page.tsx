'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { supabase } from '@/lib/supabase/client';
import { toast } from 'sonner';
import Link from 'next/link';
import { apiErrorMessage, friendlyError } from '@/lib/errors';
import { Check, ArrowLeft } from 'lucide-react';
import { controlloEta } from '@/lib/maggiore-eta';
import { documentiObbligatoriDelFattorino } from '@/lib/admin/regole-approvazione';
import { Card } from '@/components/ui/Card';

type DocKind = 'id_front' | 'id_back' | 'selfie' | 'rider_license' | 'rider_insurance' | 'rider_haccp';

// R23-009 — Quali documenti sono obbligatori non sta qui: dipende dal mezzo e lo dice
// documentiObbligatoriDelFattorino (lib/admin/regole-approvazione.ts), letta da obbligatorio() più sotto.
type DocDef = { kind: DocKind; label: string; hint: string };

/**
 * 13/11/2026 (R19-002) — IL TETTO VERO È 4 MB, NON 8.
 *
 * La pagina prometteva 8 MB, ma da circa 4,4 MB la piattaforma risponde prima
 * della nostra rotta con un 413 in testo semplice: il fattorino leggeva
 * «Unexpected token 'R'… is not valid JSON». Il tetto che arriva davvero si
 * scrive qui, si controlla prima di inviare, e il rifiuto si dice in italiano.
 */
const TETTO_DOCUMENTO_MB = 4;
const FILE_TROPPO_GRANDE = `File troppo grande, massimo ${TETTO_DOCUMENTO_MB} MB. Scatta una foto più leggera (o riducila) e riprova.`;

const DOCS: DocDef[] = [
  { kind: 'id_front',       label: 'Documento d’identità — fronte',  hint: `Carta d’identità o passaporto. JPG/PNG/PDF max ${TETTO_DOCUMENTO_MB} MB.` },
  { kind: 'id_back',        label: 'Documento d’identità — retro',   hint: 'Necessario per carta d’identità italiana.' },
  { kind: 'selfie',         label: 'Selfie con documento',           hint: 'Foto del tuo viso tenendo il documento accanto, per confrontarlo con la foto del documento.' },
  { kind: 'rider_license',  label: 'Patente di guida',               hint: 'Obbligatoria per scooter/auto.' },
  { kind: 'rider_insurance',label: 'Polizza RC',                     hint: 'Assicurazione responsabilità civile valida.' },
  { kind: 'rider_haccp',    label: 'Attestato HACCP (per gli alimenti)', hint: 'Solo se consegnerai alimenti.' },
];

/**
 * R05-010 — UN GUASTO DEL SERVER NON PARLA AL FATTORINO COL SUO TESTO.
 *
 * Una risposta 5xx (json o no) è un guasto nostro o del servizio di verifica: il fattorino leggeva
 * «Upload fallito (bucket "kyc-docs" esiste?)», «HTTP 422» o l'inglese del fornitore. Adesso legge
 * una frase nostra. Un 4xx invece è la rotta che parla apposta a lui (documento non valido, manca il
 * selfie, file troppo grande): quello resta.
 */
const GUASTO_CARICAMENTO = 'Caricamento non riuscito';
const GUASTO_VERIFICA = 'Non siamo riusciti a inviare i documenti per la verifica, per un problema nostro. Riprova fra qualche minuto.';

/** Una frase già scritta per il fattorino (dalla rotta o qui): si mostra com'è, senza i ritocchi di `friendlyError`. */
class FrasePerIlFattorino extends Error {}

/** Il messaggio dopo un caricamento riuscito: in italiano, non col nome interno del documento («id_front»). */
const CARICATO: Record<DocKind, string> = {
  id_front: 'Documento d’identità (fronte) caricato',
  id_back: 'Documento d’identità (retro) caricato',
  selfie: 'Selfie con documento caricato',
  rider_license: 'Patente caricata',
  rider_insurance: 'Polizza RC caricata',
  rider_haccp: 'Attestato HACCP caricato',
};

export default function RiderOnboardingPage() {
  const router = useRouter();
  const tForms = useTranslations('forms');
  const [uploading, setUploading] = useState<DocKind | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [salvandoAnagrafica, setSalvandoAnagrafica] = useState(false);
  const [erroreEta, setErroreEta] = useState<string | null>(null);
  type RiderProfile = {
    rider_license_url?: string | null;
    rider_insurance_url?: string | null;
    kyc_id_doc_front_url?: string | null;
    kyc_id_doc_back_url?: string | null;
    kyc_selfie_url?: string | null;
    [k: string]: unknown;
  };
  const [profile, setProfile] = useState<RiderProfile | null>(null);
  const [form, setForm] = useState({
    legal_first_name: '',
    legal_last_name: '',
    legal_fiscal_code: '',
    legal_birth_date: '',
    rider_vehicle_type: 'BIKE' as 'BIKE' | 'EBIKE' | 'SCOOTER' | 'CAR',
    rider_vehicle_plate: '',
    rider_license_expires_on: '',
    rider_insurance_expires_on: '',
  });

  /**
   * La data che conta è quella già SALVATA nel profilo, non quella scritta nel
   * modulo: è quella che leggerà il server quando arriverà il documento.
   */
  const etaConfermata = controlloEta(
    typeof profile?.legal_birth_date === 'string' ? profile.legal_birth_date : '',
  ).ok;

  useEffect(() => {
    (async () => {
      const { data: u } = await supabase.auth.getUser();
      if (!u?.user) {
        router.replace('/sign-in?returnTo=/rider/onboarding');
        return;
      }
      const { data: p } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', u.user.id)
        .single();
      setProfile(p);
      if (p) {
        setForm((f) => ({
          ...f,
          legal_first_name: p.legal_first_name ?? '',
          legal_last_name: p.legal_last_name ?? '',
          legal_fiscal_code: p.legal_fiscal_code ?? '',
          legal_birth_date: p.legal_birth_date ?? '',
          rider_vehicle_type: p.rider_vehicle_type ?? 'BIKE',
          rider_vehicle_plate: p.rider_vehicle_plate ?? '',
          rider_license_expires_on: p.rider_license_expires_on ?? '',
          rider_insurance_expires_on: p.rider_insurance_expires_on ?? '',
        }));
      }
    })();
  }, [router]);

  async function uploadDoc(kind: DocKind, file: File) {
    // Il cancello vero sta nella rotta (`/api/kyc/upload-document`): questo è
    // solo per non far partire una richiesta che sappiamo già rifiutata.
    if (!etaConfermata) {
      toast.error('Prima salva i tuoi dati nel passo 1: senza data di nascita non possiamo accettare documenti.');
      return;
    }
    if (file.size > TETTO_DOCUMENTO_MB * 1024 * 1024) {
      toast.error(FILE_TROPPO_GRANDE);
      return;
    }
    setUploading(kind);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('kind', kind);
      const { data: { session } } = await supabase.auth.getSession();
      const r = await fetch('/api/kyc/upload-document', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${session?.access_token ?? ''}` },
        body: fd,
      });
      // Un 413 della piattaforma non è JSON: si legge senza far cadere tutto.
      const data = await r.json().catch(() => null);
      if (r.status === 413) throw new FrasePerIlFattorino(FILE_TROPPO_GRANDE);
      if (r.status >= 500) throw new FrasePerIlFattorino(GUASTO_CARICAMENTO);
      if (!r.ok || !data) throw new FrasePerIlFattorino(apiErrorMessage(data, GUASTO_CARICAMENTO));
      toast.success(CARICATO[kind]);
      setProfile((p) => ({ ...(p ?? {}), [columnForKind(kind)]: data.url }));
    } catch (e) {
      // R05-010 — Un errore vero (la rete giù dà «Failed to fetch») passa da `friendlyError`, come
      // negli altri passi; le frasi già scritte per il fattorino restano com'erano.
      toast.error(
        e instanceof FrasePerIlFattorino ? e.message : e instanceof Error ? friendlyError(e) : 'Errore nel caricamento',
      );
    } finally {
      setUploading(null);
    }
  }

  /**
   * 8/9/2026 — PRIMA LA DATA DI NASCITA, POI I DOCUMENTI.
   *
   * I documenti partivano appena si sceglieva il file, e il conto degli anni
   * arrivava alla fine, sul pulsante «salva e avvia». Un quindicenne caricava
   * carta d'identità e selfie — che restavano nel nostro archivio — e solo dopo
   * leggeva che non poteva fare il fattorino. Adesso il passo 1 si salva da
   * solo, e finché non è salvato il passo 3 è chiuso: chi non ha l'età lo
   * scopre prima di darci un documento, non dopo.
   */
  /**
   * 25/11/2026 — L'ANAGRAFICA LA SCRIVE IL SERVER.
   *
   * Nome, cognome, codice fiscale e data di nascita si scrivevano col client
   * Supabase del browser. La migrazione 861 toglie quelle colonne dai campi che
   * una persona cambia di sé (come la 365 per IBAN e dati fiscali): passano da
   * PATCH /api/rider/anagrafica, che controlla formato e 18 anni e avvisa lo
   * staff se un dato già scritto cambia. Torna i valori salvati, già nella
   * forma del profilo, oppure lancia l'errore del server da mostrare.
   */
  async function salvaAnagraficaSulServer(accessToken: string) {
    const r = await fetch('/api/rider/anagrafica', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${accessToken}` },
      body: JSON.stringify({
        legalFirstName: form.legal_first_name,
        legalLastName: form.legal_last_name,
        legalFiscalCode: form.legal_fiscal_code,
        legalBirthDate: form.legal_birth_date,
      }),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok) throw new Error(apiErrorMessage(data, 'Non è stato possibile salvare i dati'));
    return {
      legal_first_name: form.legal_first_name.trim(),
      legal_last_name: form.legal_last_name.trim(),
      legal_fiscal_code: form.legal_fiscal_code.trim().toUpperCase(),
      legal_birth_date: form.legal_birth_date,
    };
  }

  async function salvaAnagrafica() {
    const eta = controlloEta(form.legal_birth_date);
    if (!eta.ok) {
      setErroreEta(eta.messaggio);
      toast.error(eta.messaggio ?? 'Controlla la data di nascita');
      return;
    }
    setErroreEta(null);
    setSalvandoAnagrafica(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user?.id) throw new Error('Sessione scaduta');
      // 12/11/2026 (R03-016) — Il passo 1 scrive solo i suoi quattro campi.
      // 25/11/2026 — E li scrive il server (`salvaAnagraficaSulServer`).
      const anagrafica = await salvaAnagraficaSulServer(session.access_token);
      setProfile((p) => ({ ...(p ?? {}), ...anagrafica }));
      toast.success('Dati salvati. Ora puoi caricare i documenti.');
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setSalvandoAnagrafica(false);
    }
  }

  async function saveAndStartCheck() {
    /**
     * 3/9/2026 — LA DATA DI NASCITA VENIVA SALVATA E BASTA.
     *
     * Fin qui il modulo scriveva `legal_birth_date` nel profilo senza
     * confrontarla con niente, e la verifica partiva lo stesso: un ragazzo di
     * quindici anni arrivava fino allo stato «approvato». Le condizioni dicono
     * diciotto anni compiuti. Qui non si salva e non si manda avanti niente.
     */
    const eta = controlloEta(form.legal_birth_date);
    if (!eta.ok) {
      setErroreEta(eta.messaggio);
      toast.error(eta.messaggio ?? 'Controlla la data di nascita');
      return;
    }
    setErroreEta(null);
    setSubmitting(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const userId = session?.user?.id;
      if (!userId) throw new Error('Sessione scaduta');

      // 1) Salva l'anagrafica: dal server (25/11/2026, migrazione 861), con gli stessi controlli
      // del passo 1. Il fattorino può averla corretta dopo averla salvata.
      const anagrafica = await salvaAnagraficaSulServer(session.access_token);
      setProfile((p) => ({ ...(p ?? {}), ...anagrafica }));

      // 2) Salva i dati del mezzo: questi restano fra i campi che il fattorino cambia di sé.
      // R03-016 — Le date lasciate vuote vanno come null, non come '' (che Postgres rifiuta):
      // chi va in bici senza patente non ha una scadenza da scrivere.
      const { error: uErr } = await supabase
        .from('profiles')
        .update({
          rider_vehicle_type: form.rider_vehicle_type,
          rider_vehicle_plate: form.rider_vehicle_plate,
          rider_license_expires_on: form.rider_license_expires_on || null,
          rider_insurance_expires_on: form.rider_insurance_expires_on || null,
        })
        .eq('id', userId);
      if (uErr) throw uErr;

      // 3) Lancia KYC check
      const r = await fetch('/api/kyc/start-check', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${session?.access_token ?? ''}` },
      });
      const data = await r.json().catch(() => null);
      if (r.status >= 500) throw new FrasePerIlFattorino(GUASTO_VERIFICA);
      if (!r.ok || !data) throw new Error(apiErrorMessage(data, 'Invio per la verifica non riuscito'));
      toast.success(data.status === 'APPROVED' ? 'Documenti approvati!' : 'Documenti inviati: li stiamo verificando');
      router.push('/rider');
    } catch (e) {
      // 6/9/2026 — L'AVVISO DICEVA SOLTANTO «ERRORE».
      // Quando quello che viene lanciato non e' un Error — capita con un
      // reject nudo o con una stringa — restava la parola secca «Errore»: non
      // dice cosa e' successo ne' cosa fare, e chi la legge puo' solo
      // riprovare a caso. `friendlyError` tiene il messaggio del server
      // quando c'e' ed e' leggibile, e altrimenti mette la frase che il sito
      // usa gia' dappertutto: «Qualcosa non ha funzionato. Riprova fra un
      // momento.»
      toast.error(e instanceof FrasePerIlFattorino ? e.message : friendlyError(e));
    } finally {
      setSubmitting(false);
    }
  }

  // 12/11/2026 (R03-024) — Obbligatori secondo il mezzo, con la regola dell'approvazione
  // (lib/admin/regole-approvazione.ts): in bici bastano documento e selfie.
  const colonneObbligatorie = new Set<string>(
    documentiObbligatoriDelFattorino(form.rider_vehicle_type).map((d) => d.colonna),
  );
  const obbligatorio = (d: DocDef) => colonneObbligatorie.has(columnForKind(d.kind));
  const allRequiredUploaded = DOCS.filter(obbligatorio).every((d) => profile?.[columnForKind(d.kind)]);

  return (
    <div className="pb-6">
      {/* Header serif con back, in stile telefono rider */}
      <div className="flex items-center gap-2.5 px-4 pb-1 pt-3">
        <Link
          href="/rider/profile"
          aria-label="Indietro"
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-700 hover:bg-cream-100"
        >
          <ArrowLeft size={20} aria-hidden />
        </Link>
        <h1 className="font-serif text-[22px] font-extrabold text-ink-900">Documenti e verifica</h1>
      </div>
      <p className="px-4 text-sm text-ink-600">
        Completa i 3 passi qui sotto per attivare il tuo profilo da fattorino. Dopo la verifica
        potrai accettare consegne.
      </p>

      <Card as="section" variant="surface" className="mx-4 mt-5">
        <h2 className="font-serif text-lg font-bold text-ink-900">1. Dati anagrafici</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Nome" value={form.legal_first_name} onChange={(v) => setForm((f) => ({ ...f, legal_first_name: v }))} />
          <Field label="Cognome" value={form.legal_last_name} onChange={(v) => setForm((f) => ({ ...f, legal_last_name: v }))} />
          <Field label="Codice fiscale" value={form.legal_fiscal_code} onChange={(v) => setForm((f) => ({ ...f, legal_fiscal_code: v.toUpperCase() }))} />
          <Field
            label="Data di nascita"
            type="date"
            value={form.legal_birth_date}
            onChange={(v) => { setForm((f) => ({ ...f, legal_birth_date: v })); setErroreEta(null); }}
            hint="Per consegnare servono 18 anni compiuti."
            error={erroreEta}
          />
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={salvaAnagrafica}
            disabled={salvandoAnagrafica}
            className="rounded-lg bg-primary-700 px-4 py-2 text-sm font-bold text-white hover:bg-primary-800 disabled:opacity-50"
          >
            {salvandoAnagrafica ? tForms('submitting') : 'Salva i dati'}
          </button>
          {etaConfermata ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-olive-700">
              <Check size={14} strokeWidth={2.2} aria-hidden /> Dati salvati
            </span>
          ) : (
            <span className="text-xs text-ink-500">
              Salva questo passo prima di caricare i documenti.
            </span>
          )}
        </div>
      </Card>

      <Card as="section" variant="surface" className="mx-4 mt-4">
        <h2 className="font-serif text-lg font-bold text-ink-900">2. Mezzo di trasporto</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="text-sm">
            <span className="block font-medium text-ink-700">Tipo</span>
            <select
              value={form.rider_vehicle_type}
              onChange={(e) => setForm((f) => ({ ...f, rider_vehicle_type: e.target.value as 'BIKE' | 'EBIKE' | 'SCOOTER' | 'CAR' }))}
              className="mt-1 w-full rounded-lg border border-cream-300 bg-surface-0 px-3 py-2"
            >
              <option value="BIKE">Bici</option>
              <option value="EBIKE">E-bike</option>
              <option value="SCOOTER">Scooter</option>
              <option value="CAR">Auto</option>
            </select>
          </label>
          <Field label="Targa (se motorizzato)" value={form.rider_vehicle_plate} onChange={(v) => setForm((f) => ({ ...f, rider_vehicle_plate: v.toUpperCase() }))} />
          <Field label="Scadenza patente" type="date" value={form.rider_license_expires_on} onChange={(v) => setForm((f) => ({ ...f, rider_license_expires_on: v }))} />
          <Field label="Scadenza polizza RC" type="date" value={form.rider_insurance_expires_on} onChange={(v) => setForm((f) => ({ ...f, rider_insurance_expires_on: v }))} />
        </div>
      </Card>

      <Card as="section" variant="surface" className="mx-4 mt-4">
        <h2 className="font-serif text-lg font-bold text-ink-900">3. Documenti</h2>
        {!etaConfermata && (
          // Il passo 3 resta chiuso finché il passo 1 non è salvato. Prima
          // arrivavano prima i documenti e poi il «servono 18 anni compiuti»:
          // il documento di chi non poteva iscriversi era già da noi.
          <p className="mt-3 rounded-lg border border-cream-300 bg-cream-100 px-3 py-2.5 text-sm text-ink-700">
            Prima salva i tuoi dati (passo 1). Per consegnare servono 18 anni compiuti:
            lo controlliamo <strong>prima</strong> di chiederti un documento, così non
            teniamo la carta d&apos;identità di chi non può iscriversi.
          </p>
        )}
        <div className="mt-4 space-y-3">
          {DOCS.map((d) => {
            const uploaded = !!profile?.[columnForKind(d.kind)];
            return (
              <Card key={d.kind} variant="surface" radius="lg" padding="none" className="p-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="font-medium text-ink-900">
                      {d.label} {obbligatorio(d) && <span className="text-secondary-600">*</span>}
                    </div>
                    <div className="text-xs text-ink-500 mt-0.5">{d.hint}</div>
                    {uploaded && <div className="mt-1 text-xs text-olive-700 flex items-center gap-1.5"><Check size={14} strokeWidth={2.2} aria-hidden /> Caricato</div>}
                  </div>
                  <label
                    className={`inline-flex items-center rounded-lg bg-cream-100 px-3 py-2 text-sm font-medium text-ink-700 focus-within:ring-2 focus-within:ring-primary-700 focus-within:ring-offset-2 ${etaConfermata ? 'cursor-pointer hover:bg-cream-200' : 'cursor-not-allowed opacity-50'}`}
                    title={etaConfermata ? undefined : 'Salva prima i dati del passo 1'}
                  >
                    {uploading === d.kind ? tForms('uploading') : (uploaded ? tForms('replacePhoto') : tForms('uploadPhoto'))}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      className="sr-only"
                      disabled={!etaConfermata}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) uploadDoc(d.kind, f);
                      }}
                    />
                  </label>
                </div>
              </Card>
            );
          })}
        </div>
      </Card>

      <div className="mt-6 px-4">
        <button
          onClick={saveAndStartCheck}
          disabled={submitting || !allRequiredUploaded}
          className="w-full rounded-lg bg-primary-700 px-6 py-3 text-sm font-bold text-white hover:bg-primary-800 disabled:opacity-50"
        >
          {submitting ? tForms('submitting') : tForms('saveAndStart')}
        </button>
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  type = 'text',
  hint,
  error,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  hint?: string;
  error?: string | null;
}) {
  return (
    <label className="text-sm">
      <span className="block font-medium text-ink-700">{label}</span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        className={`mt-1 w-full rounded-lg border px-3 py-2 ${error ? 'border-secondary-400' : 'border-cream-300'}`}
      />
      {error ? (
        // Senza `role="alert"` il messaggio compare e basta: chi usa un lettore
        // di schermo preme «Salva», non succede niente di udibile e non sa perché.
        <span role="alert" className="mt-1 block text-xs font-medium text-secondary-600">{error}</span>
      ) : hint ? (
        <span className="mt-1 block text-xs text-ink-500">{hint}</span>
      ) : null}
    </label>
  );
}

function columnForKind(kind: DocKind): string {
  return ({
    id_front:        'kyc_id_doc_front_url',
    id_back:         'kyc_id_doc_back_url',
    selfie:          'kyc_selfie_url',
    rider_license:   'rider_license_url',
    rider_insurance: 'rider_insurance_url',
    rider_haccp:     'rider_haccp_url',
  } as Record<DocKind, string>)[kind];
}
