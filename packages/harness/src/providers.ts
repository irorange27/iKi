import { addProvider, getProviders } from '@iki/store/providers';
import type { Provider } from '@iki/core/types/provider';
import {
  detectPiEnvProviders,
  getPiBuiltinProvider,
  listPiBuiltinProviders,
  type PiProviderSummary,
} from '@iki/llm-pi-ai/pi_catalog';

export {
  detectPiEnvProviders,
  getPiBuiltinProvider,
  listPiBuiltinProviders,
  type PiProviderSummary,
};

export type BootstrappedEnvProvider = {
  provider: Provider;
  sourceEnv: string;
};

/**
 * Persists detected environment providers (across pi-ai built-in providers + IKI_BASE_URL)
 * into `models.toml` without overwriting user-configured ids.
 */
export const bootstrapProvidersFromEnv = (
  env: Readonly<Record<string, string | undefined>> = process.env
): BootstrappedEnvProvider[] => {
  const existingIds = new Set(getProviders().map(p => p.id));
  const candidates = detectPiEnvProviders(env);
  const created: BootstrappedEnvProvider[] = [];

  for (const item of candidates) {
    if (existingIds.has(item.id)) continue;
    const saved = addProvider({
      id: item.id,
      name: item.name,
      type: item.type,
      apiKey: item.apiKey,
      baseUrl: item.baseUrl,
      enabled: true,
      models: item.models,
    });
    existingIds.add(saved.id);
    created.push({ provider: saved, sourceEnv: item.sourceEnv });
  }
  return created;
};
