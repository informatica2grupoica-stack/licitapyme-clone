// Cadena de respaldo de la viabilidad: GLM de barato a caro (glm-5 último) y sin glm-4.5-air cuando las bases no le caben.
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('cadena de viabilidad: orden, y air se salta con bases grandes', async () => {
  process.env.ZAI_API_KEY ||= 'x';
  process.env.KIMI_API_KEY ||= 'x';
  delete process.env.GEMINI_API_KEY;
  for (const k of ['GLM_TEXT_MODEL', 'GLM_TEXT_MODEL_FALLBACK', 'GLM_TEXT_MODEL_FALLBACK2', 'KIMI_MODELO', 'VIABILIDAD_PROVEEDOR']) delete process.env[k];
  process.env.KIMI_MODELO = 'kimi-k3';
  const { cfgViabilidadRespaldos, PROVEEDOR_VIABILIDAD } = await import('../gemini');
  assert.equal(PROVEEDOR_VIABILIDAD, 'zai');   // la viabilidad parte con GLM (dueño, 24-dic-2026)
  const activo = { baseURL: '', keyEnv: 'ZAI_API_KEY', model: 'glm-4.7-flashx', sinThinking: true };
  const modelos = (chars: number) => cfgViabilidadRespaldos(activo, chars).map((c) => c.model);
  assert.deepEqual(modelos(50_000).slice(0, 3), ['glm-4.5-air', 'glm-4.7', 'glm-5']);
  assert.deepEqual(modelos(390_000).slice(0, 2), ['glm-4.7', 'glm-5']);
  // Si parte Kimi K2.6: K3 segundo y después los GLM.
  const kimi = { baseURL: '', keyEnv: 'KIMI_API_KEY', model: 'kimi-k2.6', sinThinking: true, kimi: true };
  assert.deepEqual(cfgViabilidadRespaldos(kimi, 390_000).map((c) => c.model), ['kimi-k3', 'glm-4.7-flashx', 'glm-4.7', 'glm-5']);
});
