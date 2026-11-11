/**
 * Script de validation Ollama - Phase 2
 *
 * Valide que Ollama tourne, que qwen3:1.7b est installé,
 * et teste la génération + embeddings.
 */

import { createOllamaProvider } from "../src/lib/planner/providers/ollama";
import { plannerConfig, KNOWN_OLLAMA_MODELS } from "../src/lib/planner/config";

async function validateOllama() {
  console.log("=== Validation Ollama - Phase 2 ===\n");

  const config = plannerConfig();
  const provider = createOllamaProvider({ config });

  // 1. Vérifier la connexion
  console.log("1. Test de connexion Ollama...");
  try {
    const tagsRes = await fetch(`${config.ollamaUrl}/api/tags`);
    if (!tagsRes.ok) {
      throw new Error(`HTTP ${tagsRes.status}`);
    }
    const tagsData = await tagsRes.json();
    console.log(`✅ Ollama accessible sur ${config.ollamaUrl}`);
    console.log(`   Modèles installés: ${tagsData.models?.map((m: any) => m.name).join(", ") || "aucun"}`);
  } catch (e) {
    console.log(`❌ Ollama injoignable: ${e instanceof Error ? e.message : String(e)}`);
    console.log("\nSolution: Lancez 'ollama serve' dans un terminal.");
    process.exit(1);
  }

  // 2. Vérifier qwen3:1.7b
  console.log("\n2. Vérification qwen3:1.7b...");
  if (!KNOWN_OLLAMA_MODELS.includes("qwen3:1.7b")) {
    console.log("❌ qwen3:1.7b n'est pas dans la liste des modèles connus");
    process.exit(1);
  }
  console.log("✅ qwen3:1.7b est dans la liste des modèles connus");

  // 3. Tester la génération
  console.log("\n3. Test de génération (qwen3:1.7b)...");
  const t0 = Date.now();
  try {
    const result = await provider.generateText(
      [{ role: "system", content: "Tu es un assistant concis." }, { role: "user", content: "Dis 'OK' en une seule lettre." }],
      { model: "qwen3:1.7b" }
    );
    const duration = Date.now() - t0;
    console.log(`✅ Génération réussie (${duration}ms)`);
    console.log(`   Modèle utilisé: ${result.model}`);
    console.log(`   Réponse: "${result.text.trim()}"`);
  } catch (e) {
    console.log(`❌ Génération échouée: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }

  // 4. Tester les embeddings
  console.log("\n4. Test d'embeddings (nomic-embed-text)...");
  const t1 = Date.now();
  try {
    const embeddings = await provider.embed(["test embedding"]);
    const duration = Date.now() - t1;
    console.log(`✅ Embeddings réussis (${duration}ms)`);
    console.log(`   Dimension: ${embeddings[0]?.length || 0}`);
    console.log(`   Nombre de vecteurs: ${embeddings.length}`);
  } catch (e) {
    console.log(`❌ Embeddings échoués: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }

  // 5. Test du rôle tools
  console.log("\n5. Test du rôle tools (qwen3:4b)...");
  try {
    const result = await provider.generateText(
      [{ role: "system", content: "Tu es un expert en code." }, { role: "user", content: "Explique en une phrase ce qu'est une fonction." }],
      { role: "tools" }
    );
    console.log(`✅ Rôle tools réussi`);
    console.log(`   Modèle utilisé: ${result.model}`);
    console.log(`   Réponse: "${result.text.trim().slice(0, 100)}..."`);
  } catch (e) {
    console.log(`❌ Rôle tools échoué: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }

  console.log("\n=== Validation Ollama terminée avec succès ===");
  console.log("\nOllama est prêt à être utilisé comme cerveau principal pour les agents.");
}

validateOllama().catch((e) => {
  console.error("Erreur fatale:", e);
  process.exit(1);
});
