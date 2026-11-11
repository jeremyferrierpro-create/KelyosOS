/**
 * Moteur `#20` — **routeur d'inférence local d'abord** (features `specs/032` → session du 08/11/2026).
 *
 * Le catalogue déclarait `#20 cloud-llm-gateway` comme « passerelle unifiée avec routing, réservation,
 * fallback » alors que le dépôt n'avait qu'**un** conducteur (`/api/chat`) vers **deux** fournisseurs, sans
 * politique, sans budget et sans repli. Ce module comble exactement ce trou, et il le fait dans l'ordre que le
 * propriétaire a fixé : **le LLM doit être local, gratuit et illimité** — donc **Ollama d'abord**, le cloud
 * **seulement** si la politique le permet et seulement pour les fournisseurs qui répondent réellement.
 *
 * ## Ce que le routeur décide, et dans quel ordre
 *
 * 1. **Politique déclarée** (liste fermée, testée) : `local_first` (défaut), `local_only`, `cloud_only`.
 *    `local_only` **n'essaie jamais** le cloud : un refus local est un refus, pas une bascule silencieuse.
 * 2. **Ollama** est interrogé en premier (`/api/tags` puis génération). Il est **gratuit et illimité** : aucun
 *    budget ne le limite. S'il répond, la requête ne sort **pas** d'Internet.
 * 3. **Repli cloud** : uniquement si la politique l'autorise, uniquement sur les fournisseurs de la liste
 *    fermée `CLOUD_PROVIDERS`, dans l'ordre déclaré. Chaque tentative rend un **résultat typé** — jamais une
 *    exception nue, jamais un succès fabriqué.
 * 4. **Budget** : un plafond d'appels cloud par fenêtre glissante (`CLOUD_BUDGET`), en mémoire du processus.
 *    Dépassé → `budget_exceeded`, **avant** tout appel sortant.
 *
 * ## Ce que ce module NE fait pas
 *
 * Aucune clé n'est lue ici (l'appelant les fournit), aucune valeur de clé n'est journalisée, et le module
 * n'écrit rien : il **décide** et il **appelle**, il ne persiste pas. Les erreurs fournisseur sont
 * **traduites** en codes du contrat (`model_unavailable`, `rate_limited`, `insufficient_quota`,
 * `auth_failed`, `upstream_error`) à partir du **statut HTTP et du corps assaini** — jamais d'un pari.
 */

/** Politique de routage. **Liste fermée** : ajouter une politique est un acte d'unité. */
export const ROUTE_POLICIES = ["local_first", "local_only", "cloud_only"] as const;
export type RoutePolicy = (typeof ROUTE_POLICIES)[number];

/** Fournisseurs cloud **réellement servis** par ce dépôt, dans l'ordre de repli par défaut. */
export const CLOUD_PROVIDERS = ["llm.gemini", "llm.groq", "llm.openrouter", "llm.openai", "llm.anthropic", "llm.xai"] as const;
export type CloudProviderId = (typeof CLOUD_PROVIDERS)[number];

/**
 * Modèles **servis** au 08/11/2026 — mesurés par `/api/tags` (Ollama) et `/v1/models` (fournisseurs), pas
 * choisis au hasard. Les deux défauts qui rendaient `#20` inutilisable (`gemini-2.0-flash` et
 * `llama-3.1-8b-instant`, tous deux **404** au fournisseur) sont **retirés** et remplacés par des modèles
 * présents dans la liste réellement rendue.
 */
export const DEFAULT_LOCAL_MODEL = "qwen3:1.7b";
export const CLOUD_DEFAULT_MODELS: Readonly<Record<CloudProviderId, string>> = {
  "llm.gemini": "gemini-2.5-flash-lite",
  "llm.groq": "openai/gpt-oss-120b",
  "llm.openrouter": "deepseek/deepseek-v4.1-flash",
  "llm.openai": "gpt-4o-mini",
  "llm.anthropic": "claude-sonnet-4-20250514",
  "llm.xai": "grok-4",
};

/** Plafond d'appels cloud par fenêtre glissante — le local n'est **jamais** budgété. */
export interface CloudBudget {
  /** Nombre d'appels cloud autorisés par fenêtre. `0` = cloud interdit (équivaut à `local_only`). */
  readonly maxCalls: number;
  /** Durée de la fenêtre, en millisecondes. */
  readonly windowMs: number;
}

export const DEFAULT_CLOUD_BUDGET: CloudBudget = { maxCalls: 20, windowMs: 60_000 };

/** Codes d'échec du contrat de `#20`. */
export type RouteFailureCode =
  | "budget_exceeded"
  | "model_unavailable"
  | "rate_limited"
  | "insufficient_quota"
  | "auth_failed"
  | "upstream_timeout"
  | "upstream_error"
  | "local_unavailable"
  | "policy_refused";

