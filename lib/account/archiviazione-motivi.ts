/**
 * I motivi dell'archivio, senza niente del server: li legge anche la pagina (la finestra «Archivia»).
 * Gli stessi quattro del vincolo `attivita_archiviate_motivo_valido` (migrazione 999zh).
 */
export const MOTIVI_ARCHIVIO = ['prezzo', 'non_interessato', 'tempi', 'altro'] as const;
export type MotivoArchivio = (typeof MOTIVI_ARCHIVIO)[number];

export const ETICHETTE_MOTIVO: Record<MotivoArchivio, string> = {
  prezzo: 'Prezzo',
  non_interessato: 'Non interessato',
  tempi: 'Tempi',
  altro: 'Altro',
};

export const NOTA_MASSIMA = 500;

export function eMotivoArchivio(x: unknown): x is MotivoArchivio {
  return typeof x === 'string' && (MOTIVI_ARCHIVIO as readonly string[]).includes(x);
}
