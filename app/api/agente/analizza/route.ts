// POST /api/agente/analizza { nome?, maps?, social?, sito? } — il pulsante «Analizza» dell'agente.
// 29/11/2026 — Quattro caselle, ne basta una (lib/agenti/caselle.ts). I campi di prima, `testo` e `canale`, valgono ancora.
// In 2-6 secondi: legge il link di Google Maps, chiede a OpenStreetMap, misura il sito (anche indovinandone
// l'indirizzo), compone la prima scheda e manda il lavoro all'AD (n8n → «Chiedi all'AD»). Risponde con la prima
// scheda e il codice del lavoro. Nessun dato di Google viene salvato: del link si legge solo l'indirizzo.

import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { ApiErrors } from '@/lib/api/responses';
import { CorpoTroppoGrande, jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';
import { conAgente } from '@/lib/agenti/rotta';
import { risolviLink, cittaDa } from '@/lib/agenti/link';
import { cercaOsm } from '@/lib/agenti/osm';
import { misuraSito, indovinaSito, sitoIndicato, NON_E_UN_SITO } from '@/lib/agenti/sito';
import { leggiCaselle, tutteVuote, canaleDalleCaselle, nomeDalProfilo, nomeDalTitolo, nomeDalDominio } from '@/lib/agenti/caselle';
import { primaScheda } from '@/lib/agenti/scheda';
import { COMPITO, SCHEMA, FLUSSO, datiPerAd } from '@/lib/agenti/compito';
import { avviaLavoro } from '@/lib/agenti/n8n';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const adesso = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { giorno: `${p.year}-${p.month}-${p.day}`, data: `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}` };
};

export const POST = conAgente({ name: 'agente-analizza', max: 20, windowMs: 60 * 60_000 }, async ({ req, email }) => {
  let corpo: unknown;
  try {
    corpo = await jsonRichiesta(req, TETTO_JSON);
  } catch (errore) {
    if (errore instanceof CorpoTroppoGrande) return ApiErrors.payloadTooLarge(errore.message);
    return ApiErrors.invalidRequest('Richiesta non leggibile');
  }
  const caselle = leggiCaselle(corpo);
  if (tutteVuote(caselle)) return ApiErrors.invalidRequest('Compila almeno una casella: il nome e la città, il link di Google Maps, un social o il sito.');
  // 28/11/2026 — Il sito o il profilo che il venditore vede sulla scheda Google (lib/agenti/canale-venditore.ts).
  // Dal 29/11 sono due caselle, il social e il sito: qui tornano uno solo.
  const canale = canaleDalleCaselle(caselle);
  const profili = [canale?.instagram, canale?.tiktok].filter((p): p is string => !!p);
  // Da dove parte: il link di Google Maps; se manca o non si legge, il nome e la città.
  let letto = caselle.maps ? await risolviLink(caselle.maps) : null;
  const linkGuasto = letto?.errore && !letto.nome && letto.lat === null ? letto.errore : null;
  if (linkGuasto) letto = null;
  let ripiego = '';
  if (!letto && caselle.nome) { letto = await risolviLink(caselle.nome); ripiego = 'col nome'; }
  // Con solo il social o solo il sito, il nome si ricava: dal titolo del sito, dal profilo, dal dominio. La città è Piacenza.
  if (!letto && canale) {
    const titolo = canale.sito ? (await misuraSito(canale.sito)).titolo : null;
    const ricavato = nomeDalTitolo(titolo) ?? nomeDalProfilo(canale) ?? nomeDalDominio(canale.sito);
    // «Pizzeria Da Mario, Piacenza» porta già la città: non si aggiunge una seconda volta (collaudo del 29/11).
    if (ricavato) { letto = await risolviLink(ricavato.includes(',') ? ricavato : `${ricavato}, Piacenza`); ripiego = canale.sito ? 'col sito' : 'col social'; }
  }
  if (!letto) return ApiErrors.invalidRequest(linkGuasto ?? 'Da questa casella non capisco quale attività è: aggiungi il nome e la città, oppure il link di Google Maps.');
  if (linkGuasto && !letto.errore) letto.errore = `Il link di Google Maps non si legge (${linkGuasto.replace(/\.$/, '')}): ho cercato ${ripiego}.`;
  if (letto.errore && !letto.nome && letto.lat === null) return ApiErrors.invalidRequest(letto.errore);
  const citta = cittaDa(letto.indirizzo);
  // La mappa libera, la ricerca del sito (gli indirizzi più probabili) e il sito scritto dal venditore partono
  // insieme: 3-4 secondi in tutto. Vince il sito del venditore, se porta il nome e la città del locale.
  const [osm, indovinato, indicato] = await Promise.all([
    cercaOsm({ lat: letto.lat, lon: letto.lon, nome: letto.nome, citta, attesaMs: 3500 }),
    indovinaSito(letto.nome, citta, 3500, profili, letto.indirizzo),
    canale?.sito && letto.nome ? sitoIndicato(canale.sito, letto.nome, citta, { fidato: true }) : Promise.resolve(null),
  ]);
  const nomeDallaMappa = !letto.nome ? osm.luogo?.nome ?? null : null;
  const dalVenditore = indicato ?? (canale?.sito && nomeDallaMappa ? await sitoIndicato(canale.sito, nomeDallaMappa, citta, { fidato: true }) : null);
  let misura = dalVenditore;
  const sitoNoto = osm.luogo?.sito && !NON_E_UN_SITO.test(osm.luogo.sito) ? osm.luogo.sito : null;
  if (!misura?.aperto && sitoNoto) misura = await misuraSito(sitoNoto);
  if (!misura?.aperto && indovinato) misura = indovinato;
  else if (!misura?.aperto && nomeDallaMappa) misura = (await indovinaSito(nomeDallaMappa, citta, 3500, profili, osm.indirizzo?.testo ?? null)) ?? misura;
  // Il sito scritto dal venditore che non si apre o non è del locale resta nella scheda come indizio, mai come sito.
  const sitoNonConfermato = canale?.sito && !dalVenditore ? canale.sito : null;
  const { giorno, data } = adesso();
  const prima = primaScheda({ letto, osm, misura, citta, data, venditore: canale ? { canale, sitoNonConfermato } : null });
  if (letto.errore) prima.avvisi.push(letto.errore);
  const lavoro = randomUUID();
  const job = { flusso: FLUSSO, compito: COMPITO, schema: SCHEMA, dati: datiPerAd({ prima, osm, misura, giorno, venditore: canale ? { ...canale, sito: dalVenditore ? canale.sito : null } : null }) };
  const partito = await avviaLavoro(lavoro, email, prima.nome, prima, job);
  if (!partito.ok) prima.avvisi.push(`L’AD non è partito: ${partito.errore}. Hai solo la prima scheda; riprova fra poco.`);
  return NextResponse.json({ ok: true, data: { lavoro: partito.ok ? lavoro : null, scheda: prima } }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
});
