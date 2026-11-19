/**
 * KelyOS — préférences des orbes (spec 060, moteur d'orbes).
 *
 * `activeOrbId` : orbe affichée en fond du bureau.
 * `removedIds`   : orbes retirées du catalogue visible par l'utilisateur —
 *                  la suppression est logique (localStorage), jamais physique :
 *                  le thème reste dans orb.js et `restoreAll()` les ramène.
 * Persistance navigateur uniquement — préférence d'interface, pas donnée métier.
 */
import { create } from "zustand";
import { DEFAULT_ORB_ID, ORB_CATALOGUE, orbById, type OrbDef } from "@/lib/orbs/catalogue";

const ACTIVE_KEY = "kelyos-orb-active";
const REMOVED_KEY = "kelyos-orbs-removed";

function readIds(key: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(key);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

const MIGRATED_KEY = "kelyos-orb-migrated-v1";

function initialActive(): string {
  if (typeof window === "undefined") return DEFAULT_ORB_ID;
  const id = window.localStorage.getItem(ACTIVE_KEY);
  // Migration 14/11 : l'ancien défaut « Classique » (particules) est promu
  // une seule fois vers le modèle 3D par défaut — un choix ultérieur est
  // toujours respecté.
  if (id === "default" && !window.localStorage.getItem(MIGRATED_KEY)) {
    window.localStorage.setItem(MIGRATED_KEY, "1");
    window.localStorage.setItem(ACTIVE_KEY, DEFAULT_ORB_ID);
    return DEFAULT_ORB_ID;
  }
  // L'actif persisté peut avoir été supprimé depuis — on valide au premier accès.
  return id && orbById(id) ? id : DEFAULT_ORB_ID;
}

interface OrbsState {
  activeOrbId: string;
  removedIds: string[];
  /** Orbes visibles dans le catalogue (toutes sauf supprimées). */
  availableOrbs: () => OrbDef[];
  isRemoved: (id: string) => boolean;
  /** Sélectionne une orbe du catalogue — l'actif ne peut pas être supprimé. */
  selectOrb: (id: string) => void;
  /** Retire une orbe du catalogue. Si c'était l'active → retour au défaut. */
  removeOrb: (id: string) => void;
  /** Réintègre une orbe supprimée dans le catalogue. */
  restoreOrb: (id: string) => void;
  /** Réintègre tout le catalogue d'usine. */
  restoreAll: () => void;
}

export const useOrbs = create<OrbsState>((set, get) => {
  const persist = (activeOrbId: string, removedIds: string[]) => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(ACTIVE_KEY, activeOrbId);
    window.localStorage.setItem(REMOVED_KEY, JSON.stringify(removedIds));
  };

  /** L'actif doit toujours être une orbe disponible — sinon repli défaut. */
  const sanitize = (activeOrbId: string, removedIds: string[]): string => {
    if (!removedIds.includes(activeOrbId) && orbById(activeOrbId)) return activeOrbId;
    return DEFAULT_ORB_ID;
  };

  return {
    activeOrbId: initialActive(),
    removedIds: readIds(REMOVED_KEY),

    availableOrbs: () => ORB_CATALOGUE.filter((o) => !get().removedIds.includes(o.id)),
    isRemoved: (id) => get().removedIds.includes(id),

    selectOrb: (id) => {
      if (!orbById(id) || get().removedIds.includes(id)) return;
      set({ activeOrbId: id });
      persist(id, get().removedIds);
    },

    removeOrb: (id) => {
      if (!orbById(id)) return;
      const removedIds = get().removedIds.includes(id) ? get().removedIds : [...get().removedIds, id];
      const activeOrbId = sanitize(get().activeOrbId, removedIds);
      set({ removedIds, activeOrbId });
      persist(activeOrbId, removedIds);
    },

    restoreOrb: (id) => {
      if (!get().removedIds.includes(id)) return;
      const removedIds = get().removedIds.filter((x) => x !== id);
      set({ removedIds });
      persist(get().activeOrbId, removedIds);
    },

    restoreAll: () => {
      set({ removedIds: [] });
      persist(get().activeOrbId, []);
    },
  };
});
