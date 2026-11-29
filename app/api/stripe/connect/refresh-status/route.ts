import { NextResponse } from 'next/server';
import { getStripe, isStripeConfigured } from '@/lib/stripe/client';
import { applyConnectAccountStatus, spegniIlContoNonValido } from '@/lib/stripe/payout';
import { logger } from '@/lib/logger';
import { withAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors } from '@/lib/api/responses';
import { contoSconosciutoAStripe, eChiaveDiProva, FRASE_CONTO_SCONOSCIUTO_ALLA_CHIAVE_DI_PROVA } from '@/lib/stripe/conto-di-prova';

export const runtime = 'nodejs';

/**
 * Risincronizza lo stato Connect del seller leggendolo DIRETTAMENTE da Stripe
 * (accounts.retrieve) e scrivendo i flag su `profiles`.
 *
 * Serve come fallback quando il webhook `account.updated` non arriva (es.
 * endpoint webhook non iscritto agli eventi Connect) o è in ritardo: senza
 * questo il seller resterebbe bloccato su "Completa configurazione pagamenti"
 * pur avendo completato l'onboarding. Chiamata al rientro dall'onboarding
 * (return_url) e dal bottone "Aggiorna stato" in Guadagni.
 */
// Rate limit: 20 / 10 min per seller.
export const POST = withAuthRateLimit({ name: 'stripe-connect-refresh', max: 20, windowMs: 10 * 60_000 }, async ({ user, supaUtente }): Promise<NextResponse> => {
  if (!isStripeConfigured()) return ApiErrors.unavailable('Stripe non configurato');

  // onda3 R17-009 — Il client di chi ha chiamato, gettone o cookie che sia (lib/api/middleware.ts).
  const { data: profile, error: pErr } = await supaUtente
    .from('profiles')
    .select('stripe_account_id')
    .eq('id', user.id)
    .single();
  if (pErr || !profile) return ApiErrors.notFound('Profilo non trovato.');

  if (!profile.stripe_account_id) {
    return NextResponse.json(
      { connected: false, charges_enabled: false, payouts_enabled: false, details_submitted: false },
      { status: 200 },
    );
  }

  try {
    const acct = await getStripe().accounts.retrieve(profile.stripe_account_id);
    // 5/11/2026 — Se la scrittura cade (o nessun profilo porta quel conto) non
    // si risponde coi valori di Stripe come se fosse tutto registrato.
    const scritto = await applyConnectAccountStatus(acct);
    if (scritto.error || scritto.righe === 0) {
      logger.error('[stripe] stato del conto non registrato sul profilo', {
        accountId: acct.id, message: (scritto.error as { message?: string } | null)?.message ?? 'nessuna riga aggiornata',
      });
      return ApiErrors.unavailable('Non sono riuscito a registrare lo stato del collegamento: riprova fra poco.');
    }
    return NextResponse.json(
      {
        connected: true,
        charges_enabled: !!acct.charges_enabled,
        payouts_enabled: !!acct.payouts_enabled,
        details_submitted: !!acct.details_submitted,
        currently_due: acct.requirements?.currently_due ?? [],
        disabled_reason: acct.requirements?.disabled_reason ?? null,
      },
      { status: 200 },
    );
  } catch (err) {
    // 28/11/2026 (onda 2, R05-009) — Con la chiave di prova il conto vero del profilo non esiste per
    // Stripe: «Aggiorna stato» rispondeva 500 «Errore Stripe», e la persona non sapeva perché. È lo
    // stesso caso del freno del collegamento (lib/stripe/conto-di-prova.ts): la stessa frase.
    if (contoSconosciutoAStripe(err) && eChiaveDiProva()) {
      logger.warn('[stripe] connect refresh-status: conto del profilo sconosciuto alla chiave di prova', { userId: user.id });
      return ApiErrors.conflict(FRASE_CONTO_SCONOSCIUTO_ALLA_CHIAVE_DI_PROVA);
    }
    // 28/11/2026 (onda 3, R18-001) — Con le chiavi vere un conto sconosciuto non esiste davvero (nato
    // con le chiavi di prova, o tolto dalla piattaforma): non è un guasto da ritentare. I flag del
    // profilo si spengono (`spegniIlContoNonValido`), così il bonifico aspetta il nuovo collegamento
    // invece di fallire ogni 15 minuti, e il negozio rivede «Collega Stripe», che ne crea uno nuovo.
    // La risposta è uno stato, non un errore: «non collegato», con il perché.
    if (contoSconosciutoAStripe(err)) {
      await spegniIlContoNonValido(profile.stripe_account_id);
      return NextResponse.json(
        {
          connected: false,
          charges_enabled: false,
          payouts_enabled: false,
          details_submitted: false,
          conto_non_valido: true,
          messaggio: 'Stripe non riconosce più il conto collegato al tuo profilo: premi «Collega Stripe» per collegarne uno nuovo.',
        },
        { status: 200 },
      );
    }
    logger.error('[stripe] connect refresh-status failed', err);
    return ApiErrors.internal('Errore Stripe');
  }
});
