/**
 * Diagnostic voix Kelyos — vérifie STT, TTS, session, Ollama
 */

// Ce script doit être exécuté dans le navigateur (console)
// ou via un test E2E

console.log("=== Diagnostic Voix Kelyos ===\n");

// 1. Vérifier support reconnaissance
console.log("1. Reconnaissance vocale (STT):");
const hasSpeechRecognition = "SpeechRecognition" in window || "webkitSpeechRecognition" in window;
console.log(`   Supportée: ${hasSpeechRecognition ? "✅ OUI" : "❌ NON"}`);
if (!hasSpeechRecognition) {
  console.log("   → Navigateur ne supporte pas SpeechRecognition (utilisez Chrome/Edge)");
}

// 2. Vérifier support synthèse
console.log("\n2. Synthèse vocale (TTS):");
const hasSpeechSynthesis = "speechSynthesis" in window;
console.log(`   Supportée: ${hasSpeechSynthesis ? "✅ OUI" : "❌ NON"}`);
if (hasSpeechSynthesis) {
  const voices = window.speechSynthesis.getVoices();
  const frenchVoices = voices.filter(v => v.lang.startsWith("fr"));
  console.log(`   Voix disponibles: ${voices.length}`);
  console.log(`   Voix françaises: ${frenchVoices.length}`);
  if (frenchVoices.length > 0) {
    console.log(`   Exemples: ${frenchVoices.slice(0, 3).map(v => v.name).join(", ")}`);
  } else {
    console.log("   ⚠️ Aucune voix française — la synthèse sera en anglais");
  }
}

// 3. Vérifier session
console.log("\n3. Session:");
fetch("/api/session", { credentials: "same-origin" })
  .then(r => r.json())
  .then(data => {
    console.log(`   Session: ${data.authenticated ? "✅ CONNECTÉE" : "❌ NON CONNECTÉE"}`);
    if (data.principal) {
      console.log(`   Utilisateur: ${data.principal.email || data.principal.id}`);
      console.log(`   Tenant: ${data.principal.tenantId}`);
    }
    if (!data.authenticated) {
      console.log("   → Connectez-vous pour utiliser les fonctionnalités gouvernées");
    }
  })
  .catch(e => console.log(`   ❌ Erreur session: ${e.message}`));

// 4. Vérifier Ollama
console.log("\n4. Ollama (cerveau local):");
fetch("http://127.0.0.1:11434/api/tags")
  .then(r => r.json())
  .then(data => {
    const models = data.models?.map(m => m.name) || [];
    console.log(`   Modèles installés: ${models.join(", ") || "aucun"}`);
    console.log(`   qwen3:1.7b: ${models.includes("qwen3:1.7b") ? "✅" : "❌"}`);
    console.log(`   qwen3:4b: ${models.includes("qwen3:4b") ? "✅" : "❌"}`);
    console.log(`   qwen2.5-coder:3b: ${models.includes("qwen2.5-coder:3b") ? "✅" : "❌"}`);
    console.log(`   nomic-embed-text: ${models.includes("nomic-embed-text") ? "✅" : "❌"}`);
  })
  .catch(e => console.log(`   ❌ Ollama injoignable: ${e.message}`));

// 5. Vérifier sidecar TTS
console.log("\n5. Sidecar TTS (NeuTTS):");
fetch("http://127.0.0.1:8765/health")
  .then(r => r.json())
  .then(data => {
    console.log(`   Status: ${data.ok ? "✅ ACTIF" : "❌ INACTIF"}`);
    if (data.model) console.log(`   Modèle: ${data.model}`);
    if (!data.ok) console.log(`   → Lancez: python scripts/kelyos-tts-sidecar.py`);
  })
  .catch(e => console.log(`   ❌ Sidecar injoignable: ${e.message}`));

// 6. Vérifier permissions micro
console.log("\n6. Permissions micro:");
if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
  navigator.mediaDevices.getUserMedia({ audio: true })
    .then(stream => {
      console.log("   ✅ Micro autorisé");
      stream.getTracks().forEach(t => t.stop());
    })
    .catch(e => {
      console.log(`   ❌ Micro refusé: ${e.name} - ${e.message}`);
      console.log("   → Autorisez le micro dans les réglages du navigateur");
    });
} else {
  console.log("   ❌ getUserMedia non supporté");
}

console.log("\n=== Fin du diagnostic ===");
console.log("\nSi la reconnaissance ne marche pas :");
console.log("1. Vérifiez que vous utilisez Chrome ou Edge");
console.log("2. Autorisez le micro dans les réglages du site");
console.log("3. Vérifiez que la session est active");
console.log("4. Ollama doit tourner pour les réponses intelligentes");
