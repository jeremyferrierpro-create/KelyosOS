/* eslint-disable @next/next/no-img-element */
"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useOS } from "@/store/useOS";
import { useKelyos } from "@/store/useKelyos";
import Wallpaper from "./Wallpaper";
import Boot from "./Boot";
import DesktopWidgets from "./DesktopWidgets";
import MenuBar from "./MenuBar";
import Dock from "./Dock";
import WindowManager from "./WindowManager";
import Spotlight from "./Spotlight";
import ControlCenter from "./ControlCenter";
import Notifications from "./Notifications";
import VoiceOrb from "./VoiceOrb";
import JarvisButton from "./JarvisButton";
import { useSession } from "@/lib/session/useSession";
import { asset } from "@/lib/env";

export default function Desktop() {
  const [mounted, setMounted] = useState(false);
  const booted = useOS((s) => s.booted);
  const accent = useOS((s) => s.settings.accent);
  const settingsReduce = useOS((s) => s.settings.reduceMotion);
  const systemReduce = useReducedMotion();
  const reduce = systemReduce === true || settingsReduce;
  const spotlightOpen = useOS((s) => s.spotlightOpen);
  const setSpotlight = useOS((s) => s.setSpotlight);
  const wins = useOS((s) => s.wins);

  useEffect(() => setMounted(true), []);

  // Read-through Neon : au démarrage, restaurer missions & artefacts depuis la base.
  // Phase 4F : relire ensuite l'état RÉEL des missions gouvernées depuis kernel_missions
  // (source de vérité) — pas uniquement le cache localStorage.
  useEffect(() => {
    if (booted) {
      void useKelyos
        .getState()
        .hydrateFromNeon()
        .then(() => useKelyos.getState().rehydrateGoverned());
    }
  }, [booted]);

  // Feature 013 (P048) : l'état de session est lu AU DÉMARRAGE, avant toute requête
  // métier. L'interface connaît donc son identité sans essuyer un 401.
  useEffect(() => {
    if (booted) void useSession.getState().refresh();
  }, [booted]);

  // Moteur #18 : le retour du consentement Google arrive avec `?app=settings&section=messagerie&mail=…`
  // dans l'URL. On ouvre Réglages sur l'onglet Messagerie et on affiche le verdict, au lieu de
  // laisser l'utilisateur deviner pourquoi rien ne s'est connecté.
  useEffect(() => {
    if (!booted || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("app") !== "settings" || params.get("section") !== "messagerie") return;
    const verdict = params.get("mail");
    const reason = params.get("reason");
    if (verdict === "connected") {
      useOS.getState().openApp("settings");
      window.setTimeout(() => window.dispatchEvent(new CustomEvent("kelyos:settings-tab", { detail: "messagerie" })), 100);
      const account = params.get("account");
      useOS.getState().notify({ title: "Boîte connectée", body: account ? `${account} est connectée.` : "Boîte Gmail connectée." });
    } else if (verdict === "error") {
      useOS.getState().openApp("settings");
      window.setTimeout(() => window.dispatchEvent(new CustomEvent("kelyos:settings-tab", { detail: "messagerie" })), 100);
      useOS.getState().notify({ title: "Connexion Google refusée", body: reason ?? "Consentement incomplet.", icon: "Mail", color: "#fb7185" });
    }
    if (verdict) {
      params.delete("mail");
      params.delete("reason");
      params.delete("account");
      const rest = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${rest ? `?${rest}` : ""}`);
    }
  }, [booted]);

  // sync accent into the CSS custom property
  useEffect(() => {
    document.documentElement.style.setProperty("--accent", accent);
  }, [accent]);

  // global keyboard shortcuts
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const meta = e.metaKey || e.ctrlKey;
      if (meta && (e.key === "k" || e.key === " ")) {
        e.preventDefault();
        setSpotlight(!useOS.getState().spotlightOpen);
      } else if (e.key === "Escape") {
        const os = useOS.getState();
        if (os.spotlightOpen) os.setSpotlight(false);
        if (os.controlCenterOpen) os.setControlCenter(false);
        if (os.notifCenterOpen) os.setNotifCenter(false);
        if (os.kelyosMenuOpen) os.setKelyosMenu(false);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [setSpotlight]);

  if (!mounted) return <div className="fixed inset-0 bg-bg0" />;

  return (
    <div className="fixed inset-0 overflow-hidden">
      <Wallpaper />
      {/* KelyOS crest — filigrane « Superman » en fond du bureau */}
      <img
        src={asset("/logo.png")}
        alt=""
        aria-hidden="true"
        draggable={false}
        className="pointer-events-none fixed left-1/2 top-1/2 z-0 h-[54vmin] w-[54vmin] -translate-x-1/2 -translate-y-1/2 select-none opacity-[0.06] mix-blend-screen"
      />
      <AnimatePresence>{!booted && <Boot key="boot" />}</AnimatePresence>
      {booted && (
        <motion.div
          initial={{ opacity: reduce ? 1 : 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: reduce ? 0 : 0.5, ease: "easeOut" }}
        >
          <DesktopWidgets />
          <MenuBar />
          <WindowManager />
          <Dock />
          <Spotlight />
          <ControlCenter />
          <Notifications />
          <VoiceOrb />
          {/* 051 — bouton Jarvis global : omniprésent, hors fenêtre, même geste que le micro */}
          <div className="pointer-events-auto fixed bottom-2 right-2 z-[115]">
            <JarvisButton />
          </div>
          {/* spotlight hint, bottom-left */}
          {wins.length === 0 && !spotlightOpen && (
            <div className="pointer-events-none fixed bottom-24 left-6 z-0">
              <div className="flex items-center gap-2 text-[12px] text-text2">
                Press{" "}
                <kbd className="rounded bg-white/10 px-1.5 py-0.5 text-[11px]">⌘K</kbd>{" "}
                for Spotlight
              </div>
            </div>
          )}
        </motion.div>
      )}
    </div>
  );
}
