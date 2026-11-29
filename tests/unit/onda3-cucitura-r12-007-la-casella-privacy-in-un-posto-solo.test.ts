import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { recapitoDallaRisposta } from "@/lib/legal/titolare";

/**
 * 28/11/2026 (onda3 R12-007, cucitura B) — LA CASELLA PRIVACY SI COSTRUISCE IN UN POSTO SOLO.
 *
 * Queste due prove stavano dentro chi-vuole-cancellarsi-trova-una-strada-che-funziona.test.ts, che
 * esegue le rotte vere (account, contatti) e il giro notturno con un database finto: una scansione
 * del sorgente e una funzione pura in mezzo a quasi mille righe di rotte e di notti. Le asserzioni
 * sono le stesse, spostate qui così come erano. La terza parte tiene il confine: la prova delle rotte
 * non torna a scansionare il sorgente.
 */

describe("nessuna pagina costruisce la casella privacy di ripiego", () => {
  it("niente mailto scritto a mano sulla casella di ripiego, in nessuna pagina", () => {
    // R11-002 — Si guardano anche components/ e i .ts di app/ e di lib/, e anche la concatenazione
    // («mailto:» + emailPrivacy), non solo il modello con ${…}.
    const MAILTO_A_MANO = /mailto:(?:\$\{[^}]*|['"`]\s*\+\s*[\w.()]*)emailPrivacy/;
    // Unico posto dove il mailto della casella si costruisce, e solo quando la casella vera è
    // configurata (`emailPrivacyConfigurata`): è recapitoPrivacy() stessa, quella che gli altri devono usare.
    const LA_FUNZIONE_CHE_LO_COSTRUISCE = path.join("lib", "legal", "titolare.ts");
    const colpevoli: string[] = [];
    const visita = (d: string, estensioni: string[]) => {
      for (const n of readdirSync(d)) {
        const p = path.join(d, n);
        if (statSync(p).isDirectory()) visita(p, estensioni);
        else if (path.relative(process.cwd(), p) === LA_FUNZIONE_CHE_LO_COSTRUISCE) continue;
        else if (estensioni.some((e) => p.endsWith(e)) && MAILTO_A_MANO.test(readFileSync(p, "utf8"))) {
          colpevoli.push(path.relative(process.cwd(), p));
        }
      }
    };
    visita(path.join(process.cwd(), "app"), [".tsx", ".ts"]);
    visita(path.join(process.cwd(), "components"), [".tsx", ".ts"]);
    visita(path.join(process.cwd(), "lib"), [".ts"]);
    expect(colpevoli, "queste pagine mostrano un indirizzo che forse nessuno legge: usino recapitoPrivacy()").toEqual([]);
  });
});

describe("il collegamento accanto all'errore si fida solo di due forme", () => {
  it("passa una casella (mailto:) o il modulo; tutto il resto no", () => {
    const r = (href: unknown) => recapitoDallaRisposta({ error: { details: { recapito: { href, testo: "x" } } } });
    expect(r("mailto:info@mycity-marketplace.com?subject=Richiesta")?.href).toBe("mailto:info@mycity-marketplace.com?subject=Richiesta");
    expect(r("/contact")?.href).toBe("/contact");
    expect(r("javascript:alert(1)")).toBeNull();
    expect(r("https://altro.example/contact")).toBeNull();
    expect(r(42)).toBeNull();
    expect(recapitoDallaRisposta(null)).toBeNull();
    expect(recapitoDallaRisposta({ error: { details: { recapito: null } } })).toBeNull();
  });
});

describe("la prova delle rotte e della notte non scansiona il sorgente", () => {
  it("chi-vuole-cancellarsi… esegue rotte e notti; la scansione e la funzione pura stanno qui", () => {
    const grande = readFileSync("tests/unit/chi-vuole-cancellarsi-trova-una-strada-che-funziona.test.ts", "utf8");
    expect(grande).not.toMatch(/readdirSync\(|statSync\(/);
    expect(grande).not.toContain('describe("nessuna pagina costruisce la casella privacy di ripiego"');
    expect(grande).not.toContain('describe("il collegamento accanto all\'errore si fida solo di due forme"');
  });
});
