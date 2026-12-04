// POST /api/agente/aggiungi { lavoro } — il pulsante «Aggiungi attività» della pagina dell'agente (27/11/2026).
//
// Nicola: il preventivo nasce solo quando il titolare dice «sì, voglio aderire», e va fatto «con un clic
// dalla stessa pagina». L'agente ha la scheda davanti, il titolare dice sì, l'agente preme il pulsante:
//  1. si rilegge la scheda di QUEL lavoro dal server (mai i dati mandati dal browser), e solo se è sua
//     (l'admin le vede tutte, come in /api/agente/stato);
//  2. l'attività si iscrive come fa il flusso 20: nascosta, senza accesso, col suo link col codice
//     (lib/agenzia/nuova-attivita.ts). Premere due volte non crea un doppione: ridà lo stesso link;
//  3. partono gli stessi passi del modulo 12 (lib/agenzia/dopo-iscrizione.ts), e Nicola riceve l'avviso;
//  4. all'agente torna il link del preventivo da mandare al titolare. Il sito non manda niente da solo.
// Il pagamento, per ora, è in contanti (lib/agenzia/pagamento-servizi.ts).
//
// 27/11/2026 02:26 — Nicola: «bisogna selezionare di che abbonamento ha scelto l'imprenditore», e «in automatico
// deve sbloccarsi la pagina del venditore in base all'abbonamento». L'agente sceglie Base, Business o Premium
// prima del «Sì»; la scelta va sul preventivo (il link si apre su quella fascia) e la pagina del negozio si
// sblocca subito in quella fascia, fino alla disdetta: i contanti si ritirano al primo servizio
// (lib/agenzia/abbonamento-contanti.ts, migrazione 999).

