import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getAdminSupabase } from '@/lib/supabase/server';
import { withCronAuth } from '@/lib/api/middleware';
import { chiamataDelCalendarioFerma, rispostaDelFermo } from '@/lib/cron/fermo-dei-lavori';
import { COLONNE_ORDINE } from '@/lib/agenzia/ordine-sdg';
import { COLONNE_PEZZI } from '@/lib/agenzia/pezzi-dell-ordine';
import { aggiornaUnOrdine, type OrdineConIPezzi } from '@/lib/agenzia/raccogli-i-pezzi';
import { assegnaGliIndirizziMancanti } from '@/lib/agenzia/sito-finito/indirizzo-vercel';

/**
 * 29/11/2026 — I SITI DEI CLIENTI VANNO ONLINE DA SOLI, ogni dieci minuti (vercel.json).
 *
 * Nicola: il sito che l'AD fa dopo il sì del titolare deve andare su Vercel in autonomia, con l'indirizzo
 * `nome.vercel.app`. Due passi:
 *  1. raccoglie quello che l'AD ha finito (piano, sito, analisi): prima succedeva solo aprendo «Ordini di SDG»;
 *  2. dà l'indirizzo nome.vercel.app ai siti pronti che non ce l'hanno (lib/agenzia/sito-finito/indirizzo-vercel.ts).
 * Senza la chiave SITI_VERCEL_TOKEN il secondo passo resta spento e la risposta lo dice; la chiave rifiutata da
 * Vercel o la migrazione 999zh mancante rispondono 500, perché il semaforo dei lavori lo mostri.
 */
export const runtime = 'nodejs';

const QUANTI_ORDINI_PER_GIRO = 10;

export const POST = withCronAuth(async (req): Promise<NextResponse> => {
  if (chiamataDelCalendarioFerma(req)) return rispostaDelFermo();
  const admin = getAdminSupabase() as unknown as SupabaseClient;

  let raccolti = 0;
  let guasto: string | null = null;
  const letti = await admin
    .from('ordini_sdg')
    .select(`${COLONNE_ORDINE}, ${COLONNE_PEZZI}`)
    .or('piano_completo_stato.eq.in_corso,sito_stato.eq.in_corso,analisi_stato.eq.in_corso')
    .order('creato_il', { ascending: true })
    .limit(QUANTI_ORDINI_PER_GIRO);
  if (letti.error) guasto = letti.error.message;
  else {
    for (const o of (letti.data ?? []) as unknown as OrdineConIPezzi[]) {
      const x = await aggiornaUnOrdine(admin, o);
      if (x.sito_stato !== o.sito_stato || x.analisi_stato !== o.analisi_stato || x.piano_completo_stato !== o.piano_completo_stato) raccolti += 1;
    }
  }

  const indirizzi = await assegnaGliIndirizziMancanti(admin, { quanti: 5, entroMs: 180_000 });
  const senzaMigrazione = indirizzi.spento === 'manca la migrazione 999zh';
  const ok = !guasto && !indirizzi.chiaveRifiutata && !senzaMigrazione;
  return NextResponse.json({ ok, raccolti, guasto, indirizzi }, { status: ok ? 200 : 500 });
});

export const GET = POST;
