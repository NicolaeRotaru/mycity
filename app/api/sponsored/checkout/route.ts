import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getStripe, isStripeConfigured } from '@/lib/stripe/client';
import { env } from '@/lib/env';
import { logger } from '@/lib/logger';
import { withAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors } from '@/lib/api/responses';
import { ABBONAMENTO_NEGOZI_ACCESO } from '@/lib/funzioni-al-lancio';
import { jsonRichiesta, rispostaCorpoTroppoGrande, TETTO_JSON } from '@/lib/api/corpo';

export const runtime = 'nodejs';

/**
 * Acquisto di una sponsorizzazione ("In primo piano" nella ricerca) con
 * pagamento REALE via Stripe. La campagna si attiva SOLO dopo il pagamento
 * (webhook, metadata.kind=sponsored): niente più auto-attivazione gratuita.
 *
 * Prezzo: €4,99 / settimana. Durate ammesse: 1, 2, 4 settimane.
 * Rate limit: 15 / 10 min per utente.
 */
const SPONSORED_PER_WEEK_CENTS = 499;
const ALLOWED_WEEKS = [1, 2, 4];

const Body = z.object({
  productId: z.string().uuid(),
  weeks: z.number().int().refine((v) => ALLOWED_WEEKS.includes(v), 'Durata non valida'),
});

export const POST = withAuthRateLimit(
  { name: 'sponsored-checkout', max: 15, windowMs: 10 * 60_000 },
  async ({ user, req, supaUtente }): Promise<NextResponse> => {
    // 31/10/2026 — L'abbonamento e le sponsorizzate sono sospesi al lancio
    // (ABBONAMENTO_NEGOZI_ACCESO): niente pagamenti chiesti al negozio, anche con
    // le chiavi Stripe presenti.
    if (!ABBONAMENTO_NEGOZI_ACCESO) return ApiErrors.unavailable('L’abbonamento dei negozi non è attivo al momento.');
    if (!isStripeConfigured()) return ApiErrors.unavailable('Pagamenti non disponibili al momento.');

    let body: z.infer<typeof Body>;
    try {
      body = Body.parse(await jsonRichiesta(req, TETTO_JSON));
    } catch (e) {
      const troppo = rispostaCorpoTroppoGrande(e);
      if (troppo) return troppo;
      return ApiErrors.invalidRequest('Dati non validi', e instanceof Error ? e.message : undefined);
    }

    // Il prodotto deve essere del venditore corrente e in vendita.
    // onda3 R17-009 — Il client di chi ha chiamato, gettone o cookie che sia (lib/api/middleware.ts).
    const { data: product } = await supaUtente
      .from('products')
      .select('id, name, seller_id, status')
      .eq('id', body.productId)
      .single();
    if (!product || product.seller_id !== user.id) return ApiErrors.forbidden('Prodotto non valido.');
    if (product.status !== 'available') {
      return ApiErrors.invalidRequest('Il prodotto deve essere in vendita per sponsorizzarlo.');
    }

    const amountCents = body.weeks * SPONSORED_PER_WEEK_CENTS;
    // Il webhook (handleSponsoredPurchase) resta day-based: convertiamo le
    // settimane in giorni per il calcolo di start_date/end_date.
    const days = body.weeks * 7;
    // 6/9/2026 — DUE CLIC SU «METTI IN PRIMO PIANO» APRIVANO DUE PAGAMENTI.
    //
    // Qui non c'era nessuna chiave di idempotenza: la rotta gemella delle gift
    // card ce l'aveva, questa no, e ogni nuova rotta di pagamento nasceva senza.
    // Il negoziante che premeva due volte perché la pagina era lenta poteva
    // pagare 9,98 € invece di 4,99 e ritrovarsi due campagne sovrapposte sullo
    // stesso prodotto: i primi euro che un negozio spende su MyCity, il momento
    // peggiore per fargli chiedere un rimborso.
    //
    // La chiave buona la manda il browser — una per apertura del modulo,
    // rigenerata dopo ogni esito — ed è la stessa intestazione della gift card.
    // Senza intestazione si ripiega su una finestra di dieci minuti: qui il
    // ripiego non ha il rovescio che ha sui regali, perché due sponsorizzazioni
    // uguali sullo stesso prodotto nello stesso minuto non sono mai due cose
    // volute, sono un doppio tocco.
    const chiaveTentativo = (req.headers.get('idempotency-key') ?? '').trim().slice(0, 100);
    const chiaveIdempotenza = chiaveTentativo
      ? `sponsored_${user.id}_${chiaveTentativo}`
      : `sponsored_${user.id}_${product.id}_${body.weeks}_${Math.floor(Date.now() / 600_000)}`;
    const stripe = getStripe();

    try {
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        payment_method_types: ['card'],
        customer_email: user.email ?? undefined,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: 'eur',
              unit_amount: amountCents,
              product_data: {
                name: `Sponsorizzazione "In primo piano" · ${body.weeks} ${body.weeks === 1 ? 'settimana' : 'settimane'}`,
                description: product.name,
              },
            },
          },
        ],
        metadata: {
          kind: 'sponsored',
          seller_id: user.id,
          product_id: product.id,
          days: String(days),
          placement: 'search_top',
          amount_cents: String(amountCents),
        },
        success_url: `${env.appUrl()}/seller/promote?sponsor=success`,
        cancel_url: `${env.appUrl()}/seller/promote?sponsor=canceled`,
      }, { idempotencyKey: chiaveIdempotenza });
      return NextResponse.json({ url: session.url }, { status: 200 });
    } catch (e) {
      logger.error('[sponsored] creazione sessione Stripe fallita', e);
      return ApiErrors.internal('Errore nella creazione del pagamento.');
    }
  },
);
