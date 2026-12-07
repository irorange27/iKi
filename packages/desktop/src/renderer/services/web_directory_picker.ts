import { ref, type Ref } from 'vue';

export interface WebDirectoryEntry {
  name: string;
  path: string;
}

export interface WebDirectoryListing {
  currentPath: string;
  parentPath: string | null;
  homePath: string;
  entries: WebDirectoryEntry[];
}

export interface WebDirectoryPickerState {
  isOpen: Ref<boolean>;
  confirm: (selectedPath: string) => void;
  cancel: () => void;
}

const isOpen = ref(false);
let pendingResolve: ((value: string | null) => void) | null = null;

export const requestWebDirectoryPick = (): Promise<string | null> => {
  if (pendingResolve) {
    pendingResolve(null);
    pendingResolve = null;
  }
  isOpen.value = true;
  return new Promise<string | null>(resolve => {
    pendingResolve = resolve;
  });
};

const settle = (value: string | null): void => {
  isOpen.value = false;
  const resolve = pendingResolve;
  pendingResolve = null;
  resolve?.(value);
};

export const useWebDirectoryPickerState = (): WebDirectoryPickerState => ({
  isOpen,
  confirm: selectedPath => settle(selectedPath),
  cancel: () => settle(null),
});
