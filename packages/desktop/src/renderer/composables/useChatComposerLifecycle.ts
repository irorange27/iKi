import { onMounted, onUnmounted, watch, type Ref } from 'vue';

import type { ElectronApi } from '../../shared/electron_api';

export const useChatComposerLifecycle = (deps: {
  electronAPI: Pick<ElectronApi, 'providers'>;
  activeModel: Ref<string | undefined>;
  activeProviderId: Ref<string | null | undefined>;
  activeProviderType?: Ref<string | null | undefined>;
  loadAvailableProviders: (
    preferredModel?: string | null,
    nextPreferredProviderId?: string | null,
    nextPreferredProviderType?: string | null
  ) => Promise<void>;
  syncPreferredModel: (
    preferredModel?: string | null,
    nextPreferredProviderId?: string | null,
    nextPreferredProviderType?: string | null
  ) => void;
  loadSpeechStatus: () => Promise<void>;
}) => {
  let removeProviderUpdateListener: () => void = () => undefined;

  watch(
    () =>
      [
        deps.activeModel.value,
        deps.activeProviderId.value,
        deps.activeProviderType?.value ?? null,
      ] as const,
    (
      [activeModel, activeProviderId, activeProviderType],
      [previousActiveModel, previousActiveProviderId, previousActiveProviderType]
    ) => {
      if (
        activeModel === previousActiveModel &&
        activeProviderId === previousActiveProviderId &&
        activeProviderType === previousActiveProviderType
      ) {
        return;
      }
      deps.syncPreferredModel(activeModel, activeProviderId, activeProviderType);
    }
  );

  onMounted(async () => {
    if (typeof deps.electronAPI.providers.onUpdated === 'function') {
      removeProviderUpdateListener = deps.electronAPI.providers.onUpdated(() => {
        void deps.loadAvailableProviders(
          deps.activeModel.value,
          deps.activeProviderId.value,
          deps.activeProviderType?.value ?? null
        );
      });
    }

    await deps.loadAvailableProviders(
      deps.activeModel.value,
      deps.activeProviderId.value,
      deps.activeProviderType?.value ?? null
    );
    await deps.loadSpeechStatus();
  });

  onUnmounted(() => {
    removeProviderUpdateListener();
  });
};
