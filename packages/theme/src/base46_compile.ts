import { mixHexColors, readableTextColor, toRgbTuple, withAlpha } from './color_utils';
import type { Base46ThemeDocument, ThemeSlotPalette } from './types';

export const compileBase46ThemeDocument = (theme: Base46ThemeDocument): ThemeSlotPalette => {
  const ui = theme.base_30;
  const syntax = theme.base_16;
  const isLight = theme.type === 'light';
  const contrastPivot = isLight ? '#0f1115' : '#ffffff';

  // Monotonic surface elevation ladder
  const bgPrimary = ui.black;
  const bgSecondary = ui.darker_black;
  const bgSurface = ui.one_bg;
  const bgTertiary = bgSurface;
  const bgElevated = isLight ? ui.black : ui.one_bg2;
  const bgCode = isLight ? ui.darker_black : mixHexColors(ui.black, ui.one_bg, 0.45);
  const bgCodeHeader = isLight ? ui.one_bg : ui.one_bg2;
  const bgPopover = isLight
    ? withAlpha(ui.black, 0.94)
    : withAlpha(mixHexColors(ui.one_bg2, ui.black, 0.2), 0.94);

  // Adaptive translucent neutral washes
  const washBase = isLight ? mixHexColors(ui.white, ui.blue, 0.16) : ui.white;
  const bgHover = withAlpha(washBase, isLight ? 0.06 : 0.08);
  const bgActive = withAlpha(washBase, isLight ? 0.1 : 0.13);

  // Ink hierarchy
  const textPrimary = ui.white;
  const textSecondary = ui.light_grey;
  const textMuted = ui.grey;

  // Alpha hairline border ladder (no ad-hoc component opacity hacks needed)
  const borderTint = isLight
    ? mixHexColors(ui.line, '#0f1115', 0.65)
    : mixHexColors(ui.line, '#ffffff', 0.55);
  const borderSubtle = withAlpha(borderTint, isLight ? 0.07 : 0.09);
  const borderColor = withAlpha(borderTint, isLight ? 0.13 : 0.16);
  const borderStrong = withAlpha(borderTint, isLight ? 0.19 : 0.24);

  // Ink-inverted primary action button (Save / Apply / primary CTA)
  const btnPrimaryBg = ui.white;
  const btnPrimaryHover = mixHexColors(ui.white, ui.black, isLight ? 0.22 : 0.14);
  const btnPrimaryFg = ui.black;

  // Quiet thin scrollbars
  const scrollbarThumb = withAlpha(ui.white, 0.16);
  const scrollbarThumbHover = withAlpha(ui.white, 0.28);

  // One Signal accent & semantic status colors
  const accentColor = ui.blue;
  const accentHover = ui.nord_blue ?? mixHexColors(ui.blue, contrastPivot, isLight ? 0.14 : 0.12);
  const accentContrast = readableTextColor(accentColor);

  const successColor = ui.green;
  const warningColor = ui.yellow;
  const dangerColor = ui.red;
  const statusSuccessColor = isLight
    ? mixHexColors(successColor, '#0f1115', 0.24)
    : mixHexColors(successColor, '#ffffff', 0.18);
  const statusDangerColor = dangerColor;

  const referenceInlineColor = mixHexColors(textSecondary, accentColor, isLight ? 0.58 : 0.52);
  const referenceInlineHover = accentColor;

  // Crisp hairline-in-shadow elevation ladder
  const elevationSoft = isLight
    ? `0 0 0 0.5px ${borderColor}, 0 4px 16px rgba(0, 0, 0, 0.04), 0 0 24px rgba(0, 0, 0, 0.03)`
    : `0 0 0 0.5px ${borderColor}, 0 6px 20px rgba(0, 0, 0, 0.26)`;
  const elevationPanel = isLight
    ? `0 0 0 0.5px ${borderStrong}, 0 4px 16px rgba(0, 0, 0, 0.06)`
    : `0 0 0 0.5px ${borderStrong}, 0 8px 24px rgba(0, 0, 0, 0.36)`;
  const elevationProminent = isLight
    ? `0 0 0 0.5px ${borderStrong}, 0 8px 28px rgba(0, 0, 0, 0.1)`
    : `0 0 0 0.5px ${borderStrong}, 0 12px 36px rgba(0, 0, 0, 0.48)`;

  const surfaceInsetHighlight = `inset 0 1px 0 ${withAlpha('#ffffff', isLight ? 0.72 : 0.04)}`;
  const surfaceShadowSm = isLight
    ? '0 2px 8px rgba(0, 0, 0, 0.05)'
    : '0 2px 8px rgba(0, 0, 0, 0.24)';
  const surfaceShadowMd = isLight
    ? '0 4px 16px rgba(0, 0, 0, 0.06)'
    : '0 8px 24px rgba(0, 0, 0, 0.36)';
  const surfaceShadowLg = isLight
    ? '0 8px 28px rgba(0, 0, 0, 0.1)'
    : '0 12px 36px rgba(0, 0, 0, 0.48)';

  const appShellBorderColor = isLight ? borderColor : 'transparent';
  const appShellShadow = isLight
    ? `inset 0 1px 0 ${withAlpha('#ffffff', 0.72)}, inset 0 0 0 1px ${borderSubtle}`
    : 'none';

  // Composer: opaque elevated surface with hairline-in-shadow & borderless ghost toolbar controls
  const chatComposerBorderColor = borderColor;
  const chatComposerBackground = bgElevated;
  const chatComposerToolbarBackground = bgElevated;
  const chatComposerToolbarBorderColor = borderSubtle;
  const chatComposerControlBackground = 'transparent';
  const chatComposerControlBorderColor = 'transparent';
  const chatComposerControlHoverBackground = bgHover;
  const chatComposerControlHoverBorderColor = 'transparent';
  const chatComposerControlDisabledBackground = 'transparent';
  const chatComposerControlDisabledBorderColor = 'transparent';

  // Send button: solid Signal Blue circle; Stop button: subtle danger tint -> solid danger on hover
  const chatComposerSendBackground = accentColor;
  const chatComposerSendHoverBackground = accentHover;
  const chatComposerSendHoverBorderColor = 'transparent';
  const chatComposerSendHoverShadow = 'none';
  const chatComposerStopBackground = withAlpha(dangerColor, isLight ? 0.14 : 0.16);
  const chatComposerStopHoverBackground = dangerColor;
  const chatComposerStopHoverBorderColor = 'transparent';
  const chatComposerActionForeground = accentContrast;
  const composerWorkspaceBadgeBackground = accentColor;
  const composerWorkspaceBadgeForeground = accentContrast;
  const sidebarResizeIndicatorColor = borderStrong;
  const chatComposerBackdropFilter = 'none';
  const chatComposerShadow = elevationSoft;

  // User message bubble: flat elevated fill in dark, whisper Signal Blue wash in light
  const chatUserBubbleBackground = isLight ? mixHexColors(ui.black, ui.blue, 0.08) : bgElevated;
  const chatUserBubbleBorderColor = isLight ? withAlpha(ui.blue, 0.1) : borderSubtle;
  const chatUserBubbleShadow = 'none';
  const chatUserBubbleText = textPrimary;
  const chatUserBubbleRadius = '20px';

  return {
    colorScheme: theme.type,
    bgPrimary,
    bgSecondary,
    bgTertiary,
    bgSurface,
    bgElevated,
    bgCode,
    bgCodeHeader,
    bgPopover,
    bgHover,
    bgActive,
    surfaceInsetHighlight,
    surfaceShadowSm,
    surfaceShadowMd,
    surfaceShadowLg,
    elevationSoft,
    elevationPanel,
    elevationProminent,
    textPrimary,
    textSecondary,
    textMuted,
    borderSubtle,
    borderColor,
    borderStrong,
    btnPrimaryBg,
    btnPrimaryHover,
    btnPrimaryFg,
    scrollbarThumb,
    scrollbarThumbHover,
    accentColor,
    accentHover,
    accentContrast,
    accentRgb: toRgbTuple(accentColor),
    referenceInlineColor,
    referenceInlineHover,
    referenceInlineUnderline: withAlpha(referenceInlineColor, isLight ? 0.42 : 0.45),
    successColor,
    successRgb: toRgbTuple(successColor),
    statusSuccessColor,
    warningColor,
    warningRgb: toRgbTuple(warningColor),
    dangerColor,
    dangerRgb: toRgbTuple(dangerColor),
    statusDangerColor,
    chart1: syntax.base0D,
    chart2: syntax.base0B,
    chart3: syntax.base0A,
    chart4: syntax.base0E,
    chart5: syntax.base09,
    appShellBorderColor,
    appShellShadow,
    chatComposerBorderColor,
    chatComposerBackground,
    chatComposerToolbarBackground,
    chatComposerToolbarBorderColor,
    chatComposerControlBackground,
    chatComposerControlBorderColor,
    chatComposerControlHoverBackground,
    chatComposerControlHoverBorderColor,
    chatComposerControlDisabledBackground,
    chatComposerControlDisabledBorderColor,
    chatComposerSendBackground,
    chatComposerSendHoverBackground,
    chatComposerSendHoverBorderColor,
    chatComposerSendHoverShadow,
    chatComposerStopBackground,
    chatComposerStopHoverBackground,
    chatComposerStopHoverBorderColor,
    chatComposerActionForeground,
    composerWorkspaceBadgeBackground,
    composerWorkspaceBadgeForeground,
    sidebarResizeIndicatorColor,
    chatComposerBackdropFilter,
    chatComposerShadow,
    chatUserBubbleBackground,
    chatUserBubbleBorderColor,
    chatUserBubbleShadow,
    chatUserBubbleText,
    chatUserBubbleRadius,
  };
};