/** Une tentative, nommée : c'est ce que l'écran et la preuve affichent. */
export interface RouteAttempt {
  readonly provider: "local" | CloudProviderId;
  readonly model: string;
  readonly outcome: "ok" | RouteFailureCode;
  readonly status: number | null;
  readonly durationMs: number;
  /** Message **assaini** (aucune clé, aucune URL interne). */
  readonly detail: string | null;
}

export type RouteResult =
  | {
      readonly ok: true;
      /** Qui a répondu — `local` ou l'identifiant du connecteur cloud. */
      readonly provider: "local" | CloudProviderId;
      readonly model: string;
      readonly text: string;
      /** Les tentatives qui ont précédé, dans l'ordre. Le succès est la dernière. */
      readonly attempts: readonly RouteAttempt[];
    }
  | {
      readonly ok: false;
      readonly code: RouteFailureCode;
      /** Toutes les tentatives, dans l'ordre — y compris celles qui ont échoué avant le refus final. */
      readonly attempts: readonly RouteAttempt[];
      readonly message: string;
    };

/** Traduit un statut HTTP + corps en code du contrat. **Aucun pari** : chaque cas est nommé. */
export function classifyUpstream(status: number, body: string): RouteFailureCode {
  const b = body.toLowerCase();
  if (status === 401 || status === 403) return "auth_failed";
  if (status === 402) return "insufficient_quota";
  if (status === 429) {
    // 429 porte deux causes distinctes chez les fournisseurs : quota épuisé ou débit limité.
    if (b.includes("insufficient_quota") || b.includes("no credits") || b.includes("credit balance")) return "insufficient_quota";
    return "rate_limited";
  }
  if (status === 404) return "model_unavailable";
  if (status === 400) {
    if (b.includes("model_not_found") || b.includes("no longer available") || b.includes("does not exist")) return "model_unavailable";
    if (b.includes("credit balance") || b.includes("quota")) return "insufficient_quota";
    if (b.includes("api key") || b.includes("incorrect api key")) return "auth_failed";
    return "upstream_error";
  }
  if (status === 408 || status === 504) return "upstream_timeout";
  return "upstream_error";
}

