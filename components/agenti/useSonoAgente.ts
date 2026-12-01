'use client';

import { useEffect, useState } from 'react';

/**
 * L'account collegato è un agente attivo? — 1/12/2026.
 *
 * Nicola: l'agente deve poter entrare nella sua pagina «quando vuole, senza dover aprire ogni volta il link». La
 * risposta arriva da /api/agente/io (la tabella degli agenti il browser non la legge) e si tiene per la sessione
 * del browser, per quell'account: un caricamento di pagina non rifà la domanda. Se la memoria del browser non c'è
 * (finestra privata, dati bloccati) si chiede di nuovo e basta.
 */
const chiave = (id: string) => `mycity-agente:${id}`;

export function useSonoAgente(idUtente: string | null | undefined, daControllare: boolean): boolean {
  const [agente, setAgente] = useState(false);
  useEffect(() => {
    if (!idUtente || !daControllare) { setAgente(false); return; }
    let ricordato: string | null = null;
    try { ricordato = sessionStorage.getItem(chiave(idUtente)); } catch { /* memoria del browser chiusa */ }
    if (ricordato === '1' || ricordato === '0') { setAgente(ricordato === '1'); return; }
    let spento = false;
    fetch('/api/agente/io', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { data?: { agente?: boolean } } | null) => {
        if (spento || !d) return;
        const si = d.data?.agente === true;
        setAgente(si);
        try { sessionStorage.setItem(chiave(idUtente), si ? '1' : '0'); } catch { /* memoria del browser chiusa */ }
      })
      .catch(() => { /* rete ballerina: nessuna voce in più */ });
    return () => { spento = true; };
  }, [idUtente, daControllare]);
  return agente;
}
