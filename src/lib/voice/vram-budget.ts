/**
 * Spec 060 / T040 — budget VRAM (US5, FR-006, SC-005/SC-007).
 *
 * Quadro P2000 : 5 120 Mio totaux. Règle : les modèles PERMANENTS tiennent
 * dans 3,5 Gio (3584 Mio) ; les pics ne doivent jamais dépasser le total
 * (un pic > 5 Go = crash P2000 documenté). Ce module est la POLITIQUE PURE :
 * il décide QUELS modèles sont résidents, lesquels se chargent à la demande
 * et dans quel ordre on évince. L'adaptateur runtime (`vram-runtime.ts`)
 * exécute ces décisions sur Ollama / nvidia-smi — jamais l'inverse.
 *
 * Rôles (research.md §4) :
 *   voice  — LFM3-Audio via llama-server :8080, RÉSIDENT (hors Ollama) ;
 *   brain  — qwen3:1.7b / lfm3:1.7b : rôle par défaut, RÉSIDENT ;
 *   memory — nomic-embed-text : RÉSIDENT mais `num_gpu:0` (CPU — 274 Mo
 *            libère la VRAM pour l'inférence) ;
 *   code   — qwen2.5-coder:3b : À LA DEMANDE, keep_alive court + éviction
 *            prioritaire dès qu'un rôle résident en a besoin.
 */

export type VramRole = "voice" | "brain" | "memory" | "code";

export interface VramRolePolicy {
  role: VramRole;
  /** Nom Ollama — `voice` vit dans llama-server, pas dans ce magasin. */
  model: string | null;
  /** Résident = keep_alive "-1" ; demande = keep_alive borné puis éviction. */
  residency: "resident" | "on-demand";
  /** secondes keep_alive pour un modèle à la demande (0 = décharge immédiat après usage). */
  keepAliveSec: number;
  /** true = `num_gpu:0` — inférence CPU volontaire (embeddings : pas de pic VRAM). */
  cpuOnly: boolean;
  /** Empreinte estimée en Mio — ordre de grandeur documenté, jamais présentée comme mesure. */
  estMiB: number;
  description: string;
}

/** Magasin par défaut — surchargeable par réglage (T041 l'exposera). */
export const VRAM_ROLE_POLICY: Record<VramRole, VramRolePolicy> = {
  voice: {
    role: "voice", model: null, residency: "resident", keepAliveSec: -1,
    cpuOnly: false, estMiB: 1792, // Q4_K_M ~1,3 Go + KV/contexte mesuré ~3,1 Go total serveur
    description: "LFM3-Audio-2B-GGUF Q4_K_M via llama-server :8080 — résident GPU",
  },
  brain: {
    role: "brain", model: "qwen3:1.7b", residency: "resident", keepAliveSec: -1,
    cpuOnly: false, estMiB: 1400,
    description: "cerveau/orchestrateur texte — résident GPU",
  },
  memory: {
    role: "memory", model: "nomic-embed-text", residency: "resident", keepAliveSec: -1,
    cpuOnly: true, estMiB: 0,
    description: "embeddings RAG — CPU (num_gpu:0), ~274 Mo RAM, 0 VRAM",
  },
  code: {
    role: "code", model: "qwen2.5-coder:3b", residency: "on-demand", keepAliveSec: 300,
    cpuOnly: false, estMiB: 1900,
    description: "code & automatisation — à la demande, éviction prioritaire",
  },
};

/** Budget permanent admis : 3,5 Gio (FR-006). Pic absolu = total GPU. */
export const VRAM_PERMANENT_BUDGET_MIB = 3584;

export interface LoadedModel {
  name: string;      // ex. "qwen2.5-coder:3b"
  sizeVramBytes?: number; // /api/ps → size_vram
  expiresAt?: string;     // keep_alive relatif si présent
}

export type VramPressure = "ok" | "warn" | "evict" | "blocked";

export interface VramAssessment {
  pressure: VramPressure;
  /** Somme estimée des résidents (Mio) — ordre de grandeur, pas mesure. */
  residentEstMiB: number;
  /** VRAM mesurée utilisée (Mio) si nvidia-smi a répondu, sinon null. */
  measuredUsedMiB: number | null;
  /** Modèles à décharger, dans l'ordre (on-demand d'abord). */
  evictionOrder: string[];
  reason: string;
}

/**
 * Décide la pression VRAM et l'ordre d'éviction. `loaded` = modèles
 * réellement chargés dans Ollama (/api/ps) ; `measuredUsedMiB` = nvidia-smi
 * (null si indisponible — on retombe sur les estimations).
 *
 * Règles :
 *   - un modèle `on-demand` chargé est TOUJOURS le premier évincé ;
 *   - si la mesure + demande excède le budget → `evict` ;
 *   - si même après éviction totale des on-demand ça dépasse → `blocked`
 *     (l'appelant doit refuser la charge, honnêtement — jamais de swap
 *     silencieux qui tuerait le résident voix).
 */
