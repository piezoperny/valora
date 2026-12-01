import { describe, expect, it } from 'vitest';
import {
  Coffee,
  Dumbbell,
  HeartPulse,
  Home,
  PiggyBank,
  ShoppingBasket,
  Tag,
  Utensils,
} from 'lucide-react';
import {
  CATEGORY_COLOR_PALETTE,
  CATEGORY_ICON_OPTIONS,
  getCategoryColor,
  getCategoryIcon,
  pickNextCategoryColor,
  suggestIconKeyForName,
} from '../../src/components/ui/CategoryIcon';
import type { Category } from '../../src/types/models';

function makeCategory(overrides: Partial<Category>): Category {
  return {
    id: overrides.id ?? 'cat-1',
    primary_name: overrides.primary_name ?? 'custom',
    secondary_name: overrides.secondary_name ?? 'general',
    type: overrides.type ?? 'expense',
    icon_key: overrides.icon_key ?? 'tag',
    color_hex: overrides.color_hex ?? '#9AA5B1',
    sort_order: overrides.sort_order ?? 0,
    is_archived: overrides.is_archived ?? 0,
    updated_at_ms: overrides.updated_at_ms ?? 1000,
    deleted_at_ms: overrides.deleted_at_ms ?? null,
  };
}

describe('Workstream 3: CategoryIcon helpers', () => {
  it('getCategoryIcon resolves iconKey first, then PRIMARY_ICON_MAP, then Tag', () => {
    expect(getCategoryIcon('food', 'coffee')).toBe(Coffee);
    expect(getCategoryIcon('food', 'piggy-bank')).toBe(PiggyBank);
    expect(getCategoryIcon('food', 'unknown-icon-key')).toBe(ShoppingBasket);
    expect(getCategoryIcon('Food')).toBe(ShoppingBasket);
    expect(getCategoryIcon('brand new category')).toBe(Tag);
    expect(CATEGORY_ICON_OPTIONS.length).toBeGreaterThanOrEqual(44);
  });

  it('getCategoryColor prefers non-default storedHex, then PRIMARY_COLOR_MAP, then deterministic palette hash', () => {
    expect(getCategoryColor('food', '#123456')).toBe('#123456');
    expect(getCategoryColor('food', '#9AA5B1')).toBe('#2D7A59');
    expect(getCategoryColor('income')).toBe('#2D7A59');

    const c1 = getCategoryColor('subscriptions');
    const c2 = getCategoryColor('subscriptions');
    expect(c1).toBe(c2);
    expect(CATEGORY_COLOR_PALETTE).toContain(c1);
  });

  it('pickNextCategoryColor inherits primary color for subcategories and picks unused palette colors for new primaries', () => {
    const existing: Category[] = [
      makeCategory({
        id: '1',
        primary_name: 'food',
        color_hex: '#2D7A59',
      }),
      makeCategory({
        id: '2',
        primary_name: 'hobbies',
        color_hex: CATEGORY_COLOR_PALETTE[1],
      }),
    ];

    // Subcategory under existing primary inherits primary color
    expect(pickNextCategoryColor(existing, 'Food')).toBe('#2D7A59');

    // New primary picks first unused color in CATEGORY_COLOR_PALETTE
    const nextColor = pickNextCategoryColor(existing, 'pets');
    expect(nextColor).toBe(CATEGORY_COLOR_PALETTE[2]);

    // When all palette colors are used, generates a valid hex color
    const saturated = CATEGORY_COLOR_PALETTE.map((hex, i) =>
      makeCategory({
        id: `p-${i}`,
        primary_name: `primary-${i}`,
        color_hex: hex,
      }),
    );
    const overflowColor = pickNextCategoryColor(saturated, 'overflow');
    expect(overflowColor).toMatch(/^#[0-9A-F]{6}$/);
  });

  it('suggestIconKeyForName suggests relevant icon keys by keyword', () => {
    expect(suggestIconKeyForName('Coffee & Cafes')).toBe('coffee');
    expect(suggestIconKeyForName('Rent / Mortgage')).toBe('home');
    expect(suggestIconKeyForName('Gym Membership')).toBe('dumbbell');
    expect(suggestIconKeyForName('Doctor Visit')).toBe('heart-pulse');
    expect(suggestIconKeyForName('Dining Out')).toBe('utensils');
    expect(suggestIconKeyForName('Zyxwvut')).toBe('tag');

    // Suggested icon keys resolve cleanly to Lucide icons
    expect(getCategoryIcon('x', suggestIconKeyForName('Rent'))).toBe(Home);
    expect(getCategoryIcon('x', suggestIconKeyForName('Gym'))).toBe(Dumbbell);
    expect(getCategoryIcon('x', suggestIconKeyForName('Doctor'))).toBe(HeartPulse);
    expect(getCategoryIcon('x', suggestIconKeyForName('Restaurant'))).toBe(Utensils);
  });
});
