// Cadena de respaldo de la viabilidad: GLM de barato a caro (glm-5 último) y sin glm-4.5-air cuando las bases no le caben.
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('cadena de viabilidad: orden, y air se salta con bases grandes', async () => {
  process.env.ZAI_API_KEY ||= 'x';
  process.env.KIMI_API_KEY ||= 'x';
  delete process.env.GEMINI_API_KEY;
  for (const k of ['GLM_TEXT_MODEL', 'GLM_TEXT_MODEL_FALLBACK', 'GLM_TEXT_MODEL_FALLBACK2', 'KIMI_MODELO']) delete process.env[k];
  const { cfgViabilidadRespaldos } = await import('../gemini');
  const activo = { baseURL: '', keyEnv: 'ZAI_API_KEY', model: 'glm-4.7-flashx', sinThinking: true };
  const modelos = (chars: number) => cfgViabilidadRespaldos(activo, chars).map((c) => c.model);
  assert.deepEqual(modelos(50_000).slice(0, 3), ['glm-4.5-air', 'glm-4.7', 'glm-5']);
  assert.deepEqual(modelos(390_000).slice(0, 2), ['glm-4.7', 'glm-5']);
});
