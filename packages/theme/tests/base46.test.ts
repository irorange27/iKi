import { describe, expect, it } from 'vitest';
import {
  BUILTIN_BASE46_DEFAULT_PRESET,
  BUILTIN_BASE46_GALLERY_IDS,
  BUILTIN_THEME_PRESET,
  DEFAULT_THEME_PRESET_ID,
  THEME_SLOT_TO_CSS_VARIABLE,
  buildThemePresetRegistry,
  compileBase46ThemeDocument,
  createAdvancedThemeSeedFromSimpleSeed,
  createBase46ThemeDocumentFromSimpleSeed,
  createThemePreviewStyle,
  readableTextColor,
  relativeLuminance,
  resolveThemeSelection,
} from '../src/index';

const contrastRatio = (foreground: string, background: string): number => {
  const l1 = relativeLuminance(foreground);
  const l2 = relativeLuminance(background);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
};

describe('@iki/theme Base46 semantic color system', () => {
  it('uses a 0.34 luminance threshold for readableTextColor', () => {
    expect(readableTextColor('#6eb2bc')).toBe('#0f1115');
    expect(readableTextColor('#82c3cc')).toBe('#0f1115');
    expect(readableTextColor('#88c0d0')).toBe('#0f1115');
    expect(readableTextColor('#66d9ef')).toBe('#0f1115');
    expect(readableTextColor('#477d87')).toBe('#ffffff');
    expect(readableTextColor('#386972')).toBe('#ffffff');
    expect(readableTextColor('#151517')).toBe('#ffffff');
    expect(readableTextColor('#ffffff')).toBe('#0f1115');
  });

  it('compiles iKi Default Dark with monotonic carbon elevation and AA contrast', () => {
    const dark = BUILTIN_THEME_PRESET.variants.dark;
    expect(dark).toBeDefined();
    if (!dark) return;

    expect(dark.bgPrimary).toBe('#151517');
    expect(dark.bgSecondary).toBe('#1b1b1c');
    expect(dark.bgSurface).toBe('#232324');
    expect(dark.bgTertiary).toBe('#232324');
    expect(dark.bgElevated).toBe('#2c2c2e');
    expect(dark.bgCode).toBe('#1b1b1d');
    expect(dark.bgCodeHeader).toBe('#2c2c2e');

    expect(relativeLuminance(dark.bgPrimary)).toBeLessThan(relativeLuminance(dark.bgSecondary));
    expect(relativeLuminance(dark.bgSecondary)).toBeLessThan(relativeLuminance(dark.bgSurface));
    expect(relativeLuminance(dark.bgSurface)).toBeLessThan(relativeLuminance(dark.bgElevated));

    expect(contrastRatio(dark.textPrimary, dark.bgPrimary)).toBeGreaterThan(15);
    expect(contrastRatio(dark.textSecondary, dark.bgSurface)).toBeGreaterThan(9);
    expect(contrastRatio(dark.textMuted, dark.bgSurface)).toBeGreaterThan(4.5);
    expect(contrastRatio(dark.accentColor, dark.accentContrast)).toBeGreaterThan(7);
    expect(contrastRatio(dark.accentHover, dark.accentContrast)).toBeGreaterThan(8);

    // Restrained DSH surfaces with iKi Mineral Slate-Teal accent
    expect(dark.accentColor).toBe('#6eb2bc');
    expect(dark.accentHover).toBe('#82c3cc');
    expect(dark.accentContrast).toBe('#0f1115');
    expect(dark.accentRgb).toBe('110, 178, 188');
    expect(dark.chart1).toBe('#6eb2bc');
    expect(dark.bgHover).toMatch(/^rgba\(/);
    expect(dark.bgActive).toMatch(/^rgba\(/);
    expect(dark.bgPopover).toMatch(/^rgba\(/);
    expect(dark.borderSubtle).toMatch(/^rgba\(/);
    expect(dark.borderColor).toMatch(/^rgba\(/);
    expect(dark.borderStrong).toMatch(/^rgba\(/);
    expect(dark.btnPrimaryBg).toBe('#f9fafb');
    expect(dark.btnPrimaryFg).toBe('#151517');
    expect(dark.chatComposerBackground).toBe('#2c2c2e');
    expect(dark.chatComposerBackdropFilter).toBe('none');
    expect(dark.chatComposerSendBackground).toBe('#6eb2bc');
    expect(dark.chatComposerSendHoverBackground).toBe('#82c3cc');
    expect(dark.chatUserBubbleBackground).toBe('#2c2c2e');
    expect(dark.chatUserBubbleShadow).toBe('none');
    expect(dark.chatUserBubbleRadius).toBe('20px');
    expect(dark.chatUserBubbleText).toBe('#f9fafb');
  });

  it('compiles iKi Default Light with paper-and-ink elevation and flat surfaces', () => {
    const light = BUILTIN_THEME_PRESET.variants.light;
    expect(light).toBeDefined();
    if (!light) return;

    expect(light.bgPrimary).toBe('#ffffff');
    expect(light.bgSecondary).toBe('#f9fafb');
    expect(light.bgSurface).toBe('#f5f6f7');
    expect(light.bgElevated).toBe('#ffffff');
    expect(light.bgCode).toBe('#f9fafb');
    expect(light.bgCodeHeader).toBe('#f5f6f7');
    expect(light.textPrimary).toBe('#0f1115');
    expect(light.accentColor).toBe('#477d87');
    expect(light.accentHover).toBe('#386972');
    expect(light.accentContrast).toBe('#ffffff');
    expect(light.accentRgb).toBe('71, 125, 135');
    expect(light.chart1).toBe('#477d87');
    expect(contrastRatio(light.accentColor, light.bgPrimary)).toBeGreaterThan(4.5);
    expect(contrastRatio(light.accentHover, light.accentContrast)).toBeGreaterThan(6);
    expect(light.btnPrimaryBg).toBe('#0f1115');
    expect(light.btnPrimaryFg).toBe('#ffffff');
    expect(light.chatComposerBackground).toBe('#ffffff');
    expect(light.chatComposerBackground).not.toContain('gradient');
    expect(light.chatUserBubbleBackground).not.toContain('gradient');
    expect(light.chatUserBubbleShadow).toBe('none');
    expect(light.chatUserBubbleText).toBe('#0f1115');
    expect(light.chatUserBubbleRadius).toBe('20px');
  });

  it('populates every slot in THEME_SLOT_TO_CSS_VARIABLE across all built-in presets', () => {
    const registry = buildThemePresetRegistry();
    expect(registry.has(DEFAULT_THEME_PRESET_ID)).toBe(true);
    for (const id of BUILTIN_BASE46_GALLERY_IDS) {
      expect(registry.has(id)).toBe(true);
    }

    for (const preset of registry.values()) {
      for (const variant of ['dark', 'light'] as const) {
        const palette = preset.variants[variant];
        expect(palette).toBeDefined();
        if (!palette) continue;

        for (const slot of Object.keys(THEME_SLOT_TO_CSS_VARIABLE)) {
          const value = palette[slot as keyof typeof palette];
          expect(typeof value).toBe('string');
          expect(value.length).toBeGreaterThan(0);
        }

        if (variant === 'dark') {
          expect(relativeLuminance(palette.bgPrimary)).toBeLessThan(
            relativeLuminance(palette.bgSecondary)
          );
          expect(relativeLuminance(palette.bgSecondary)).toBeLessThan(
            relativeLuminance(palette.bgSurface)
          );
          expect(relativeLuminance(palette.bgSurface)).toBeLessThan(
            relativeLuminance(palette.bgElevated)
          );
          expect(contrastRatio(palette.textMuted, palette.bgSurface)).toBeGreaterThan(4.5);
        }
      }
    }
  });

  it('derives a monotonic dark surface ladder from simple seeds', () => {
    const seed = {
      background: '#14161b',
      text: '#f2f4f8',
      accent: '#7aaaff',
      secondary: '#22c55e',
    };
    const advanced = createAdvancedThemeSeedFromSimpleSeed(seed, 'dark');
    expect(relativeLuminance(advanced.background)).toBeLessThan(
      relativeLuminance(advanced.surface)
    );
    expect(relativeLuminance(advanced.surface)).toBeLessThan(
      relativeLuminance(advanced.surfaceAlt)
    );
    expect(relativeLuminance(advanced.surfaceAlt)).toBeLessThan(relativeLuminance(advanced.hover));

    const doc = createBase46ThemeDocumentFromSimpleSeed({
      name: 'Custom Dark',
      type: 'dark',
      seed,
    });
    const compiled = compileBase46ThemeDocument(doc);
    expect(relativeLuminance(compiled.bgPrimary)).toBeLessThan(
      relativeLuminance(compiled.bgSecondary)
    );
    expect(relativeLuminance(compiled.bgSecondary)).toBeLessThan(
      relativeLuminance(compiled.bgSurface)
    );
    expect(relativeLuminance(compiled.bgSurface)).toBeLessThan(
      relativeLuminance(compiled.bgElevated)
    );
  });

  it('exposes the new semantic CSS tokens in createThemePreviewStyle', () => {
    const dark = BUILTIN_BASE46_DEFAULT_PRESET.dark;
    expect(dark).toBeDefined();
    if (!dark) return;

    const style = createThemePreviewStyle(compileBase46ThemeDocument(dark));
    expect(style['--bg-surface']).toBe('#232324');
    expect(style['--bg-elevated']).toBe('#2c2c2e');
    expect(style['--bg-code']).toBe('#1b1b1d');
    expect(style['--border-subtle']).toMatch(/^rgba\(/);
    expect(style['--border-strong']).toMatch(/^rgba\(/);
    expect(style['--btn-primary-bg']).toBe('#f9fafb');
    expect(style['--btn-primary-fg']).toBe('#151517');
  });

  it('resolves system theme mode and falls back cleanly for unknown presets', () => {
    const darkSelection = resolveThemeSelection({
      presetId: 'nonexistent-preset',
      themeMode: 'system',
      systemPrefersDark: true,
    });
    expect(darkSelection.presetId).toBe(DEFAULT_THEME_PRESET_ID);
    expect(darkSelection.resolvedVariant).toBe('dark');
    expect(darkSelection.palette.bgPrimary).toBe('#151517');

    const lightSelection = resolveThemeSelection({
      presetId: DEFAULT_THEME_PRESET_ID,
      themeMode: 'light',
      systemPrefersDark: true,
    });
    expect(lightSelection.resolvedVariant).toBe('light');
    expect(lightSelection.palette.bgPrimary).toBe('#ffffff');
  });
});
