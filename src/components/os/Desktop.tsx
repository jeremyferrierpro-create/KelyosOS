/* eslint-disable @next/next/no-img-element */
"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useOS } from "@/store/useOS";
import { useKelyos } from "@/store/useKelyos";
import Wallpaper from "./Wallpaper";
import KelyosOrb from "./KelyosOrb";
import VoiceStage from "./VoiceStage";
import Boot from "./Boot";
import MenuBar from "./MenuBar";
import Dock from "./Dock";
import WindowManager from "./WindowManager";
import Spotlight from "./Spotlight";
import ControlCenter from "./ControlCenter";
import Notifications from "./Notifications";
import { useSession } from "@/lib/session/useSession";

export default function Desktop() {
  const [mounted, setMounted] = useState(false);
  const booted = useOS((s) => s.booted);
  const accent = useOS((s) => s.settings.accent);
  const settingsReduce = useOS((s) => s.settings.reduceMotion);
  const systemReduce = useReducedMotion();
  const reduce = systemReduce === true || settingsReduce;
  const setSpotlight = useOS((s) => s.setSpotlight);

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
      {/* KelyOS crest — l'orbe vocale 3D réactive (spec 060) en fond du
          bureau, à la place de l'ancien filigrane logo.png */}
      <KelyosOrb />
      <AnimatePresence>{!booted && <Boot key="boot" />}</AnimatePresence>
      {booted && (
        <motion.div
          initial={{ opacity: reduce ? 1 : 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: reduce ? 0 : 0.5, ease: "easeOut" }}
        >
          <MenuBar />
          <WindowManager />
          <Dock />
          {/* Scène vocale ultra-épurée (spec 060 US6) : orbe + heure/date +
              tour Q/R sous l'orbe + 3 icônes. RIEN à côté du dock — retour
              propriétaire du 15/11 : la zone de résultat latérale est retirée,
              tout vit sous l'orbe (VoiceStage). */}
          <VoiceStage />
          <Spotlight />
          <ControlCenter />
          <Notifications />
        </motion.div>
      )}
    </div>
  );
}