export function assessVram(input: {
  loaded: LoadedModel[];
  measuredUsedMiB: number | null;
  gpuTotalMiB: number;
  /** Modèle qu'on s'apprête à charger (null = simple surveillance). */
  requestedModel?: string | null;
  requestedRole?: VramRole;
  policies?: Record<VramRole, VramRolePolicy>;
}): VramAssessment {
  const policies = input.policies ?? VRAM_ROLE_POLICY;
  const estFor = (name: string): number => {
    for (const p of Object.values(policies)) {
      if (p.model === name) return p.estMiB;
    }
    return 0; // inconnu → 0 estimé, la mesure fait foi
  };
  const residentEst = Object.values(policies)
    .filter((p) => p.residency === "resident" && !p.cpuOnly)
    .reduce((s, p) => s + p.estMiB, 0);

  // Ordre d'éviction : on-demand d'abord (plus gros d'abord), jamais les résidents.
  const evictionOrder = input.loaded
    .filter((m) => {
      const p = Object.values(policies).find((x) => x.model === m.name);
      return p ? p.residency === "on-demand" : true; // inconnu = évincable
    })
    .sort((a, b) => (b.sizeVramBytes ?? 0) - (a.sizeVramBytes ?? 0))
    .map((m) => m.name);

  const used = input.measuredUsedMiB;
  const headroom = used === null ? null : input.gpuTotalMiB - used;

  if (input.requestedModel) {
    const reqPolicy = input.requestedRole ? policies[input.requestedRole] : null;
    const reqEst = reqPolicy?.estMiB ?? 0;
    // Le demandeur peut être résident (chargement initial) ou à la demande.
    if (reqPolicy?.residency === "on-demand" || input.requestedRole === "code") {
      if (headroom !== null && reqEst > 0 && headroom < reqEst) {
        if (evictionOrder.length === 0) {
          return {
            pressure: "blocked", residentEstMiB: residentEst,
            measuredUsedMiB: used, evictionOrder, reason:
              `VRAM insuffisante pour ${input.requestedModel} (dispo ${Math.round(headroom)} Mio < ~${reqEst} Mio) et aucun modèle évincable — chargement refusé`,
          };
        }
        return {
          pressure: "evict", residentEstMiB: residentEst,
          measuredUsedMiB: used, evictionOrder, reason:
            `éviction requise avant chargement de ${input.requestedModel} (dispo ${Math.round(headroom)} Mio)`,
        };
      }
      return {
        pressure: "ok", residentEstMiB: residentEst,
        measuredUsedMiB: used, evictionOrder,
        reason: `chargement ${input.requestedModel} dans la marge VRAM`,
      };
    }
    // Rôle résident : vérifier que le permanent reste sous budget.
    if (residentEst > VRAM_PERMANENT_BUDGET_MIB) {
      return {
        pressure: "warn", residentEstMiB: residentEst,
        measuredUsedMiB: used, evictionOrder,
        reason: `empreinte permanente estimée ${residentEst} Mio > budget ${VRAM_PERMANENT_BUDGET_MIB} Mio`,
      };
    }
    return {
      pressure: used !== null && used / input.gpuTotalMiB > 0.9 ? "warn" : "ok",
      residentEstMiB: residentEst, measuredUsedMiB: used, evictionOrder,
      reason: `résident ${input.requestedModel} dans le budget`,
    };
  }

  // Surveillance seule.
  const pct = used === null ? null : used / input.gpuTotalMiB;
  const pressure: VramPressure =
    pct === null ? "ok" : pct >= 0.95 ? "blocked" : pct >= 0.85 || evictionOrder.length > 0 ? "warn" : "ok";
  return {
    pressure, residentEstMiB: residentEst, measuredUsedMiB: used, evictionOrder,
    reason:
      used === null
        ? `surveillance : nvidia-smi indisponible — estimé résident ${residentEst} Mio`
        : evictionOrder.length > 0
          ? `${evictionOrder.length} modèle(s) à la demande chargé(s) — évictables : ${evictionOrder.join(", ")}`
          : `${Math.round(used)} / ${input.gpuTotalMiB} Mio utilisés`,
  };
}

/** Construit le corps `/api/generate` keep_alive pour un rôle de la politique. */
export function keepAlivePayload(policy: VramRolePolicy): { keep_alive: string | number; options?: { num_gpu?: number } } {
  return {
    keep_alive: policy.keepAliveSec === -1 ? "-1" : policy.keepAliveSec,
    ...(policy.cpuOnly ? { options: { num_gpu: 0 } } : {}),
  };
}
