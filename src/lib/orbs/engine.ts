/**
 * KelyOS — moteur des orbes (spec 060).
 *
 * Responsabilités :
 *  - générateur : charge THREE.js + orb_models.js + orb.js (une fois),
 *    instancie l'orbe via `window.createOrb(canvas)` ;
 *  - entrées vocales : se synchronise sur `useVoiceOrb` — état FSM
 *    (idle/listening/thinking/speaking) → `setState`, niveau PCM → `setVolume` ;
 *  - thème actif : suit `useOrbs.activeOrbId` via le catalogue → `setTheme` ;
 *  - cycle de vie : `destroy()` libère renderer, modèles et listeners.
 *
 * Le moteur ne connaît ni React ni le DOM Kelyos — KelyosOrb.tsx est le seul
 * point de montage. WebGL indisponible = dégradation silencieuse (orbe muette,
 * Kelyos fonctionne).
 */
import { ORB_CATALOGUE, orbById } from "./catalogue";
import { useVoiceOrb, type OrbApi, type OrbState } from "@/store/useVoiceOrb";
import { useOrbs } from "@/store/useOrbs";

declare global {
  interface Window {
    THREE?: unknown;
    createOrb?: (canvas: HTMLCanvasElement) => OrbApi;
    __kelyosOrbScripts?: Promise<void>;
  }
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = src;
    el.async = false;
    el.onload = () => resolve();
    el.onerror = () => reject(new Error(`script ${src} non chargé`));
    document.head.appendChild(el);
  });
}

function ensureScripts(): Promise<void> {
  if (window.__kelyosOrbScripts) return window.__kelyosOrbScripts;
  window.__kelyosOrbScripts = (async () => {
    await loadScript("/orb/three.min.js");
    await loadScript("/orb/orb_models.js");
    await loadScript("/orb/orb.js");
    if (typeof window.createOrb !== "function") throw new Error("createOrb absent");
  })();
  return window.__kelyosOrbScripts;
}

export class OrbEngine {
  private api: OrbApi | null = null;
  private unsubs: Array<() => void> = [];
  private mounted = false;
  // Jeton de montage : le double-montage React StrictMode (effet → cleanup →
  // effet) peut résoudre deux `ensureScripts()` en vol. Sans jeton, chaque
  // continuation créerait un WebGLRenderer sur le MÊME canvas/contexte GL —
  // d'où les « uniform: location is not from the associated program ».
  private mountId = 0;

  /** Monte l'orbe sur un canvas. Idempotent : un second appel détruit puis recrée. */
  async mount(canvas: HTMLCanvasElement): Promise<void> {
    if (this.mounted) this.unmount();
    const id = ++this.mountId;
    this.mounted = true;

    try {
      await ensureScripts();
    } catch {
      if (id === this.mountId) this.mounted = false;
      return; // WebGL/scripts absents : orbe muette, jamais de crash
    }
    if (!this.mounted || id !== this.mountId || !window.createOrb) return;

    this.api = window.createOrb(canvas);
    useVoiceOrb.getState().setApi(this.api);

    // État vocal → orbe.
    this.unsubs.push(
      useVoiceOrb.subscribe((s, prev) => {
        if (s.orbState !== prev.orbState) this.api?.setState(s.orbState);
        if (s.volume !== prev.volume) this.api?.setVolume(s.volume);
      }),
    );

    // Thème actif → orbe (catalogue → themeKey du moteur).
    const applyTheme = () => {
      const { activeOrbId } = useOrbs.getState();
      const def = orbById(activeOrbId);
      // Une orbe « supprimée » ou inconnue retombe sur le défaut moteur.
      this.api?.setTheme(def && !useOrbs.getState().isRemoved(def.id) ? def.id : "default");
    };
    this.unsubs.push(useOrbs.subscribe(applyTheme));
    applyTheme();

    // État vocal courant au moment du montage.
    this.api.setState(useVoiceOrb.getState().orbState);
    this.api.setVolume(useVoiceOrb.getState().volume);
  }

  unmount(): void {
    // Invalide tout mount() encore en vol (scripts en chargement).
    this.mountId++;
    this.mounted = false;
    for (const u of this.unsubs) u();
    this.unsubs = [];
    this.api?.destroy();
    this.api = null;
    this.mounted = false;
    useVoiceOrb.getState().setApi(null);
  }

  /** Thèmes réellement exposés par le moteur (vérification catalogue ↔ orb.js). */
  static engineThemes(): readonly string[] {
    return ORB_CATALOGUE.map((o) => o.id);
  }
}

export const orbEngine = new OrbEngine();
