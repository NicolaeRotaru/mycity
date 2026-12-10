import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getAdminSupabase } from '@/lib/supabase/server';
import { withCronAuth } from '@/lib/api/middleware';
import { chiamataDelCalendarioFerma, rispostaDelFermo } from '@/lib/cron/fermo-dei-lavori';
import { COLONNE_ORDINE } from '@/lib/agenzia/ordine-sdg';
import { COLONNE_PEZZI } from '@/lib/agenzia/pezzi-dell-ordine';
import { aggiornaUnOrdine, type OrdineConIPezzi } from '@/lib/agenzia/raccogli-i-pezzi';
import { assegnaGliIndirizziMancanti } from '@/lib/agenzia/sito-finito/indirizzo-vercel';
import { aggiornaLeCorseDelPulsante, tempoPerIlPulsante } from '@/lib/agenzia/sito-dal-pulsante';

/**
 * 29/11/2026 — I SITI DEI CLIENTI VANNO ONLINE DA SOLI, ogni dieci minuti (vercel.json).
 *
 * Nicola: il sito che l'AD fa dopo il sì del titolare deve andare su Vercel in autonomia, con l'indirizzo
 * `nome.vercel.app`. Due passi:
 *  1. raccoglie quello che l'AD ha finito (piano, sito, analisi): prima succedeva solo aprendo «Ordini di SDG»;
 *  2. dà l'indirizzo nome.vercel.app ai siti pronti che non ce l'hanno (lib/agenzia/sito-finito/indirizzo-vercel.ts).
 * 10/12/2026 — In mezzo, 1b: raccoglie anche i siti del pulsante «Genera il mio sito» (migrazione 999zt), che prima
 * andavano online solo quando il negozio riapriva la pagina. Prima della 999zt il passo è spento e resta verde.
 * Senza la chiave SITI_VERCEL_TOKEN il secondo passo resta spento e la risposta lo dice; la chiave rifiutata da
 * Vercel, la migrazione 999zh mancante o un sito senza nessun nome libero rispondono 500, perché il semaforo dei
 * lavori lo mostri.
 */
export const runtime = 'nodejs';

const QUANTI_ORDINI_PER_GIRO = 10;

export const POST = withCronAuth(async (req): Promise<NextResponse> => {
  if (chiamataDelCalendarioFerma(req)) return rispostaDelFermo();
  const inizio = Date.now();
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
      // Collaudo 29/11: con n8n appeso dieci ordini fanno quattro minuti; oltre i due si lascia il resto al giro dopo.
      if (Date.now() - inizio > 120_000) break;
      const x = await aggiornaUnOrdine(admin, o);
      if (x.sito_stato !== o.sito_stato || x.analisi_stato !== o.analisi_stato || x.piano_completo_stato !== o.piano_completo_stato) raccolti += 1;
    }
  }

  // 1b. I siti del pulsante, nei due minuti del primo passo (quello che ne resta, ma almeno 20 secondi: con n8n
  // lento gli ordini prendevano tutto e il pulsante restava a zero a ogni giro — quinto collaudo).
  const pulsante = await aggiornaLeCorseDelPulsante(admin, { quante: QUANTI_ORDINI_PER_GIRO, entroMs: tempoPerIlPulsante(Date.now() - inizio) });

  // Il lavoro ha cinque minuti in tutto (vercel.json): gli indirizzi prendono quello che resta, meno un margine.
  const indirizzi = await assegnaGliIndirizziMancanti(admin, { quanti: 5, entroMs: Math.max(0, 270_000 - (Date.now() - inizio)) });
  const senzaMigrazione = indirizzi.spento === 'manca la migrazione 999zh';
  const ok = !guasto && !pulsante.guasto && !indirizzi.chiaveRifiutata && !senzaMigrazione && indirizzi.senzaNome.length === 0;
  return NextResponse.json({ ok, raccolti, guasto, pulsante, indirizzi }, { status: ok ? 200 : 500 });
});

export const GET = POST;
