/* eslint-disable @next/next/no-img-element */
"use client";

import { useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useOS } from "@/store/useOS";
import { useKelyos } from "@/store/useKelyos";
import Icon from "@/components/ui/Icon";
import SessionMenu from "@/components/os/SessionMenu";
import VoicePanel from "@/components/os/VoicePanel";
import BriefingOverlay from "@/components/os/BriefingOverlay";
import { useBriefing } from "@/store/useBriefing";
import { useVoiceControl } from "@/store/useVoiceControl";
import { APPS } from "@/lib/apps";
import { asset } from "@/lib/env";

/** États moteurs vocaux honnêtes — à côté du logo (spec 060 US6). */
function VoiceEngineStatus() {
  const snap = useVoiceControl((s) => s.snap);
  const dot = (state: string) =>
    state === "connected"
      ? "bg-emerald-400"
      : state === "unavailable"
        ? "bg-rose-400"
        : state === "auth-required"
          ? "bg-amber-300"
          : "bg-white/30";
  const sessionState = snap.sessionActive ? "connected" : snap.connecting ? "declared" : "unavailable";
  return (
    <div className="ml-2 hidden items-center gap-2.5 text-[10px] uppercase tracking-[0.12em] text-text3 sm:flex">
      <span className="flex items-center gap-1" title={`llama-server : ${snap.llamaState}`}>
        <span className={`h-1.5 w-1.5 rounded-full ${dot(snap.llamaState)}`} />
        llama
      </span>
      <span className="flex items-center gap-1" title={`ollama : ${snap.ollamaState}`}>
        <span className={`h-1.5 w-1.5 rounded-full ${dot(snap.ollamaState)}`} />
        ollama
      </span>
      <span className="flex items-center gap-1" title={`session vocale : ${sessionState}`}>
        <span className={`h-1.5 w-1.5 rounded-full ${dot(sessionState)}`} />
        session
      </span>
    </div>
  );
}

export default function MenuBar() {
  const kelyosMenuOpen = useOS((s) => s.kelyosMenuOpen);
  const setKelyosMenu = useOS((s) => s.setKelyosMenu);
  const setSpotlight = useOS((s) => s.setSpotlight);
  const setControlCenter = useOS((s) => s.setControlCenter);
  const setNotifCenter = useOS((s) => s.setNotifCenter);
  const openApp = useOS((s) => s.openApp);
  const notifs = useOS((s) => s.notifs);

  const status = useKelyos((s) => s.agentStatus);
  const busy = useKelyos((s) => s.busy);
  const working = Object.values(status).filter((v) => v === "working").length;

  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node))
        setKelyosMenu(false);
    };
    window.addEventListener("mousedown", h);
    return () => window.removeEventListener("mousedown", h);
  }, [setKelyosMenu]);

  return (
    <div className="fixed inset-x-0 top-0 z-[120] flex h-[30px] items-center justify-between px-3 text-[13px] glass-strong border-b border-line">
      {/* left */}
      <div className="flex items-center gap-1" ref={menuRef}>
        <button
          onClick={() => setKelyosMenu(!kelyosMenuOpen)}
          className="grid h-[22px] w-[22px] place-items-center overflow-hidden rounded-md accent-grad text-white hover:brightness-110"
          aria-label="Kelyos menu"
        >
          <img src={asset("/logo.png")} alt="" aria-hidden="true" className="h-[16px] w-[16px] object-contain" draggable={false} />
        </button>
        {/* Spec 060 US6 (T055) — les boutons File/View/Agents factices et
            l'horloge sont retirés : les états moteurs honnêtes prennent leur
            place à côté du logo (retour propriétaire 14/11). */}
        <VoiceEngineStatus />

        <AnimatePresence>
          {kelyosMenuOpen && (
            <motion.div
              initial={{ opacity: 0, y: -6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.98 }}
              transition={{ duration: 0.14 }}
              className="absolute left-0 top-8 w-60 overflow-hidden rounded-xl glass-strong p-1.5 shadow-2xl"
            >
              <MenuItem
                label="About Kelyos"
                icon="Info"
                onClick={() => {
                  window.open("/about", "_blank");
                  setKelyosMenu(false);
                }}
              />
              <MenuItem
                label="Briefing du jour"
                icon="Sunrise"
                onClick={() => {
                  setKelyosMenu(false);
                  void useBriefing.getState().openToday("briefing");
                }}
              />
              <MenuItem
                label="Spotlight Search"
                icon="Search"
                shortcut="⌘K"
                onClick={() => {
                  setSpotlight(true);
                  setKelyosMenu(false);
                }}
              />
              <div className="my-1 h-px bg-line" />
              <MenuItem
                label="System Settings"
                icon="Settings"
                onClick={() => {
                  openApp("settings");
                  setKelyosMenu(false);
                }}
              />
              <div className="my-1 h-px bg-line" />
              {/* Applications : liste dérivée d'APPS (garde anti-liste
                  re-déclarée — le shell ne nomme jamais une app). */}
              <div className="max-h-44 overflow-y-auto">
                {APPS.map((app) => (
                  <MenuItem
                    key={app.id}
                    label={app.name}
                    icon={app.icon}
                    onClick={() => {
                      openApp(app.id);
                      setKelyosMenu(false);
                    }}
                  />
                ))}
              </div>
              <div className="my-1 h-px bg-line" />
              <MenuItem
                label="Reboot Kelyos"
                icon="RotateCcw"
                onClick={() => {
                  setKelyosMenu(false);
                  useOS.getState().setBooted(false);
                }}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* right */}
      <div className="flex items-center gap-1.5 text-text1">
        {(working > 0 || busy) && (
          <div className="flex items-center gap-1.5 rounded-md bg-accent-soft px-2 py-0.5 text-[11px] text-text0">
            <Icon name="Loader" size={12} className="animate-spin-slow" />
            {working > 0 ? `${working} agent${working > 1 ? "s" : ""} working` : "thinking"}
          </div>
        )}
        <button
          onClick={() =>
            setNotifCenter(!useOS.getState().notifCenterOpen)
          }
          className="relative rounded-md p-1 hover:bg-white/10"
          title="Notifications"
        >
          <Icon name="Bell" size={15} />
          {notifs.length > 0 && (
            <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-bad" />
          )}
        </button>
        <button
          onClick={() =>
            setControlCenter(!useOS.getState().controlCenterOpen)
          }
          className="rounded-md p-1 hover:bg-white/10"
          title="Control Center"
        >
          <Icon name="SlidersHorizontal" size={15} />
        </button>
        {/* Spec 060 US6 (T055) — plus de micro ni d'horloge ici : les 3
            icônes de contrôle et l'heure/date vivent dans la VoiceStage. */}
        {/* Feature 013 (P048) — état de session lisible sans essuyer un 401 métier. */}
        <SessionMenu />
      </div>
      {/* Moteur vocal headless : session persistante, piloté depuis
          Paramètres → Voix / Orbe (useVoiceControl) et la scène. */}
      <VoicePanel />
      {/* specs/070 — overlay briefing hors dock : ré-ouvrable via le menu
          Kelyos ou l'orbe ; lit l'artefact persisté, jamais le LLM. */}
      <BriefingOverlay />
    </div>
  );
}

function MenuItem({
  label,
  icon,
  shortcut,
  onClick,
}: {
  label: string;
  icon: string;
  shortcut?: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] text-text1 hover:bg-accent hover:text-white"
    >
      <Icon name={icon} size={14} />
      <span className="flex-1 text-left">{label}</span>
      {shortcut && <span className="text-[11px] opacity-60">{shortcut}</span>}
    </button>
  );
}
