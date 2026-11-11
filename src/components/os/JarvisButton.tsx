/** 051 — Bouton Jarvis global : ouvre l'orbe vocal depuis n'importe où.
 * Même geste que le micro de la barre de menus (setVoiceMode(true)),
 * testid stable pour E2E : `jarvis-trigger`. */
"use client";

import { useOS } from "@/store/useOS";
import Icon from "@/components/ui/Icon";

export default function JarvisButton({ testId = "jarvis-trigger" }: { testId?: string }) {
  const setVoiceMode = useOS((s) => s.setVoiceMode);
  return (
    <button
      onClick={() => setVoiceMode(true)}
      className="grid place-items-center rounded-xl border border-white/10 bg-white/5 hover:bg-white/10"
      style={{ width: 42, height: 42 }}
      title="Jarvis — assistant vocal gouverné"
      aria-label="Ouvrir Jarvis, l'assistant vocal gouverné"
      data-testid={testId}
    >
      <Icon name="AudioLines" size={19} className="text-text1" />
    </button>
  );
}
