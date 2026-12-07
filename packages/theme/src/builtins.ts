import type {
  Base46ThemeDocument,
  Base46ThemePresetInput,
  ThemeConfig,
  ThemePreset,
  ThemeQuickStartDefinition,
} from './types';
import { compileBase46ThemeDocument } from './base46_compile';
import { parseBase46ThemePresetInput } from './base46_schema';
import { cloneBase46ThemePresetInput, createBase46ThemePresetFromQuickStart } from './theme_creator';

export const DEFAULT_THEME_PRESET_ID = 'iki-default';

const buildBase16Palette = ({
  background,
  secondaryBackground,
  surface,
  hover,
  muted,
  secondaryText,
  primaryText,
  danger,
  chart5,
  chart3,
  chart2,
  chart4,
  chart1,
}: {
  background: string;
  secondaryBackground: string;
  surface: string;
  hover: string;
  muted: string;
  secondaryText: string;
  primaryText: string;
  danger: string;
  chart5: string;
  chart3: string;
  chart2: string;
  chart4: string;
  chart1: string;
}): Base46ThemeDocument['base_16'] => ({
  base00: background,
  base01: secondaryBackground,
  base02: surface,
  base03: hover,
  base04: muted,
  base05: secondaryText,
  base06: secondaryText,
  base07: primaryText,
  base08: danger,
  base09: chart5,
  base0A: chart3,
  base0B: chart2,
  base0C: chart2,
  base0D: chart1,
  base0E: chart4,
  base0F: danger,
});

export const BUILTIN_BASE46_DEFAULT_PRESET: Base46ThemePresetInput = parseBase46ThemePresetInput({
  label: 'iKi Default',
  dark: {
    name: 'iKi Default Dark',
    type: 'dark',
    base_30: {
      white: '#f9fafb',
      black: '#151517',
      darker_black: '#1b1b1c',
      one_bg: '#232324',
      one_bg2: '#2c2c2e',
      one_bg3: '#353638',
      grey: '#8f959e',
      light_grey: '#cfd3d6',
      line: '#2e2f33',
      red: '#f25a5a',
      green: '#22c55e',
      blue: '#6eb2bc',
      nord_blue: '#82c3cc',
      yellow: '#f59e0b',
    },
    base_16: buildBase16Palette({
      background: '#151517',
      secondaryBackground: '#1b1b1c',
      surface: '#232324',
      hover: '#2c2c2e',
      muted: '#8f959e',
      secondaryText: '#cfd3d6',
      primaryText: '#f9fafb',
      danger: '#f25a5a',
      chart5: '#fb7185',
      chart3: '#f59e0b',
      chart2: '#34d399',
      chart4: '#a78bfa',
      chart1: '#6eb2bc',
    }),
  },
  light: {
    name: 'iKi Default Light',
    type: 'light',
    base_30: {
      white: '#0f1115',
      black: '#ffffff',
      darker_black: '#f9fafb',
      one_bg: '#f5f6f7',
      one_bg2: '#ebeef2',
      one_bg3: '#e1e5ee',
      grey: '#81858c',
      light_grey: '#61666b',
      line: '#d8dde4',
      red: '#dc2626',
      green: '#22c55e',
      blue: '#477d87',
      nord_blue: '#386972',
      yellow: '#d97706',
    },
    base_16: buildBase16Palette({
      background: '#ffffff',
      secondaryBackground: '#f9fafb',
      surface: '#f5f6f7',
      hover: '#ebeef2',
      muted: '#81858c',
      secondaryText: '#61666b',
      primaryText: '#0f1115',
      danger: '#dc2626',
      chart5: '#e11d48',
      chart3: '#d97706',
      chart2: '#16a34a',
      chart4: '#7c3aed',
      chart1: '#477d87',
    }),
  },
});

