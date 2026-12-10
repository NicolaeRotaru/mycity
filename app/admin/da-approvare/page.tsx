import { RichiesteDeiNegozi } from '@/components/admin/RichiesteDeiNegozi';
import { SchedeDalleFoto } from '@/components/admin/SchedeDalleFoto';

/**
 * DA APPROVARE — Nicola, 9/12/2026 sera: «io approvo tutto e tu glielo metti da solo nella sua pagina», in una
 * pagina sola. Qui c'è tutto quello che i negozi hanno chiesto e che aspetta il suo sì: le richieste scritte all'AD
 * e i prodotti dalle foto. Sono le stesse liste delle pagine «Richieste dei negozi» e «Schede dalle foto», con le
 * stesse rotte e le stesse regole: questa pagina le mette una sotto l'altra e basta.
 */
export default function DaApprovare() {
  return (
    <div className="max-w-4xl p-4">
      <h1 className="font-serif text-2xl font-extrabold text-ink-900">Da approvare</h1>
      <p className="mt-1 text-sm text-ink-600">
        Qui c&apos;è tutto quello che i negozi hanno chiesto e che aspetta il tuo sì. L&apos;AD l&apos;ha già preparato: al tuo «Approva» il
        lavoro entra da solo nella pagina del negozio, e il negozio riceve l&apos;avviso. Non devi mandare niente su WhatsApp.
      </p>
      <nav className="mt-3 flex flex-wrap gap-2 text-sm" aria-label="Sezioni della pagina">
        <a href="#richieste-dei-negozi" className="rounded-full border border-cream-300 px-3 py-1 font-semibold text-ink-700 hover:bg-cream-100">
          Richieste dei negozi
        </a>
        <a href="#schede-dalle-foto" className="rounded-full border border-cream-300 px-3 py-1 font-semibold text-ink-700 hover:bg-cream-100">
          Schede dalle foto
        </a>
      </nav>
      <div className="mt-6 space-y-10">
        <RichiesteDeiNegozi sezione />
        <SchedeDalleFoto sezione />
      </div>
    </div>
  );
}
