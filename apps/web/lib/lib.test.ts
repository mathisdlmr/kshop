import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { cards, euros, shopUrl } from './format';
import { getBadge, getDetails, type Theme } from './theme';

const THEME: Theme = {
  name: '',
  title: '',
  tagline: '',
  colors: {},
  badge: { key: 'grade', values: { Gold: { shape: 'star', tone: 'accent' } } },
  details: [
    { key: 'kinds', label: 'Type' },
    { key: 'size', label: 'Taille' },
    { key: 'maker', label: 'Auteur' },
  ],
};

test('the theme chooses the badge', () => {
  expect(getBadge(THEME, { grade: 'Gold' })).toEqual({
    label: 'Gold',
    shape: 'star',
    tone: 'accent',
  });
  expect(getBadge(THEME, { grade: 'New' })).toEqual({
    label: 'New',
    shape: 'circle',
    tone: 'neutral',
  });
  expect(getBadge(THEME, {})).toBeUndefined();
});

test('the theme chooses the details, missing ones are left out', () => {
  expect(getDetails(THEME, { size: 60, kinds: ['A', 'B'], other: 'x' })).toEqual([
    { label: 'Type', value: 'A, B' },
    { label: 'Taille', value: '60' },
  ]);
});

// TypeScript does not check the JSON files.
test.each(readdirSync('../../themes'))('the theme %s is complete', (name) => {
  const theme: Theme = JSON.parse(readFileSync(`../../themes/${name}/theme.json`, 'utf8'));
  expect(theme.name && theme.title && theme.tagline).toBeTruthy();
  for (const color of ['primary', 'accent', 'ink', 'muted', 'soft', 'line']) {
    expect(theme.colors[color]).toMatch(/^#[0-9A-F]{6}$/i);
  }
  for (const { shape, tone } of Object.values(theme.badge.values)) {
    expect(['circle', 'diamond', 'star']).toContain(shape);
    expect(['neutral', 'primary', 'accent']).toContain(tone);
  }
  for (const { key, label } of theme.details) expect(key && label).toBeTruthy();
});

test('formats prices, counts and addresses', () => {
  expect(euros(43083)).toMatch(/^430,83\s€$/);
  expect([cards(0), cards(1), cards(2)]).toEqual(['0 carte', '1 carte', '2 cartes']);
  expect(shopUrl('')).toBe('/');
  expect(shopUrl('A & B', 2)).toBe('/?category=A+%26+B&page=2');
});
