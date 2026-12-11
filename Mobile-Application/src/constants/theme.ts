/**
 * Below are the colors that are used in the app. The colors are defined in the light and dark mode.
 * There are many other ways to style your app. For example, [Nativewind](https://www.nativewind.dev/), [Tamagui](https://tamagui.dev/), [unistyles](https://reactnativeunistyles.vercel.app), etc.
 */

import '@/global.css';

import { Platform } from 'react-native';
import { palettes } from '@/components/ui';

export const Colors = {
  light: {
    text: palettes.light.ink,
    background: palettes.light.canvas,
    backgroundElement: palettes.light.paper,
    backgroundSelected: palettes.light.pale,
    textSecondary: palettes.light.muted,
    navy: palettes.light.navy,
    indigo: palettes.light.indigo,
    blue: palettes.light.blue,
    violet: palettes.light.violet,
    border: palettes.light.line,
  },
  dark: {
    text: palettes.dark.ink,
    background: palettes.dark.canvas,
    backgroundElement: palettes.dark.paper,
    backgroundSelected: palettes.dark.pale,
    textSecondary: palettes.dark.muted,
    navy: palettes.dark.navy,
    indigo: palettes.dark.indigo,
    blue: palettes.dark.blue,
    violet: palettes.dark.violet,
    border: palettes.dark.line,
  },
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;

export const Fonts = Platform.select({
  ios: {
    /** iOS `UIFontDescriptorSystemDesignDefault` */
    sans: 'system-ui',
    /** iOS `UIFontDescriptorSystemDesignSerif` */
    serif: 'ui-serif',
    /** iOS `UIFontDescriptorSystemDesignRounded` */
    rounded: 'ui-rounded',
    /** iOS `UIFontDescriptorSystemDesignMonospaced` */
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    serif: 'serif',
    rounded: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: 'var(--font-display)',
    serif: 'var(--font-serif)',
    rounded: 'var(--font-rounded)',
    mono: 'var(--font-mono)',
  },
});

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const BottomTabInset = Platform.select({ ios: 50, android: 80 }) ?? 0;
export const MaxContentWidth = 800;
