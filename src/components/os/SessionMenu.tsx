"use client";

/**
 * Feature 013 (P048) — contrôle de session dans la barre de menus.
 *
 * Rendu MINCE du modèle pur `@/lib/session/session-view` : aucune décision d'état ici.
 * Le composant ne devine jamais l'identité depuis un cookie ; il affiche ce que le
 * serveur a projeté et laisse `useSession` relire la vérité après chaque action.
 *
 * Accessibilité : bouton `aria-haspopup="dialog"` + `aria-expanded`, panneau
 * `role="dialog"`, libellés `<label>` réels, fermeture par `Échap` et clic extérieur,
 * focus rendu au déclencheur. Aucun secret n'est écrit dans un stockage quelconque.
 */
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import Icon from "@/components/ui/Icon";
import { useSession } from "@/lib/session/useSession";
import { readRegistration } from "@/lib/session/sessionClient";
import { REGISTER_CLOSED_REASON } from "@/lib/session/bootstrap";
import {
  demoRowView,
  identityRows,
  loginFormView,
  registerFormView,
  sessionIndicator,
  type SessionIndicatorTone,
} from "@/lib/session/session-view";

const TONE_CLASS: Record<SessionIndicatorTone, string> = {
  anonymous: "text-text2",
  real: "text-good",
  demo: "text-accent2",
  unknown: "text-warn",
};

const INPUT_CLASS =
  "w-full rounded-lg border border-line bg-bg1 px-2 py-1.5 text-[12px] text-text0 outline-none placeholder:text-text3 focus:border-accent";

function formatExpiry(value: string): string {
  if (value === "—") return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
}

