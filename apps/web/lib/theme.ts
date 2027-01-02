import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { cache } from 'react';

export interface BadgeStyle {
  shape: 'circle' | 'diamond' | 'star';
  tone: 'neutral' | 'primary' | 'accent';
  banner?: boolean;
}

// The content of themes/<name>/theme.json, described in docs/specs/06-catalogue-et-themes.md.
export interface Theme {
  name: string;
  title: string;
  tagline: string;
  credits?: { text: string; url: string }[]; // for the cards whose licence asks to name the authors
  colors: Record<string, string>;
  badge: { key: string; values: Record<string, BadgeStyle> };
  details: { key: string; label: string }[];
  filters: { key: string; label: string }[];
}

// Read once per page.
export const getTheme = cache(async (): Promise<Theme> => {
  const name = process.env.THEME;
  if (!name) throw new Error('THEME is not set');
  const file = path.join(process.cwd(), '../../themes', name, 'theme.json');
  return JSON.parse(await readFile(file, 'utf8'));
});

// Only the products with one of these badges go in the banner. No filter: any product can.
export function getBannerFilters({ badge }: Theme) {
  return Object.entries(badge.values)
    .filter(([, { banner }]) => banner)
    .map(([value]) => `${badge.key}:${value}`);
}

type Attributes = Record<string, unknown>;

export function getBadge(theme: Theme, attributes: Attributes) {
  const label = attributes[theme.badge.key];
  if (!label) return undefined;
  const style = theme.badge.values[String(label)] ?? { shape: 'circle', tone: 'neutral' };
  return { label: String(label), ...style };
}

// The attributes to show on the page of a product. Those it does not have are left out.
export function getDetails(theme: Theme, attributes: Attributes) {
  return theme.details
    .map(({ key, label }) => ({ label, value: [attributes[key] ?? []].flat().join(', ') }))
    .filter(({ value }) => value);
}