import { NextResponse, after } from 'next/server';
import { z } from 'zod';
import { ApiErrors } from '@/lib/api/responses';
import { CorpoTroppoGrande, jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';
import { logger } from '@/lib/logger';
import { getAdminSupabase } from '@/lib/supabase/server';
import { notifyAdmins } from '@/lib/stripe/webhook/comune';
import { conAgente } from '@/lib/agenti/rotta';
import { leggiLavoro } from '@/lib/agenti/n8n';
import { normalizza } from '@/lib/agenti/scheda';
import { attivitaDallaScheda, indirizzoCerto, linkDelPreventivo, nomeNonValido, segnaChiHaPortatoIlCliente, segnaIServiziScelti, stessoIndirizzo } from '@/lib/agenti/aggiungi';
import { completaDopoIlSi, conSitoConfermato, schedaConLAd } from '@/lib/agenti/completa-dopo';
import type { RispostaPulita, Scheda } from '@/lib/agenti/scheda';
import type { NuovaAttivita } from '@/lib/agenzia/nuova-attivita';
import { ETICHETTE_SERVIZI, ServiziFacoltativi } from '@/lib/agenzia/servizi-scelti';

import { posizioneDallaMappa } from '@/lib/agenti/clienti';
import { attivitaGiaIscritta, iscriviAttivita } from '@/lib/agenzia/nuova-attivita';
import { avviaDopoLIscrizione } from '@/lib/agenzia/dopo-iscrizione';
import { instagramDelTitolare, schedaGoogleDelTitolare } from '@/lib/agenzia/indizi-del-titolare';
import { instagramPerIlFlusso } from '@/lib/agenti/conferma-ad';
import { FASCE, type Abbonamento } from '@/lib/agenzia/preventivo';
import { sbloccaInContanti, sbloccoRiuscito, segnaLaSceltaSulPreventivo } from '@/lib/agenzia/abbonamento-contanti';
import { pagamentoOnlineAttivo } from '@/lib/agenzia/pagamento-servizi';
import { PERCENTO_SUL_VENDUTO, SCELTE_INGRESSO, SOLO_MYCITY, colonnaSuMyCityPresente, leggiSceltaMyCity, segnaSuMyCity } from '@/lib/agenzia/solo-mycity';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// 2/12/2026 — La risposta arriva in pochi secondi; dopo, la stessa chiamata aspetta l'AD fino a 150 secondi e completa
// il negozio (lib/agenti/completa-dopo.ts).
export const maxDuration = 180;

// 28/11/2026, 01:10 e 01:25 — Nicola: il lavoro nasce dall'abbonamento «ma anche al servizio di cui ha bisogno, che
// lo selezionerà il venditore nel momento in cui seleziona l'abbonamento», fra «Foto e video, Gestione social e
// google, Gestione sitoweb, Analisi di mercato». Nessuno fuori elenco, e una nota facoltativa di 200 caratteri senza
// contatti (lib/agenzia/servizi-scelti.ts).
//
// 1/12/2026 — Nicola: «si può inserire solamente il negozio dentro My City senza dover offrire i servizi».
// 2/12/2026 — Nicola: «si può selezionare MyCity o i servizi, ma uno non esclude l'altro», e «se il venditore non ha
// selezionato i servizi il cliente deve poterli selezionare». Tre scelte indipendenti (lib/agenzia/scelte-del-venditore.ts):
//  · `mycity`: su MyCity sì o no;
//  · `fascia`: Base, Business, Premium, o `null` (nessun abbonamento: se vuole, lo sceglie il titolare dal link);
//  · `servizi`: facoltativi, solo con un abbonamento; senza, li sceglie il titolare dal link.
// Serve almeno MyCity o un abbonamento. La pagina di prima mandava `fascia: 'gratis'` («Solo MyCity») o una fascia coi
// servizi e senza `mycity`: valgono ancora, come MyCity sì senza abbonamento, e come abbonamento con MyCity non detto.
const Richiesta = z.object({
  lavoro: z.string().uuid('Codice del lavoro non valido.'),
  mycity: z.boolean().optional(),
  fascia: z.enum(SCELTE_INGRESSO, { message: 'Scegli l’abbonamento che ha scelto il titolare.' }).nullable().optional(),
  // 28/11/2026 — Il sito trovato solo dal nome che il titolare ha confermato davanti all'agente («è il nostro»).
  sitoConfermato: z.string().trim().max(600).optional(),
}).and(ServiziFacoltativi).transform((d, ctx) => {
  const gratisDiPrima = d.fascia === SOLO_MYCITY;
  const fascia = d.fascia && d.fascia !== SOLO_MYCITY ? d.fascia : null;
  const mycity = gratisDiPrima ? true : d.mycity ?? null;
  if (!fascia && mycity !== true) {
    ctx.addIssue({ code: 'custom', message: mycity === false ? 'Senza MyCity serve un abbonamento: scegli quello che ha detto il titolare.' : 'Scegli l’abbonamento che ha scelto il titolare, o mettilo su MyCity.' });
    return z.NEVER;
  }
  // I servizi valgono solo con un abbonamento.
  return { lavoro: d.lavoro, mycity, fascia, servizi: fascia ? d.servizi : [], nota: fascia ? d.nota : null, sitoConfermato: d.sitoConfermato };
});

/**
 * Da dove viene l'attività già iscritta: dalla stessa scheda (lo stesso agente che preme di nuovo), da un'iscrizione
 * rimasta a metà (nessun link), o da un'altra parte (un'altra scheda, il modulo 12). Nel dubbio, «altra».
 */
async function schedaDelGia(admin: ReturnType<typeof getAdminSupabase>, idAttivita: string, lavoro: string): Promise<'stessa' | 'senza-link' | 'altra'> {
  try {
    const { data, error } = await admin.from('preventivi_con_codice').select('lavoro').eq('seller_id', idAttivita).maybeSingle();
    if (error) return 'altra';
    if (!data) return 'senza-link';
    return String((data as { lavoro?: unknown }).lavoro ?? '').toLowerCase() === lavoro.toLowerCase() ? 'stessa' : 'altra';
  } catch {
    return 'altra';
  }
}

/**
 * La fascia di un abbonamento ancora in corso (contanti o online), o `null`. Una lettura caduta vale `null`: serve solo
 * a non dire «nessun abbonamento» a Nicola quando ce n'è uno (collaudo del 2/12).
 */
async function abbonamentoInCorso(admin: ReturnType<typeof getAdminSupabase>, idAttivita: string): Promise<Abbonamento | null> {
  try {
    const { data, error } = await admin.from('abbonamenti_servizi').select('fascia').eq('seller_id', idAttivita).in('stato', ['active', 'past_due']).limit(1);
    const fascia = error ? null : (data?.[0] as { fascia?: unknown } | undefined)?.fascia;
    return typeof fascia === 'string' && fascia in FASCE ? (fascia as Abbonamento) : null;
  } catch {
    return null;
  }
}

/** Un lavoro dopo la risposta. Fuori da una richiesta (le prove) `after` non c'è: si lancia e basta. */
const dopoLaRisposta = (fn: () => Promise<void>) => {
  try {
    after(fn);
  } catch {
    void fn();
  }
};

export const POST = conAgente({ name: 'agente-aggiungi', max: 20, windowMs: 60 * 60_000 }, async ({ req, email, profile }) => {
  let corpo: unknown;
  try {
    corpo = await jsonRichiesta(req, TETTO_JSON);
  } catch (errore) {
    if (errore instanceof CorpoTroppoGrande) return ApiErrors.payloadTooLarge(errore.message);
    return ApiErrors.invalidRequest('Richiesta non leggibile');
  }
  const esito = Richiesta.safeParse(corpo);
  if (!esito.success) return ApiErrors.invalidRequest(esito.error.issues[0]?.message ?? 'Dati non validi');
  const dati = esito.data;

  // 1. La scheda di quel lavoro, letta dal server, e solo se è dell'agente (o di Nicola).
  const r = await leggiLavoro(esito.data.lavoro);
  if (r.stato === 'sconosciuto') {
    // n8n giù o collegamento spento: non è «scheda non trovata», è «riprova» (collaudo del 27/11).
    if (r.errore && /non risponde|non acceso|ha risposto 5\d\d/.test(r.errore)) return ApiErrors.unavailable('Non riesco a leggere la scheda in questo momento. Riprova fra poco.');
    return ApiErrors.notFound(r.errore ?? 'Scheda non trovata.');
  }
  if (profile?.role !== 'admin' && r.venditore !== email) return ApiErrors.notFound('Scheda non trovata.');
  // 2/12/2026 — Nicola: il pulsante «deve essere velocissimo, meno di 10 secondi, perché non abbiamo tempo di analizzare».
  // Prima si aspettava la scheda finita (collaudo del 27/11: il tipo e l'indirizzo dell'AD spesso mancano). Adesso, a
  // scheda in corso, l'attività nasce dalla prima scheda: nome, indirizzo e tipo letti dal link e dalla mappa libera.
  // Se il tipo manca nasce «negozio». Quando l'AD finisce, il tipo, l'indirizzo e il sito arrivano al negozio da soli,
  // dopo la risposta (lib/agenti/completa-dopo.ts), e solo dopo parte il flusso 16.
  const prima = normalizza(r.prima);
  if (!prima) return ApiErrors.unavailable('La scheda di questo lavoro non si legge.');
  const inCorso = r.stato === 'in_corso';
  let scheda: Scheda = prima;
  let ad: RispostaPulita | null = null;
  // 28/11/2026 — Il sito trovato dall'AD (o in una pagina che l'AD ha visto) si apre e arriva al negozio. Dal 2/12 si apre
  // dopo la risposta: aprire pagine qui poteva portare il pulsante oltre i 10 secondi (collaudo del 2/12).
  if (r.stato === 'pronta') ({ scheda, ad } = schedaConLAd(prima, r.risultato, r.avvisi ?? []));
  // Il titolare ha confermato il sito trovato solo dal nome: vale come dato dal venditore, ma solo se è proprio quello
  // che la scheda ha trovato adesso (il browser non può far entrare un indirizzo suo).
  scheda = conSitoConfermato(scheda, esito.data.sitoConfermato);
  const attivita = attivitaDallaScheda(scheda);
  if (!attivita) return ApiErrors.invalidRequest(nomeNonValido(String(scheda.nome ?? '')) ?? 'I dati della scheda non bastano per aggiungere l’attività.');

  // 2. L'iscrizione, come il flusso 20. Un'attività è riconosciuta da nome e città: se ce n'è già una con
  // lo stesso nome ma un altro indirizzo, è un omonimo e non si fonde (collaudo: due «Bar Sport»).
  const admin = getAdminSupabase();
  const gia = await attivitaGiaIscritta(admin, attivita);
  if (gia && indirizzoCerto(gia.indirizzo) && indirizzoCerto(attivita.indirizzo) && !stessoIndirizzo(gia.indirizzo, attivita.indirizzo)) {
    return ApiErrors.conflict(`Su MyCity c’è già un’attività «${attivita.nome}» con un altro indirizzo (${gia.indirizzo}). Per non mescolare due negozi diversi, scrivi a Nicola.`);
  }
  // 2/12/2026 (collaudo) — Senza la via da una delle due parti non si sa se è lo stesso posto. Prima «Piacenza» bastava a
  // fondere due «Bar Sport». Si va avanti se è la stessa scheda (lo stesso agente che preme di nuovo), o se l'iscrizione
  // è rimasta a metà, senza link: allora decide `iscriviAttivita` (la finisce, o dice che l'ha rifiutata Nicola, R11-007).
  if (gia && !(indirizzoCerto(gia.indirizzo) && indirizzoCerto(attivita.indirizzo)) && (await schedaDelGia(admin, gia.id, dati.lavoro)) === 'altra') {
    return ApiErrors.conflict(`Su MyCity c’è già un’attività «${attivita.nome}», e senza la via non so se è la stessa. Rifai la scheda col link di Google Maps, oppure scrivi a Nicola.`);
  }
  // 2/12/2026 (collaudo) — Senza la colonna della 999zm «No, solo i servizi» non si scrive, e sul link diventerebbe un sì
  // già spuntato. Si dice subito, prima di iscrivere: niente a metà.
  if (dati.mycity === false && !(await colonnaSuMyCityPresente(admin))) {
    return ApiErrors.unavailable('«No, solo i servizi» si potrà segnare dopo un aggiornamento del database che fa Nicola. Per ora non aggiungere questa attività: scrivi a Nicola.');
  }
  const fatto = await iscriviAttivita(admin, attivita, await posizioneDallaMappa(admin, scheda.linkMaps));
  if (!fatto.ok) {
    if (fatto.motivo === 'gia-con-accesso') {
      // 28/11/2026 (onda 3, R11-002) — Un preventivo chiuso da Nicola non è «già accettato»: il titolare non è dentro.
      if (fatto.perche === 'preventivo-chiuso') return ApiErrors.conflict('Il preventivo di questa attività l’ha chiuso Nicola: non è su MyCity. Per riaprirlo scrivi a Nicola.');
      // R11-007 — Un'attività rimasta a metà e rifiutata da Nicola in Admin → Utenti: non è su MyCity.
      if (fatto.perche === 'rifiutata') return ApiErrors.conflict('Nicola ha rifiutato questa attività in Admin → Utenti: non è su MyCity e da qui non si riapre. Se va ripresa, scrivi a Nicola.');
      return ApiErrors.conflict('Questa attività ha già accettato il preventivo: è già su MyCity.');
    }
    if (fatto.motivo === 'omonimo') {
      logger.warn('[agente-aggiungi] omonimo con un’altra via: non iscritta', { dettaglio: fatto.dettaglio });
      return ApiErrors.conflict(`Su MyCity c’è già un’attività «${attivita.nome}» con un altro indirizzo. Per non mescolare due negozi diversi, scrivi a Nicola.`);
    }
    logger.error('[agente-aggiungi] iscrizione non riuscita', { dettaglio: fatto.dettaglio });
    return ApiErrors.unavailable('Non sono riuscito ad aggiungere l’attività. Riprova fra poco.');
  }
  const link = await linkDelPreventivo(admin, fatto.id);

  // 27/11/2026 — Chi l'ha portato (999c): la pagina dell'agente sa quando il titolare conferma, l'ordine di SDG dice l'agente.
  const portato = await segnaChiHaPortatoIlCliente(admin, fatto.id, { lavoro: dati.lavoro, agenteEmail: email });
  if (!portato) logger.warn('[agente-aggiungi] agente non scritto sul preventivo: controlla la migrazione 999c', { id: fatto.id });

  // Gli stessi passi del modulo 12 (passo 3). 28/11/2026 — Il profilo Instagram e il link della scheda Google vanno al
  // flusso 16 come indizi, come quelli del modulo /sell. 2/12/2026 — Tutto dopo la risposta, coi dati finali dell'AD.
  const avvia = () => dopoLaRisposta(() => completaDopoIlSi({
    admin, lavoro: dati.lavoro, idAttivita: fatto.id, attivita, scheda, inCorso, ad, sitoConfermato: esito.data.sitoConfermato,
    avvia: async (finale: NuovaAttivita, sito: string | null, schedaFinale: Scheda) => {
      const instagram = instagramDelTitolare(instagramPerIlFlusso(schedaFinale));
      const googleMaps = schedaGoogleDelTitolare(schedaFinale.linkMaps);
      const indizi = { ...(instagram ? { instagram } : {}), ...(googleMaps ? { google_maps: googleMaps } : {}) };
      const lavori: Promise<void>[] = [];
      avviaDopoLIscrizione(admin, { ...fatto, sito: fatto.sito ?? sito }, finale, { dalModulo12: false, dopo: (fn) => { lavori.push(fn()); }, indizi });
      await Promise.all(lavori);
    },
  }));

  // 2/12/2026 — Su MyCity sì o no, se l'agente l'ha detto (lib/agenzia/solo-mycity.ts): approvato, il negozio si vede
  // sul marketplace solo col sì. Il titolare lo trova segnato sul link e non lo cambia.
  const mycity = dati.mycity;
  // Collaudo del 2/12: un secondo «Sì» che gira il negozio da MyCity sì a no (o il contrario) va detto a Nicola.
  const mycityPrima = mycity === null || fatto.nuova ? null : (await leggiSceltaMyCity(admin, fatto.id)).suMyCity;
  const mycityCambiata = mycityPrima !== null && mycityPrima !== mycity;
  const mycitySegnato = mycity === null ? true : await segnaSuMyCity(admin, fatto.id, mycity, { conAbbonamento: dati.fascia !== null });
  if (!mycitySegnato) logger.warn('[agente-aggiungi] scelta su MyCity non scritta', { id: fatto.id, mycity });
  const avvisoMyCity = mycitySegnato
    ? ''
    : mycity
      ? ' ATTENZIONE: il segno «su MyCity» non si è scritto: sistemalo a mano, sennò senza abbonamento il negozio resta nascosto anche dopo l’approvazione.'
      : ' ATTENZIONE: il segno «non su MyCity» non si è scritto: approvato, si vedrebbe sul marketplace col suo abbonamento.';
  const avvisoCambio = mycityCambiata ? ` Prima era ${mycityPrima ? 'su MyCity' : 'solo coi servizi, fuori dal marketplace'}: ora ${mycity ? 'è su MyCity' : 'NON va sul marketplace'}.` : '';

  // 1/12/2026 — «Solo MyCity»: nessun abbonamento da sbloccare, nessun servizio. Il negozio si vedrà anche senza
  // abbonamento, dopo l'approvazione di Nicola; il titolare entra confermando dal link. 2/12: dal link può aggiungere
  // un abbonamento e i servizi, perché il venditore li ha lasciati vuoti.
  if (dati.fascia === null) {
    try {
      const tolta = await admin.from('preventivi_con_codice').update({ fascia_scelta: null }).eq('seller_id', fatto.id).eq('stato', 'aperto');
      if (tolta?.error) logger.warn('[agente-aggiungi] fascia di prima non tolta dal preventivo', { id: fatto.id, message: tolta.error.message });
    } catch (e) {
      logger.warn('[agente-aggiungi] fascia di prima non tolta dal preventivo', { id: fatto.id, errore: String(e) });
    }
    await segnaIServiziScelti(admin, fatto.id, { servizi: [], nota: null });
    // Collaudo del 2/12 (c'era dall'1/12): un abbonamento in contanti sbloccato da un «Sì» di prima non si ferma da qui,
    // perché fermare un abbonamento lo decide Nicola. Ma l'avviso non deve dire «nessun abbonamento» se ce n'è uno.
    const ancoraInCorso = fatto.nuova ? null : await abbonamentoInCorso(admin, fatto.id);
    avvia();
    logger.info('[agente-aggiungi] attività aggiunta solo su MyCity, gratis', { id: fatto.id, nuova: fatto.nuova, conLink: Boolean(link), segnato: mycitySegnato });
    const avvisatoGratis = await notifyAdmins(
      `${attivita.nome}: entra su MyCity gratis, senza servizi`,
      `L'agente ${email} ha premuto «Aggiungi attività» e ha scelto «Solo MyCity»: nessun abbonamento, nessun servizio. `
        + `Quando il titolare conferma dal link, il negozio arriva fra quelli da approvare; approvato, si vede sul marketplace anche senza abbonamento e vende col ${PERCENTO_SUL_VENDUTO}. `
        // 3/12/2026 — Nicola: «il cliente non può cambiare ciò che aveva selezionato il venditore» (lib/agenzia/scelte-del-venditore.ts).
        + 'Dal link il titolare non può aggiungere un abbonamento: se poi lo vuole, lo sceglie dalla sua pagina.'
        + (ancoraInCorso ? ` ATTENZIONE: risulta ancora in corso il suo abbonamento ${FASCE[ancoraInCorso].nome}, sbloccato prima: da qui non si ferma. Se non lo vuole più, fermalo tu.` : '')
        + avvisoCambio
        + avvisoMyCity,
      '/admin/preventivi',
      { unaVoltaPer: fatto.nuova ? `agente-aggiungi:${fatto.id}` : `agente-aggiungi:${fatto.id}:${SOLO_MYCITY}:${new Date().toISOString()}` },
    ).then(() => true, (e: unknown) => {
      logger.warn('[agente-aggiungi] avviso a Nicola non partito', { id: fatto.id, errore: String(e) });
      return false;
    });
    return NextResponse.json(
      { ok: true, data: { nome: attivita.nome, nuova: fatto.nuova, link, avvisato: avvisatoGratis, avvisoDovuto: true, fascia: SOLO_MYCITY, mycity: true, sbloccata: false, giaOnline: false, segnato: mycitySegnato } },
      { status: fatto.nuova ? 201 : 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // 2-bis. L'abbonamento scelto: sul preventivo, e la pagina del negozio si sblocca in quella fascia.
  const fascia = dati.fascia;
  const segnata = await segnaLaSceltaSulPreventivo(admin, fatto.id, fascia);
  if (!segnata) logger.warn('[agente-aggiungi] scelta non scritta sul preventivo', { id: fatto.id, fascia });
  // 28/11/2026 — Quali servizi gli servono (999h): passano nell'ordine di SDG all'accettazione.
  const scelti = { servizi: dati.servizi, nota: dati.nota };
  const serviziSegnati = await segnaIServiziScelti(admin, fatto.id, scelti);
  if (!serviziSegnati) logger.warn('[agente-aggiungi] servizi scelti non scritti sul preventivo: controlla la migrazione 999h', { id: fatto.id });
  // 28/11/2026 (onda 3, R11-004) — Al primo abbonamento di un'attività che c'era già, scheda e pagella si aprono
  // come col primo pagamento online. Per un'attività che nasce adesso no: parte il flusso 16 (qui sotto).
  // 4/12/2026 — Col pagamento online acceso non si sblocca in contanti: la pagina la sblocca il webhook di Stripe quando
  // il titolare paga dal link, come all'accettazione (lib/agenzia/preventivo-col-codice.ts). Un abbonamento in contanti
  // aperto qui farebbe rispondere alla cassa «Hai già un abbonamento attivo».
  const pagaOnline = pagamentoOnlineAttivo();
  const sblocco = pagaOnline ? null : await sbloccaInContanti(admin, fatto.id, fascia, { apriSchedaEPagella: !fatto.nuova, dopo: dopoLaRisposta });
  if (sblocco && !sbloccoRiuscito(sblocco)) logger.error('[agente-aggiungi] pagina del negozio non sbloccata', { id: fatto.id, fascia, dettaglio: sblocco.dettaglio });
  logger.info('[agente-aggiungi] attività aggiunta', { id: fatto.id, nuova: fatto.nuova, conLink: Boolean(link), fascia, sblocco: sblocco?.esito ?? 'online' });

  // 3. Gli stessi passi del modulo 12, e l'avviso a Nicola (una volta per attività).
  avvia();
  let avvisato = false;
  const nomeFascia = FASCE[fascia].nome;
  const fasciaCambiata = sblocco?.esito === 'cambiata';
  // Collaudo del 27/11: anche su un'attività che c'era già (modulo 12, o fermata da Nicola per mancato
  // pagamento) una pagina che si sblocca adesso va detta a Nicola, sennò «se non paga, fermalo tu» si annulla.
  const sbloccataOra = sblocco?.esito === 'sbloccata';
  // 2/12/2026 — Anche un segno su MyCity non scritto va detto a Nicola, sennò lo scopre solo dalla vetrina.
  // 3/12 (collaudo) — Un abbonamento non scritto sul preventivo, con MyCity sì, fa del link un «Solo MyCity» fermo.
  const avvisoDovuto = fatto.nuova || fasciaCambiata || sbloccataOra || !mycitySegnato || mycityCambiata || !segnata;
  const avvisoPreventivo = segnata
    ? ''
    : ` ATTENZIONE: il ${nomeFascia} non si è scritto sul link del titolare${mycity === true ? ': il link lo farebbe entrare su MyCity gratis, senza abbonamento' : ''}. Fai ripremere «Aggiungi attività» o sistemalo a mano.`;
  if (avvisoDovuto) {
    const pagina = !sblocco
      ? `La sua pagina si sblocca col ${nomeFascia} quando il titolare paga online dal link del preventivo.`
      : sblocco.esito === 'gia-online'
        ? `Ha già un abbonamento ${FASCE[sblocco.fascia].nome} pagato online: quello resta.`
        : sbloccoRiuscito(sblocco)
          ? `La sua pagina è sbloccata col ${nomeFascia}, fino alla disdetta: i contanti si ritirano al primo servizio. Se non paga, fermalo tu.`
          : `ATTENZIONE: la sua pagina NON si è sbloccata col ${nomeFascia}: sistemalo a mano.`;
    avvisato = await notifyAdmins(
      fasciaCambiata
        ? `${attivita.nome}: l'abbonamento passa dal ${FASCE[sblocco.da].nome} al ${nomeFascia}`
        : fatto.nuova
          ? `${attivita.nome} ha detto sì col ${nomeFascia}: attività aggiunta dall'agente`
          : sbloccataOra
            ? `${attivita.nome}: la pagina si è sbloccata di nuovo col ${nomeFascia}`
            : mycityCambiata
              ? `${attivita.nome}: ${mycity ? 'ora va su MyCity' : 'ora solo i servizi, fuori dal marketplace'}`
              : `${attivita.nome}: l'agente ha ripremuto «Aggiungi attività» col ${nomeFascia}`,
      `L'agente ${email} ha premuto «Aggiungi attività» e ha scelto il ${nomeFascia}`
        + (mycity === true ? `, e il negozio su MyCity (approvato, vende col ${PERCENTO_SUL_VENDUTO})` : mycity === false ? ', solo i servizi: il negozio NON va sul marketplace' : '')
        + `. ${scelti.servizi.length ? `Servizi scelti: ${scelti.servizi.map((x) => ETICHETTE_SERVIZI[x]).join(', ')}` : 'Servizi: nessuno segnato, li sceglie il titolare dal link'}${scelti.nota ? ` (nota dell'agente: «${scelti.nota}»)` : ''}. ${pagina} `
        + `Il negozio è iscritto, nascosto e senza accesso finché il titolare non accetta il preventivo; il link lo trovi in Admin → Preventivi col link.${avvisoCambio}${avvisoMyCity}${avvisoPreventivo}`,
      '/admin/preventivi',
      // Una volta per attività alla nascita; ogni cambio di fascia e ogni nuovo sblocco ha il suo avviso.
      { unaVoltaPer: fatto.nuova ? `agente-aggiungi:${fatto.id}` : `agente-aggiungi:${fatto.id}:${sblocco?.esito ?? 'online'}:${fascia}:${String(mycity)}:${new Date().toISOString()}` },
    ).then(() => true, (e: unknown) => {
      logger.warn('[agente-aggiungi] avviso a Nicola non partito', { id: fatto.id, errore: String(e) });
      return false;
    });
  }

  // 4. Il link da mandare al titolare.
  return NextResponse.json(
    { ok: true, data: { nome: attivita.nome, nuova: fatto.nuova, link, avvisato, avvisoDovuto, fascia, mycity, sbloccata: sblocco !== null && sbloccoRiuscito(sblocco), giaOnline: sblocco?.esito === 'gia-online', pagaOnline, segnato: mycitySegnato } },
    { status: fatto.nuova ? 201 : 200, headers: { 'Cache-Control': 'no-store' } },
  );
});