export default function SessionMenu() {
  const status = useSession((s) => s.status);
  const state = useSession((s) => s.state);
  const storeError = useSession((s) => s.error);
  const refresh = useSession((s) => s.refresh);
  const login = useSession((s) => s.login);
  const register = useSession((s) => s.register);
  const logout = useSession((s) => s.logout);
  const activateDemo = useSession((s) => s.activateDemo);

  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [feedback, setFeedback] = useState<{ message: string; code?: string } | null>(null);
  // Amorçage du premier compte (013bis) : la sonde est la SEULE source de vérité.
  const [registration, setRegistration] = useState<{ available: boolean; reason: string | null } | null>(null);
  const [regOpen, setRegOpen] = useState(false);
  const [regSubmitting, setRegSubmitting] = useState(false);
  const [regEmail, setRegEmail] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [regConfirm, setRegConfirm] = useState("");

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const firstFieldRef = useRef<HTMLInputElement>(null);
  const regEmailRef = useRef<HTMLInputElement>(null);

  const indicator = sessionIndicator(state, status);
  const loginView = loginFormView(state, status);
  const regView = registerFormView({
    available: registration?.available ?? null,
    reason: registration?.reason ?? null,
    email: regEmail,
    password: regPassword,
    confirmation: regConfirm,
    submitting: regSubmitting,
  });
  const demo = demoRowView(state);
  const rows = identityRows(state);
  const authenticated = state?.authenticated === true;

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  // Ouverture : relecture de l'état + sonde d'inscription + focus sur le premier champ utile.
  useEffect(() => {
    if (!open) return;
    void refresh();
    // Sonde de l'inscription initiale : lecture pure. Un échec laisse `registration`
    // à null, donc le bloc reste MASQUÉ — on n'ouvre pas un formulaire à l'aveugle.
    void readRegistration().then((res) => setRegistration(res.ok ? res.data : null));
    const timer = setTimeout(() => firstFieldRef.current?.focus(), 60);
    return () => clearTimeout(timer);
  }, [open, refresh]);

  // Fermeture au clavier : écouteur DOCUMENT, pas seulement la racine. Après une
  // soumission, le bouton est désactivé pendant l'attente et perd le focus au profit de
  // `<body>` : un gestionnaire posé sur la racine devenait alors inerte, et Échap ne
  // fermait plus le panneau (défaut constaté en navigateur le 28/10/2026).
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  // Fermeture au clic extérieur (sans toucher au gestionnaire global de Desktop).
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!loginView.canSubmit) return;
    setFeedback(null);
    const result = await login(email, password);
    // Le mot de passe ne survit jamais à la soumission.
    setPassword("");
    if (!result.ok) {
      setFeedback({ message: result.message ?? "Connexion refusée.", code: useSession.getState().error?.code });
      // Rend le focus au dialogue : un utilisateur clavier ne doit pas se retrouver sur
      // `<body>` après un échec (Échap resterait sans effet).
      requestAnimationFrame(() => firstFieldRef.current?.focus());
    }
  }

  async function onRegister(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!regView.canSubmit) return;
    setFeedback(null);
    setRegSubmitting(true);
    let result: { ok: boolean; message?: string };
    try {
      result = await register(regEmail, regPassword);
    } finally {
      setRegSubmitting(false);
    }
    // Les mots de passe ne survivent jamais à la soumission.
    setRegPassword("");
    setRegConfirm("");
    if (!result.ok) {
      setFeedback({ message: result.message ?? "Création refusée.", code: useSession.getState().error?.code });
      requestAnimationFrame(() => regEmailRef.current?.focus());
      return;
    }
    // Succès : l'état réel a déjà été relu. La porte est close, quoi qu'il arrive ensuite.
    setRegistration({ available: false, reason: REGISTER_CLOSED_REASON });
    setRegOpen(false);
    setRegEmail("");
    setEmail("");
    setPassword("");
  }

  async function onLogout() {
    setFeedback(null);
    const result = await logout();
    if (!result.ok) {
      setFeedback({ message: result.message ?? "Déconnexion incomplète.", code: useSession.getState().error?.code });
      return;
    }
    close();
  }

  async function onActivateDemo() {
    setFeedback(null);
    const result = await activateDemo();
    if (!result.ok) {
      setFeedback({ message: result.message ?? "Démonstration indisponible." });
    }
  }

  const shownError = feedback ?? (storeError ? { message: storeError.message, code: storeError.code } : null);

  return (
    <div className="relative" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={indicator.hint}
        className="flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-white/10"
      >
        <Icon name="UserRound" size={13} className={TONE_CLASS[indicator.tone]} />
        <span className={`max-w-[160px] truncate ${TONE_CLASS[indicator.tone]}`}>{indicator.label}</span>
        {indicator.modeLabel && <span className="text-text3">{indicator.modeLabel}</span>}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-label="Session opérateur"
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.14 }}
            className="absolute right-0 top-[26px] z-[130] w-[304px] rounded-xl border border-line bg-bg2 p-3 shadow-2xl"
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className={`truncate text-[13px] font-semibold ${TONE_CLASS[indicator.tone]}`}>
                  {indicator.label} {indicator.modeLabel}
                </p>
                <p className="truncate text-[10px] text-text3">{indicator.hint}</p>
              </div>
              <Icon name="ShieldCheck" size={14} className="shrink-0 text-text3" />
            </div>

            {authenticated ? (
              <div className="space-y-1">
                {rows.map((row) => (
                  <div key={row.key} className="flex items-start justify-between gap-3 text-[11px]">
                    <span className="text-text2">{row.label}</span>
                    <span className="max-w-[180px] break-all text-right text-text1">
                      {row.key === "expiresAt" ? formatExpiry(row.value) : row.value}
                    </span>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={onLogout}
                  disabled={status === "loading"}
                  className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-white/10 px-2 py-1.5 text-[12px] text-text0 hover:bg-white/15 disabled:opacity-50"
                >
                  <Icon name="LogOut" size={13} />
                  Se déconnecter
                </button>
              </div>
            ) : (
              <>
                <form onSubmit={onSubmit} className="space-y-2">
                <div>
                  <label htmlFor="kelyos-session-email" className="mb-0.5 block text-[11px] text-text2">
                    Adresse e-mail
                  </label>
                  <input
                    ref={firstFieldRef}
                    id="kelyos-session-email"
                    name="email"
                    type="email"
                    autoComplete="username"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label htmlFor="kelyos-session-password" className="mb-0.5 block text-[11px] text-text2">
                    Mot de passe
                  </label>
                  <input
                    id="kelyos-session-password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    minLength={12}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={INPUT_CLASS}
                  />
                  <p className="mt-0.5 text-[10px] text-text3">{loginView.passwordHelp}</p>
                </div>
                <button
                  type="submit"
                  disabled={!loginView.canSubmit}
                  className="accent-grad flex w-full items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[12px] font-medium text-white hover:brightness-110 disabled:opacity-50"
                >
                  <Icon name="LogIn" size={13} />
                  {status === "loading" ? "Connexion…" : "Se connecter"}
                </button>
                {loginView.disabledReason && (
                  <p className="text-[10px] leading-snug text-warn">{loginView.disabledReason}</p>
                )}
              </form>
              {regView.visible && (
                <div className="mt-2 rounded-lg border border-line bg-white/5 p-2">
                  <p className="text-[11px] font-medium text-text1">Première installation</p>
                  {!regOpen ? (
                    <>
                      <p className="mt-0.5 text-[10px] leading-snug text-text3">
                        Aucun compte n&apos;existe encore : créez celui du propriétaire de cette instance.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setRegOpen(true);
                          requestAnimationFrame(() => regEmailRef.current?.focus());
                        }}
                        className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-lg bg-white/10 px-2 py-1 text-[11px] text-text0 hover:bg-white/15"
                      >
                        <Icon name="UserPlus" size={12} />
                        Créer le compte opérateur
                      </button>
                    </>
                  ) : (
                    <form onSubmit={onRegister} className="mt-1.5 space-y-2">
                      <div>
                        <label htmlFor="kelyos-register-email" className="mb-0.5 block text-[11px] text-text2">
                          Adresse e-mail
                        </label>
                        <input
                          ref={regEmailRef}
                          id="kelyos-register-email"
                          name="register-email"
                          type="email"
                          autoComplete="username"
                          required
                          value={regEmail}
                          onChange={(e) => setRegEmail(e.target.value)}
                          className={INPUT_CLASS}
                        />
                      </div>
                      <div>
                        <label htmlFor="kelyos-register-password" className="mb-0.5 block text-[11px] text-text2">
                          Mot de passe
                        </label>
                        <input
                          id="kelyos-register-password"
                          name="register-password"
                          type="password"
                          autoComplete="new-password"
                          minLength={12}
                          required
                          value={regPassword}
                          onChange={(e) => setRegPassword(e.target.value)}
                          className={INPUT_CLASS}
                        />
                      </div>
                      <div>
                        <label htmlFor="kelyos-register-confirm" className="mb-0.5 block text-[11px] text-text2">
                          Confirmation
                        </label>
                        <input
                          id="kelyos-register-confirm"
                          name="register-confirm"
                          type="password"
                          autoComplete="new-password"
                          minLength={12}
                          required
                          value={regConfirm}
                          onChange={(e) => setRegConfirm(e.target.value)}
                          className={INPUT_CLASS}
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={!regView.canSubmit}
                        className="accent-grad flex w-full items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[12px] font-medium text-white hover:brightness-110 disabled:opacity-50"
                      >
                        <Icon name="UserPlus" size={13} />
                        {regSubmitting ? "Création…" : "Créer et se connecter"}
                      </button>
                      <p className="text-[10px] leading-snug text-text3">{regView.help}</p>
                      {/* Tant que rien n'est saisi, on n'affiche pas « adresse requise ». */}
                      {regView.disabledReason && (regEmail !== "" || regPassword !== "") && (
                        <p className="text-[10px] leading-snug text-warn">{regView.disabledReason}</p>
                      )}
                    </form>
                  )}
                </div>
              )}
              </>
            )}

            <div className="mt-2 border-t border-line pt-2">
              <p className="text-[11px] text-text2">Démonstration</p>
              {demo.available ? (
                <button
                  type="button"
                  onClick={onActivateDemo}
                  className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-lg bg-white/10 px-2 py-1 text-[11px] text-text0 hover:bg-white/15"
                >
                  <Icon name="FlaskConical" size={12} />
                  {demo.label}
                </button>
              ) : (
                <p aria-disabled="true" className="mt-1 rounded-lg bg-white/5 px-2 py-1 text-[10px] leading-snug text-text3">
                  {demo.label} — {demo.reason}
                </p>
              )}
            </div>

            {shownError && (
              <div role="status" aria-live="polite" className="mt-2 rounded-lg border border-line bg-white/5 px-2 py-1.5">
                <p className="text-[11px] leading-snug text-bad">{shownError.message}</p>
                {shownError.code && <p className="mt-0.5 text-[10px] text-text3">{shownError.code}</p>}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
