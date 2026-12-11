import { NextResponse } from 'next/server';
import { getStripe, isStripeConfigured } from '@/lib/stripe/client';
import { env } from '@/lib/env';
import { logger } from '@/lib/logger';
import { withAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors } from '@/lib/api/responses';
import { ABBONAMENTO_NEGOZI_ACCESO } from '@/lib/funzioni-al-lancio';
import { abbonamentoInCorso, portaleApribile } from '@/lib/abbonamento-portale';

export const runtime = 'nodejs';

/**
 * Apre il Billing Portal Stripe per il venditore: da lì può aggiornare la carta,
 * scaricare le fatture o disdire l'abbonamento mensile. Richiede un
 * stripe_customer_id già creato (cioè un abbonamento attivato almeno una volta).
 * Rate limit: 10 / 10 min per utente.
 */
export const POST = withAuthRateLimit(
  { name: 'seller-subscription-portal', max: 10, windowMs: 10 * 60_000 },
  async ({ user, supaUtente }): Promise<NextResponse> => {
    // 31/10/2026 — L'abbonamento dei negozi è sospeso al lancio
    // (ABBONAMENTO_NEGOZI_ACCESO, lib/funzioni-al-lancio.ts): niente pagamenti
    // chiesti al negozio, anche con le chiavi Stripe presenti. Qui conta solo
    // l'abbonamento: il portale non apre altre casse.
    // Lo spento blocca le richieste di soldi nuove, non la porta per uscire: chi
    // ha già un abbonamento in corso deve poterlo disdire anche adesso (il
    // controllo è più sotto, dopo la lettura del profilo).
    if (!isStripeConfigured()) return ApiErrors.unavailable('Pagamenti non disponibili al momento.');

    // onda3 R17-009 — Il client di chi ha chiamato, gettone o cookie che sia (lib/api/middleware.ts).
    const { data: profile } = await supaUtente
      .from('profiles')
      .select('stripe_customer_id, subscription_status')
      .eq('id', user.id)
      .single();

    // R10-021 — La regola sta in lib/abbonamento-portale.ts: la legge anche il bottone.
    if (!ABBONAMENTO_NEGOZI_ACCESO && !abbonamentoInCorso(profile?.subscription_status)) {
      return ApiErrors.unavailable('L’abbonamento dei negozi non è attivo al momento.');
    }

    // Il cliente Stripe nasce al primo clic su «attiva»: chi abbandona la cassa ha il
    // customer id ma nessun abbonamento. Conta lo stato, con la stessa regola del bottone.
    if (!profile?.stripe_customer_id || !portaleApribile(profile.subscription_status)) {
      return ApiErrors.invalidRequest('Nessun abbonamento da gestire.');
    }

    const stripe = getStripe();
    try {
      const session = await stripe.billingPortal.sessions.create({
        customer: profile.stripe_customer_id,
        return_url: `${env.appUrl()}/seller/dashboard`,
      });
      return NextResponse.json({ url: session.url }, { status: 200 });
    } catch (e) {
      logger.error('[seller-subscription] creazione billing portal fallita', e);
      return ApiErrors.internal('Errore nell’apertura del portale.');
    }
  },
);
