import { runVoiceControllerTests } from "./voice-controller.test.js";

async function main() {
  console.log("=== BATERIA DE PRUEBAS UNITARIAS FRONTEND: IA PARA IoT (PRACTICA 5.3) ===");
  const results = await runVoiceControllerTests();

  let passed = 0;
  for (const r of results) {
    const tag = r.passed ? "[PASS]" : "[FAIL]";
    console.log(`${tag} ${r.name}`);
    if (!r.passed) {
      console.error(`       Detalle: ${r.details}`);
    } else {
      passed += 1;
    }
  }

  console.log(`\nResumen Frontend: ${passed} / ${results.length} pruebas aprobadas.`);
  if (passed !== results.length) {
    process.exit(1);
  }
}

main();
