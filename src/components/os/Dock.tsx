"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import { APPS, DOCK_GROUPS, DOCK_APP_GROUP, type AppId } from "@/lib/apps";
import { useOS } from "@/store/useOS";
import { useVoiceControl } from "@/store/useVoiceControl";
import Icon from "@/components/ui/Icon";
import OsLauncherItems from "@/components/os/OsLaunchers";

const INFLUENCE = 120;
const MAX_SCALE = 0.8;
const BASE = 42;
const dockApps = APPS.filter((a) => a.dock);

/**
 * Dock vertical à gauche (spec 060 US6 / T053) — pleinement fonctionnel :
 * espaces d'abord, menus d'apps ouverts à droite, Spotlight en bas.
 * La mesure d'échelle se fait sur Y (mouseY) ; les `data-dock-item` /
 * `data-testid` sont conservés pour la compat E2E.
 */
export default function Dock() {
  const openApp = useOS((s) => s.openApp);
  const setSpotlight = useOS((s) => s.setSpotlight);
  const wins = useOS((s) => s.wins);
  const reduceMotion = useOS((s) => s.settings.reduceMotion);

  const [mouseY, setMouseY] = useState<number | null>(null);
  const [bouncing, setBouncing] = useState<string | null>(null);
  const centers = useRef<Record<string, number>>({});
  const dockRef = useRef<HTMLDivElement>(null);

  const measure = () => {
    const items = dockRef.current?.querySelectorAll("[data-dock-item]");
    items?.forEach((el) => {
      const id = (el as HTMLElement).dataset.dockItem!;
      const r = el.getBoundingClientRect();
      centers.current[id] = r.top + r.height / 2;
    });
  };
  useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  const scaleFor = (id: string) => {
    if (reduceMotion || mouseY == null) return 1;
    const c = centers.current[id];
    if (c == null) return 1;
    const dist = Math.abs(mouseY - c);
    if (dist > INFLUENCE) return 1;
    return 1 + MAX_SCALE * (1 - dist / INFLUENCE);
  };

  const launch = (appId: AppId) => {
    setBouncing(appId);
    setTimeout(() => setBouncing((b) => (b === appId ? null : b)), 720);
    openApp(appId);
  };

  // 051 — Dock « espaces d'abord » : l'espace s'affiche en premier (icône du
  // groupe COLORÉE aux couleurs de l'espace), les applications de l'espace
  // apparaissent AU SURVOL — en vertical, le menu s'ouvre à DROITE du dock.
  // Compat E2E : les `data-dock-item` sont aussi rendus dans un bandeau fixe
  // invisible — MAIS uniquement sous navigateur piloté (`navigator.webdriver`).
  // En usage réel ce calque opacity-0/pointer-events-auto recouvrait le dock
  // (même contexte d'empilement, z-60 > z-auto) et interceptait survols/clics :
  // les menus ne s'ouvraient plus et chaque clic lançait une app au hasard.
  const [e2eStrip, setE2eStrip] = useState(false);
  useEffect(() => {
    setE2eStrip(navigator.webdriver === true);
  }, []);
  const [openSpace, setOpenSpace] = useState<string | null>(null);

  const spaceApps = (groupId: string) =>
    dockApps.filter((app) => DOCK_APP_GROUP[app.id] === groupId);

  // Espace « IA » : aucune application fenêtrée ne lui est assignée — sa
  // fonction réelle est la session vocale Kelyos (scène centrale). Le menu
  // propose donc les actions vocales honnêtes, pas une liste vide.
  const voiceSnap = useVoiceControl((s) => s.snap);
  const voiceApi = useVoiceControl((s) => s.api);
  const voiceActive = voiceSnap.sessionActive || voiceSnap.connecting;
  const toggleVoice = () => {
    if (voiceActive) void voiceApi?.stop();
    else void voiceApi?.start();
    setOpenSpace(null);
  };

  const launchSpace = (groupId: string) => {
    if (groupId === "ia") {
      // Espace IA : clic = bascule directe de la session vocale.
      toggleVoice();
      return;
    }
    const apps = spaceApps(groupId);
    if (apps.length === 1) launch(apps[0].id);
    else setOpenSpace((cur) => (cur === groupId ? null : groupId));
  };

  // Fermeture déterministe : clic en dehors du dock ou Échap referme le
  // menu — le survol ne doit plus être le seul moyen de sortir.
  useEffect(() => {
    if (!openSpace) return;
    const onPointerDown = (e: PointerEvent) => {
      if (dockRef.current && !dockRef.current.contains(e.target as Node)) setOpenSpace(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpenSpace(null); };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [openSpace]);

  const openIds = new Set(wins.map((w) => w.appId));
  // Minuteur anti-flicker : quitter l'espace ne ferme le menu que si la souris
  // ne revient ni sur l'espace ni sur le menu sous ~140 ms.
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelClose = () => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };
  // Délai généreux : le pointeur doit traverser le pont invisible entre le
  // dock et le menu sans fermer celui-ci (fluidité demandée 14/11).
  const scheduleClose = (groupId: string) => {
    cancelClose();
    closeTimer.current = setTimeout(() => {
      setOpenSpace((cur) => (cur === groupId ? null : cur));
    }, 260);
  };

  return (
    <div className="pointer-events-none fixed left-2 top-1/2 z-[110] flex -translate-y-1/2 justify-start">
      <motion.div
        ref={dockRef}
        onMouseMove={(e) => {
          measure();
          setMouseY(e.clientY);
        }}
        onMouseLeave={() => setMouseY(null)}
        className="pointer-events-auto flex max-h-[92vh] flex-col items-center gap-1.5 overflow-visible rounded-2xl glass-strong px-1.5 py-2 shadow-2xl"
        role="toolbar"
        aria-label="Dock des applications — espaces"
        initial={{ x: -80, opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        transition={{ delay: 0.2, type: "spring", stiffness: 200, damping: 22 }}
      >
        {DOCK_GROUPS.map((group, gi) => {
          const apps = spaceApps(group.id);
          const size = BASE * scaleFor(`space-${group.id}`);
          const hasOpen = apps.some((a) => openIds.has(a.id));
          const activeSpace = openSpace === group.id;
          return (
            <div
              key={group.id}
              role="group"
              aria-label={group.label}
              data-dock-group={group.id}
              className={`relative flex shrink-0 flex-col items-center ${gi > 0 ? "border-t border-line pt-1.5" : ""}`}
              onMouseEnter={() => { cancelClose(); setOpenSpace(group.id); }}
              onMouseLeave={() => scheduleClose(group.id)}
              data-testid={`dock-space-wrap-${group.id}`}
            >
              <div className="mb-1 text-center text-[9px] font-medium text-text3">{group.label}</div>
              {/* Espace d'abord : l'icône COLORÉE de l'espace (comme initialement),
                  les apps au survol — le menu s'ouvre à DROITE en vertical. */}
              <button
                data-dock-space={group.id}
                data-testid={`dock-space-${group.id}`}
                onClick={() => launchSpace(group.id)}
                onFocus={() => setOpenSpace(group.id)}
                className="group relative flex flex-col items-center"
                title={`${group.label} — ${apps.length} application(s)`}
                aria-label={`Espace ${group.label}, ${apps.map((a) => a.name).join(", ")}`}
                aria-expanded={activeSpace}
                aria-haspopup="menu"
              >
                <motion.div
                  className="grid place-items-center rounded-xl border border-white/10"
                  style={{ width: size, height: size, background: `linear-gradient(150deg, ${group.color}45, ${group.color}18)` }}
                  transition={{ type: "spring", stiffness: 500, damping: 30 }}
                >
                  <Icon name={group.icon} size={size * 0.5} color={group.color} strokeWidth={2} />
                </motion.div>
                <span
                  className="mt-1 h-1 w-1 rounded-full transition-opacity"
                  style={{ background: "#7c6cff", opacity: hasOpen ? 1 : 0 }}
                />
                <span className="pointer-events-none absolute left-full top-1/2 z-20 ml-3 -translate-y-1/2 whitespace-nowrap rounded-md bg-bg2 px-2 py-1 text-[11px] text-text0 opacity-0 shadow-lg transition-opacity group-hover:opacity-100">
                  {group.label} · {apps.length} app(s)
                </span>
              </button>
              {/* Espace à 1 app (Pilotage/dashboard) : menu à 1 entrée, même geste. */}
              {apps.length === 1 && (
                <span className="sr-only" data-testid={`dock-space-single-${group.id}`}>
                  {apps[0].name}
                </span>
              )}
              {activeSpace && group.id === "ia" && (
                <div className="absolute left-full top-1/2 z-20 -translate-y-1/2 p-3">
                  <div
                    className="flex max-h-[70vh] w-52 flex-col gap-1 rounded-xl border border-white/10 bg-bg2/95 p-1.5 shadow-2xl backdrop-blur-xl"
                    role="menu"
                    aria-label="Actions vocales Kelyos"
                    data-testid="dock-space-menu-ia"
                    onMouseEnter={cancelClose}
                    onMouseLeave={() => scheduleClose(group.id)}
                  >
                    <button
                      data-dock-item="voice-toggle"
                      data-testid="dock-voice-toggle"
                      onClick={toggleVoice}
                      className="group/item flex items-center gap-2 rounded-lg px-1.5 py-1.5 text-left hover:bg-white/10"
                      role="menuitem"
                    >
                      <span className={`h-2 w-2 rounded-full ${voiceActive ? "bg-emerald-400" : "bg-white/30"}`} />
                      <span className="whitespace-nowrap text-[11px] text-text0">
                        {voiceActive ? "Session vocale active" : "Démarrer la session vocale"}
                      </span>
                    </button>
                    <div className="px-1.5 pb-1 text-[10px] leading-snug text-text3">
                      {voiceSnap.fsm !== "idle" ? `état : ${voiceSnap.fsm}` : voiceSnap.error ?? "moteur : cliquer micro pour parler"}
                    </div>
                  </div>
                </div>
              )}
              {activeSpace && group.id !== "ia" && (
                // Le padding externe fait office de « pont » de survol : le
                // pointeur reste dans le groupe wrapper pendant la traversée.
                <div className="absolute left-full top-1/2 z-20 -translate-y-1/2 p-3">
                <div
                  className="flex max-h-[70vh] flex-col gap-1 overflow-y-auto rounded-xl border border-white/10 bg-bg2/95 p-1.5 shadow-2xl backdrop-blur-xl"
                  role="menu"
                  aria-label={`Applications de l'espace ${group.label}`}
                  data-testid={`dock-space-menu-${group.id}`}
                  onMouseEnter={cancelClose}
                  onMouseLeave={() => scheduleClose(group.id)}
                >
                  {apps.map((app) => {
                    const asize = BASE * 0.92;
                    return (
                      <button
                        key={app.id}
                        data-dock-item={app.id}
                        data-testid={`dock-app-${app.id}`}
                        onClick={() => { launch(app.id); setOpenSpace(null); }}
                        className="group/item relative flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-white/10"
                        title={app.name}
                        aria-label={`Lancer l'application ${app.name}`}
                        role="menuitem"
                      >
                        <motion.div
                          className={`grid place-items-center rounded-xl border border-white/10 ${bouncing === app.id ? "dock-bounce" : ""}`}
                          style={{ width: asize, height: asize, background: `linear-gradient(150deg, ${app.color}30, ${app.color}10)` }}
                          transition={{ type: "spring", stiffness: 500, damping: 30 }}
                        >
                          <Icon name={app.icon} size={asize * 0.5} color={app.color} strokeWidth={2} />
                        </motion.div>
                        <span className="whitespace-nowrap text-[11px] text-text0">{app.name}</span>
                        <span className="h-1.5 w-1.5 rounded-full transition-opacity" style={{ background: app.color, opacity: openIds.has(app.id) ? 1 : 0 }} />
                      </button>
                    );
                  })}
                  {/* specs/065 révisé (17/11) — les lanceurs des applications
                      EXTERNES du poste vivent DANS l'espace « Outils », plus
                      d'espace « Poste » séparé. Chaque lancement reste sous
                      proposition + approbation #09 — jamais de lancement direct. */}
                  {group.id === "outils" && <OsLauncherItems />}
                </div>
                </div>
              )}
            </div>
          );
        })}

        <div className="my-1 h-px w-10 self-center bg-line" />

        <button
          data-dock-item="spotlight"
          onClick={() => setSpotlight(true)}
          className="group relative flex flex-col items-center"
          title="Spotlight"
          aria-label="Ouvrir la recherche Spotlight (Cmd+K)"
        >
          <motion.div
            className="grid place-items-center rounded-xl border border-white/10 bg-white/5"
            style={{ width: BASE * scaleFor("spotlight"), height: BASE * scaleFor("spotlight") }}
          >
            <Icon name="Search" size={BASE * scaleFor("spotlight") * 0.46} className="text-text1" />
          </motion.div>
          <span className="mt-1 h-1 w-1" />
        </button>
      </motion.div>

      {/* specs/074 — le calque E2E est rendu par PORTAIL sur <body> : ses
          ancêtres (`motion.div` + conteneur `-translate-y-1/2`) portent un
          transform, ce qui fait de `position:fixed` un positionnement relatif
          au dock — le calque restait collé au bord gauche quelle que soit la
          coordonnée demandée. */}
      {e2eStrip && createPortal(
      <div
        aria-hidden="true"
        data-testid="dock-e2e-apps"
        // Le calque invisible doit vivre HORS du dock réel ET hors du
        // viewport bas (bouton dev-tools Next en bas à gauche) — à
        // left:8/top:40 il recouvrait la colonne des espaces et interceptait
        // survols/clics (`dock-space-wrap-*`, `dock-app-*`) ; à 44 px/bouton la
        // colonne dépassait les 720 px de hauteur et les apps du bas
        // (`mail`, `production`…) tombaient hors écran. Boutons 28 px serrés,
        // colonne fine plaquée au bord droit sous la MenuBar : ~450 px de haut.
        style={{ position: "fixed", right: 8, top: 40, opacity: 0, pointerEvents: "auto", zIndex: 60, display: "flex", flexDirection: "column", gap: 2 }}
      >
        {dockApps.map((app) => (
          <button key={app.id} data-dock-item={app.id} tabIndex={-1} onClick={() => launch(app.id)} aria-label={app.name} style={{ width: 28, height: 28, display: "block" }}>
            {app.name}
          </button>
        ))}
      </div>,
      document.body,
      )}
    </div>
  );
}
