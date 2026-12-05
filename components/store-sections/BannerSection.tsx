'use client';

import Image from 'next/image';
import Link from 'next/link';
import { sizedImage } from '@/lib/image-url';
import caricatoreFotoRemote from '@/lib/image-loader';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase/client';
import { ctaHref } from '@/lib/store-site';
import type { SectionConfig, SectionContext } from './SectionContext';

/** Banner: immagine grande con titolo, sottotitolo e pulsante CTA (link interno/esterno). */
export default function BannerSection({ config, ctx }: { config: SectionConfig<'banner'>; ctx: SectionContext }) {
  // 12/11/2026 (R07-023) — Il pulsante può puntare a un prodotto scelto quando era in vendita
  // e poi messo in bozza: il cliente arrivava su una scheda che non si apre. Si chiede al
  // database se il prodotto è ancora in vetrina (`prodotto_in_vetrina`, migrazione 129, aperta
  // ad anon): il pulsante verso un prodotto compare solo quando la risposta è sì. Finché la
  // risposta non c'è (anche nell'HTML del server, letto da Google e da chi non ha JavaScript)
  // il pulsante non si disegna; se la domanda cade, si lascia com'era prima.
  // (Il precarico della vetrina non lo porta: lib/queries/precarico.ts legge solo il negozio.)
  const prodottoDelPulsante = config.cta?.target.kind === 'product' ? config.cta.target.productId || null : null;
  const inVetrina = useQuery({
    queryKey: ['prodotto-in-vetrina', prodottoDelPulsante],
    enabled: !!prodottoDelPulsante,
    staleTime: 60_000,
    queryFn: async (): Promise<boolean> => {
      const { data, error } = await supabase.rpc('prodotto_in_vetrina', { p_id: prodottoDelPulsante });
      if (error) throw error;
      return data === true;
    },
  });
  const prodottoFuoriVetrina = !!prodottoDelPulsante && inVetrina.data !== true && !inVetrina.isError;

  // Senza foto il banner esce lo stesso, su fondo pieno col colore del negozio, come lo disegna
  // l'anteprima del costruttore: prima saltava tutto il blocco, e il negozio che leggeva «Sito
  // salvato!» con il banner in anteprima non sapeva che i clienti non vedevano niente. Resta
  // fuori solo il banner vuoto (né foto, né testi, né pulsante da mostrare).
  const conFoto = !!config.imageUrl;

  const overlay = config.overlay ?? 'dark';
  // Come la home e le pagine CMS: con il velo «nessuno» resta una sfumatura minima dal basso,
  // altrimenti la scritta bianca sulla foto chiara non si legge.
  const overlayClass = overlay === 'dark' ? 'bg-black/40' : overlay === 'light' ? 'bg-white/30' : 'bg-gradient-to-t from-black/45 via-black/10 to-transparent';
  const textClass = conFoto
    ? overlay === 'light' ? 'text-ink-900' : 'text-white'
    : overlay === 'dark' ? 'text-white' : 'text-ink-900';
  // Sul fondo pieno del colore del negozio il pulsante si inverte, se no sparirebbe.
  const pulsanteInverso = !conFoto && overlay === 'dark';

  const href = config.cta ? ctaHref(config.cta.target, ctx.storeId, ctx.site) : null;
  const external = config.cta?.target.kind === 'external';
  const pulsante = config.cta && href && !prodottoFuoriVetrina ? { label: config.cta.label, href } : null;
  if (!conFoto && !config.heading && !config.subheading && !pulsante) return null;
  const ctaClass = 'inline-flex items-center gap-1.5 rounded-full px-5 py-2.5 text-sm font-semibold shadow-warm transition-transform hover:-translate-y-0.5';
  const ctaStyle = pulsanteInverso ? { backgroundColor: '#fff', color: ctx.accent } : { backgroundColor: ctx.accent, color: '#fff' };
  const ombra = conFoto ? ' drop-shadow' : '';

  const testi = (
    <>
      {config.heading && <h2 className={`text-2xl sm:text-3xl font-bold font-serif${ombra}`}>{config.heading}</h2>}
      {config.subheading && <p className={`text-sm sm:text-base max-w-xl${ombra}`}>{config.subheading}</p>}
      {pulsante && (
        external ? (
          <a href={pulsante.href} target="_blank" rel="noopener noreferrer nofollow" className={ctaClass} style={ctaStyle}>
            {pulsante.label}
          </a>
        ) : (
          <Link href={pulsante.href} className={ctaClass} style={ctaStyle}>
            {pulsante.label}
          </Link>
        )
      )}
    </>
  );

  if (!conFoto) {
    const fondo = overlay === 'light' ? 'bg-cream-100' : overlay === 'none' ? 'bg-transparent' : '';
    return (
      <section
        className={`w-full overflow-hidden rounded-2xl border border-cream-300 shadow-warm ${fondo}`}
        style={overlay === 'dark' ? { backgroundColor: ctx.accent } : undefined}
      >
        <div className={`flex flex-col items-start justify-center gap-2 p-6 ${textClass}`}>{testi}</div>
      </section>
    );
  }

  return (
    <section className="relative w-full h-56 sm:h-72 overflow-hidden rounded-2xl border border-cream-300 shadow-warm">
      <Image
        src={sizedImage(config.imageUrl, 'hero')}
        alt={config.alt ?? ''}
        fill
        sizes="(max-width: 768px) 100vw, 1200px"
        loader={caricatoreFotoRemote}
        className="object-cover"
      />
      {overlayClass && <div className={`absolute inset-0 ${overlayClass}`} aria-hidden />}
      <div className={`absolute inset-0 flex flex-col items-start justify-end gap-2 p-6 ${textClass}`}>{testi}</div>
    </section>
  );
}