/** Assainit un corps fournisseur : borné, sur une ligne, sans URL ni clé évidente. */
export function sanitizeUpstreamMessage(body: string, max = 220): string {
  return body
    .replace(/https?:\/\/[^\s"'\\]+/g, "[URL]")
    .replace(/\b(sk|pk|gsk|xai|AIza)[-_A-Za-z0-9]{8,}\b/g, "[CLÉ]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/**
 * Compteur de budget **en mémoire du processus**, injectable pour les tests. Une fenêtre glissante simple :
 * les horodatages des appels cloud sont conservés, les plus anciens que la fenêtre sont oubliés.
 */
export interface BudgetLedger {
  /** Vrai si un appel cloud est encore permis à cet instant. */
  canSpend(now: number): boolean;
  /** Enregistre un appel cloud (à appeler **après** `canSpend`). */
  spend(now: number): void;
  /** Nombre d'appels restants dans la fenêtre. */
  remaining(now: number): number;
  /** Remet le compteur à zéro (tests, ou décision explicite de l'opérateur). */
  reset(): void;
}

export function createBudgetLedger(budget: CloudBudget = DEFAULT_CLOUD_BUDGET): BudgetLedger {
  let stamps: number[] = [];
  const prune = (now: number) => {
    stamps = stamps.filter((t) => now - t < budget.windowMs);
  };
  return {
    canSpend(now) {
      prune(now);
      return stamps.length < budget.maxCalls;
    },
    spend(now) {
      prune(now);
      stamps.push(now);
    },
    remaining(now) {
      prune(now);
      return Math.max(0, budget.maxCalls - stamps.length);
    },
    reset() {
      stamps = [];
    },
  };
}

/** Le registre de budget partagé du processus (le routeur le consomme par défaut). */
export const processBudgetLedger = createBudgetLedger();

/** Ce que l'appelant fournit pour une tentative. Chaque dépendance est injectable (tests sans réseau). */
export interface RouteDeps {
  /** Génération locale via Ollama. Rend le texte, ou lève une erreur nommée. */
  localGenerate(prompt: string, model: string): Promise<string>;
  /** Un appel cloud par connecteur, avec la clé du serveur (ou `null` si absente → `auth_failed`). */
  cloudGenerate(
    provider: CloudProviderId,
    prompt: string,
    model: string,
  ): Promise<{ ok: true; text: string } | { ok: false; status: number | null; body: string }>;
  /** Clé présente côté serveur ? Sert à **sauter** un fournisseur sans le solliciter. */
  hasCloudKey(provider: CloudProviderId): boolean;
  /** Horloge injectable. */
  now?: () => number;
}

export interface RouteOptions {
  readonly policy?: RoutePolicy;
  readonly localModel?: string;
  /** Ordre de repli explicite ; par défaut `CLOUD_PROVIDERS`. Les fournisseurs non cités sont ignorés. */
  readonly cloudOrder?: readonly CloudProviderId[];
  readonly budget?: BudgetLedger;
}

/** Vérifie qu'une politique est connue. Rend `null` si elle ne l'est pas (aucune bascule silencieuse). */
export function policyFrom(raw: unknown): RoutePolicy | null {
  return typeof raw === "string" && (ROUTE_POLICIES as readonly string[]).includes(raw) ? (raw as RoutePolicy) : null;
}

/**
 * **Route une requête d'inférence.** Local d'abord ; cloud seulement si la politique le permet, si le budget le
 * permet, et si le fournisseur a une clé serveur. Rend toujours un `RouteResult` : jamais une exception nue.
 */
export async function routeCompletion(
  prompt: string,
  deps: RouteDeps,
  options: RouteOptions = {},
): Promise<RouteResult> {
  const policy = options.policy ?? "local_first";
  const localModel = options.localModel ?? DEFAULT_LOCAL_MODEL;
  const budget = options.budget ?? processBudgetLedger;
  const order = options.cloudOrder ?? CLOUD_PROVIDERS;
  const now = deps.now ?? Date.now;
  const attempts: RouteAttempt[] = [];

  if (prompt.trim().length === 0) {
    return { ok: false, code: "policy_refused", attempts, message: "Prompt vide : aucune inférence demandée." };
  }

  // ── 1. LOCAL — gratuit, illimité, jamais budgété ────────────────────────────────────────
  if (policy !== "cloud_only") {
    const t0 = now();
    try {
      const text = await deps.localGenerate(prompt, localModel);
      attempts.push({ provider: "local", model: localModel, outcome: "ok", status: null, durationMs: now() - t0, detail: null });
      if (text.trim().length > 0) {
        return { ok: true, provider: "local", model: localModel, text, attempts };
      }
      // Une réponse vide n'est pas un succès : elle est un échec local nommé.
      attempts[attempts.length - 1] = {
        provider: "local",
        model: localModel,
        outcome: "local_unavailable",
        status: null,
        durationMs: now() - t0,
        detail: "réponse locale vide",
      };
    } catch (err) {
      attempts.push({
        provider: "local",
        model: localModel,
        outcome: "local_unavailable",
        status: null,
        durationMs: now() - t0,
        detail: sanitizeUpstreamMessage(err instanceof Error ? err.message : String(err)),
      });
    }
  }

  // `local_only` : le local a échoué, et le cloud n'est PAS une option — le refus est dit.
  if (policy === "local_only") {
    return {
      ok: false,
      code: "local_unavailable",
      attempts,
      message:
        "Politique `local_only` : le modèle local n'a pas répondu et aucun repli cloud n'est autorisé (le LLM doit rester local).",
    };
  }

  // ── 2. CLOUD — seulement si la politique et le budget le permettent ─────────────────────
  const tentables = order.filter((p) => deps.hasCloudKey(p));
  if (tentables.length === 0) {
    return {
      ok: false,
      code: attempts.length > 0 ? "local_unavailable" : "auth_failed",
      attempts,
      message:
        attempts.length > 0
          ? "Le modèle local n'a pas répondu et aucun fournisseur cloud n'a de clé serveur."
          : "Aucun fournisseur cloud n'a de clé serveur, et la politique interdit le local.",
    };
  }

  let dernier: RouteFailureCode = "upstream_error";
  for (const provider of tentables) {
    if (!budget.canSpend(now())) {
      return {
        ok: false,
        code: "budget_exceeded",
        attempts,
        message: `Budget cloud épuisé (${budget.remaining(now())} appel(s) restant(s)) : aucun appel sortant supplémentaire.`,
      };
    }
    const model = CLOUD_DEFAULT_MODELS[provider];
    const t0 = now();
    budget.spend(now());
    try {
      const res = await deps.cloudGenerate(provider, prompt, model);
      if (res.ok) {
        attempts.push({ provider, model, outcome: "ok", status: 200, durationMs: now() - t0, detail: null });
        return { ok: true, provider, model, text: res.text, attempts };
      }
      const code = res.status === null ? "upstream_error" : classifyUpstream(res.status, res.body);
      dernier = code;
      attempts.push({
        provider,
        model,
        outcome: code,
        status: res.status,
        durationMs: now() - t0,
        detail: sanitizeUpstreamMessage(res.body),
      });
    } catch (err) {
      dernier = "upstream_error";
      attempts.push({
        provider,
        model,
        outcome: "upstream_error",
        status: null,
        durationMs: now() - t0,
        detail: sanitizeUpstreamMessage(err instanceof Error ? err.message : String(err)),
      });
    }
  }

  return {
    ok: false,
    code: dernier,
    attempts,
    message: `Aucun fournisseur n'a répondu : ${attempts.map((a) => `${a.provider}=${a.outcome}`).join(", ")}.`,
  };
}
