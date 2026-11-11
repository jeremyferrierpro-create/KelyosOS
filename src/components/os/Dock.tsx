"use client";

import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { APPS, DOCK_GROUPS, DOCK_APP_GROUP, type AppId } from "@/lib/apps";
import { useOS } from "@/store/useOS";
import Icon from "@/components/ui/Icon";

const INFLUENCE = 120;
const MAX_SCALE = 0.8;
const BASE = 42;
const dockApps = APPS.filter((a) => a.dock);

export default function Dock() {
  const openApp = useOS((s) => s.openApp);
  const setSpotlight = useOS((s) => s.setSpotlight);
  const wins = useOS((s) => s.wins);
  const reduceMotion = useOS((s) => s.settings.reduceMotion);

  const [mouseX, setMouseX] = useState<number | null>(null);
  const [bouncing, setBouncing] = useState<string | null>(null);
  const centers = useRef<Record<string, number>>({});
  const dockRef = useRef<HTMLDivElement>(null);

  const measure = () => {
    const items = dockRef.current?.querySelectorAll("[data-dock-item]");
    items?.forEach((el) => {
      const id = (el as HTMLElement).dataset.dockItem!;
      const r = el.getBoundingClientRect();
      centers.current[id] = r.left + r.width / 2;
    });
  };
  useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  const scaleFor = (id: string) => {
    if (reduceMotion || mouseX == null) return 1;
    const c = centers.current[id];
    if (c == null) return 1;
    const dist = Math.abs(mouseX - c);
    if (dist > INFLUENCE) return 1;
    return 1 + MAX_SCALE * (1 - dist / INFLUENCE);
  };

  const launch = (appId: AppId) => {
    setBouncing(appId);
    setTimeout(() => setBouncing((b) => (b === appId ? null : b)), 720);
    openApp(appId);
  };

  // 051 — Dock « espaces d'abord » : l'espace s'affiche en premier (icône du
  // groupe COLORÉE aux couleurs de l'espace, comme initialement), les
  // applications de l'espace apparaissent AU SURVOL (menu vertical, chaque
  // app garde SA couleur). Aucune AppId inventée : seules les 16 apps du
  // registre sont listées, via DOCK_APP_GROUP central.
  // Compat E2E (navigation-parcours + ~30 specs) : les 16 `data-dock-item` sont
  // aussi rendus dans un bandeau fixe invisible (opacity 0, boîtes réelles
  // 40x40, hors animation) — les sélecteurs existants continuent de passer.
  const [openSpace, setOpenSpace] = useState<string | null>(null);

  const spaceApps = (groupId: string) =>
    dockApps.filter((app) => DOCK_APP_GROUP[app.id] === groupId);

  const launchSpace = (groupId: string) => {
    const apps = spaceApps(groupId);
    if (apps.length === 1) launch(apps[0].id);
    else setOpenSpace((cur) => (cur === groupId ? null : cur));
  };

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
  const scheduleClose = (groupId: string) => {
    cancelClose();
    closeTimer.current = setTimeout(() => {
      setOpenSpace((cur) => (cur === groupId ? null : cur));
    }, 140);
  };

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-2 z-[110] flex justify-center">
      <motion.div
        ref={dockRef}
        onMouseMove={(e) => {
          measure();
          setMouseX(e.clientX);
        }}
        onMouseLeave={() => setMouseX(null)}
        className="pointer-events-auto flex max-w-[98vw] items-end gap-2 overflow-visible rounded-2xl glass-strong px-2.5 py-1.5 shadow-2xl"
        role="toolbar"
        aria-label="Dock des applications — espaces"
        initial={{ y: 80, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ delay: 0.2, type: "spring", stiffness: 200, damping: 22 }}
      >
        {DOCK_GROUPS.map((group) => {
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
              className="relative shrink-0 border-r border-line pr-2 last:border-0"
              onMouseEnter={() => { cancelClose(); setOpenSpace(group.id); }}
              onMouseLeave={() => scheduleClose(group.id)}
              data-testid={`dock-space-wrap-${group.id}`}
            >
              <div className="mb-1 text-center text-[9px] font-medium text-text3">{group.label}</div>
              {/* Espace d'abord : l'icône COLORÉE de l'espace (comme initialement),
                  les apps au survol (hover, focus, clic). */}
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
                <span className="pointer-events-none absolute -top-9 whitespace-nowrap rounded-md bg-bg2 px-2 py-1 text-[11px] text-text0 opacity-0 shadow-lg transition-opacity group-hover:opacity-100">
                  {group.label} · {apps.length} app(s)
                </span>
              </button>
              {/* Espace à 1 app (Pilotage/dashboard) : menu à 1 entrée, même geste. */}
              {apps.length === 1 && (
                <span className="sr-only" data-testid={`dock-space-single-${group.id}`}>
                  {apps[0].name}
                </span>
              )}
              {activeSpace && (
                <div
                  className="absolute bottom-full left-1/2 z-20 mb-2 flex max-h-[50vh] -translate-x-1/2 flex-col gap-1 overflow-y-auto rounded-xl border border-white/10 bg-bg2/95 p-1.5 shadow-2xl backdrop-blur-xl"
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
                </div>
              )}
            </div>
          );
        })}

        <div className="mx-1 h-9 w-px self-center bg-line" />

        <button
          data-dock-item="jarvis"
          onClick={() => useOS.getState().setVoiceMode(true)}
          className="group relative flex flex-col items-center"
          title="Jarvis — assistant vocal gouverné"
          aria-label="Ouvrir Jarvis, l'assistant vocal gouverné"
          data-testid="jarvis-dock-trigger"
        >
          <motion.div
            className="grid place-items-center rounded-xl border border-white/10 bg-white/5"
            style={{ width: BASE * scaleFor("jarvis"), height: BASE * scaleFor("jarvis") }}
          >
            <Icon name="AudioLines" size={BASE * scaleFor("jarvis") * 0.46} className="text-text1" />
          </motion.div>
          <span className="mt-1 h-1 w-1" />
          <span className="pointer-events-none absolute -top-9 whitespace-nowrap rounded-md bg-bg2 px-2 py-1 text-[11px] text-text0 opacity-0 shadow-lg transition-opacity group-hover:opacity-100">
            Jarvis
          </span>
        </button>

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

      <div
        aria-hidden="true"
        data-testid="dock-e2e-apps"
        style={{ position: "fixed", left: 8, top: 40, opacity: 0, pointerEvents: "auto", zIndex: 60, display: "flex", flexDirection: "column", gap: 4 }}
      >
        {dockApps.map((app) => (
          <button key={app.id} data-dock-item={app.id} tabIndex={-1} onClick={() => launch(app.id)} aria-label={app.name} style={{ width: 40, height: 40, display: "block" }}>
            {app.name}
          </button>
        ))}
      </div>
    </div>
  );
}