export const BUILTIN_THEME_PRESET: ThemePreset = {
  id: DEFAULT_THEME_PRESET_ID,
  label: BUILTIN_BASE46_DEFAULT_PRESET.label,
  source: 'builtin',
  defaultVariant: 'dark',
  variants: {
    dark: BUILTIN_BASE46_DEFAULT_PRESET.dark
      ? compileBase46ThemeDocument(BUILTIN_BASE46_DEFAULT_PRESET.dark)
      : undefined,
    light: BUILTIN_BASE46_DEFAULT_PRESET.light
      ? compileBase46ThemeDocument(BUILTIN_BASE46_DEFAULT_PRESET.light)
      : undefined,
  },
};

export const THEME_QUICK_STARTS: ThemeQuickStartDefinition[] = [
  {
    id: 'ocean',
    label: 'Ocean',
    dark: {
      background: '#13161f',
      text: '#eef2fa',
      accent: '#7aa2f7',
      secondary: '#5eead4',
    },
    light: {
      background: '#ffffff',
      text: '#141b2d',
      accent: '#3b6ef5',
      secondary: '#16a34a',
    },
  },
  {
    id: 'forest',
    label: 'Forest',
    dark: {
      background: '#111815',
      text: '#ebf5ef',
      accent: '#6ee7b7',
      secondary: '#34d399',
    },
    light: {
      background: '#ffffff',
      text: '#12261e',
      accent: '#2d7a59',
      secondary: '#16a34a',
    },
  },
  {
    id: 'sunset',
    label: 'Sunset',
    dark: {
      background: '#18141c',
      text: '#f6eef2',
      accent: '#f28482',
      secondary: '#f6bd60',
    },
    light: {
      background: '#ffffff',
      text: '#2a1a1f',
      accent: '#d95d47',
      secondary: '#d97706',
    },
  },
  {
    id: 'nord',
    label: 'Nord',
    dark: {
      background: '#1a1e26',
      text: '#eceff4',
      accent: '#88c0d0',
      secondary: '#a3be8c',
    },
    light: {
      background: '#ffffff',
      text: '#1e2430',
      accent: '#4c70a0',
      secondary: '#4f8a5b',
    },
  },
  {
    id: 'monokai',
    label: 'Monokai',
    dark: {
      background: '#161714',
      text: '#f5f5ee',
      accent: '#66d9ef',
      secondary: '#a6e22e',
    },
    light: {
      background: '#ffffff',
      text: '#1f201b',
      accent: '#2b78b8',
      secondary: '#4d9a16',
    },
  },
];

const BUILTIN_GALLERY_THEME_DEFINITIONS = [
  { id: 'aquarium', quickStartId: 'ocean', label: 'Aquarium' },
  { id: 'ashes', quickStartId: 'sunset', label: 'Ashes' },
  { id: 'ayu', quickStartId: 'monokai', label: 'Ayu' },
  { id: 'nord', quickStartId: 'nord', label: 'Nord' },
  { id: 'forest', quickStartId: 'forest', label: 'Forest' },
] as const;

const quickStartMap = new Map(THEME_QUICK_STARTS.map(definition => [definition.id, definition]));

export const BUILTIN_BASE46_GALLERY_PRESETS: Record<string, Base46ThemePresetInput> =
  Object.fromEntries(
    BUILTIN_GALLERY_THEME_DEFINITIONS.map(definition => {
      const quickStart = quickStartMap.get(definition.quickStartId);
      if (!quickStart) {
        throw new Error(`Missing quick start definition: ${definition.quickStartId}`);
      }
      return [
        definition.id,
        {
          ...createBase46ThemePresetFromQuickStart({
            ...quickStart,
            label: definition.label,
          }),
        },
      ];
    })
  );

export const BUILTIN_BASE46_GALLERY_IDS = Object.keys(BUILTIN_BASE46_GALLERY_PRESETS);

export const createDefaultThemeConfig = (): ThemeConfig => ({
  base46Presets: {},
});

export const cloneThemeConfig = (config: ThemeConfig): ThemeConfig => ({
  base46Presets: Object.fromEntries(
    Object.entries(config.base46Presets).map(([id, preset]) => [id, cloneBase46ThemePresetInput(preset)])
  ),
});
