"use client";

/**
 * KelyOS — orbe vocale 3D de fond de bureau (spec 060).
 *
 * Point de montage unique du moteur d'orbes (`src/lib/orbs/engine.ts`) :
 * même position que l'ancien filigrane logo.png (centre, z-0, pointeur
 * transparent), mais RÉACTIVE — états vocaux et niveau sonore pilotés par
 * useVoiceOrb, thème choisi dans Paramètres → Orbes.
 */
import { useEffect, useRef } from "react";
import { orbEngine } from "@/lib/orbs/engine";

export default function KelyosOrb() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    void orbEngine.mount(canvas);
    return () => orbEngine.unmount();
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 h-full w-full"
    />
  );
}
