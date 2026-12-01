import type { LucideIcon } from 'lucide-react';
import {
  BookOpen,
  Briefcase,
  Car,
  Dumbbell,
  Gift,
  HeartPulse,
  Home,
  Plane,
  Receipt,
  Shield,
  ShoppingBasket,
  Sparkles,
  Tag,
  Utensils,
  Wallet,
} from 'lucide-react';

const PRIMARY_ICON_MAP: Record<string, LucideIcon> = {
  bills: Receipt,
  education: BookOpen,
  'dining out': Utensils,
  food: ShoppingBasket,
  gifts: Gift,
  health: HeartPulse,
  homeneeds: Home,
  income: Wallet,
  insurance: Shield,
  leisure: Sparkles,
  miscellaneous: Tag,
  sport: Dumbbell,
  taxes: Briefcase,
  transport: Car,
  vacation: Plane,
};

const PRIMARY_COLOR_MAP: Record<string, string> = {
  bills: '#E57373',
  education: '#8C9EFF',
  'dining out': '#F4A261',
  food: '#4CAF82',
  gifts: '#E5989B',
  health: '#E07A5F',
  homeneeds: '#B5838D',
  income: '#4CAF82',
  insurance: '#78909C',
  leisure: '#9B72CF',
  miscellaneous: '#9AA5B1',
  sport: '#48CAE4',
  taxes: '#E76F51',
  transport: '#577590',
  vacation: '#E6A23C',
};

export function getCategoryIcon(primaryName: string): LucideIcon {
  return PRIMARY_ICON_MAP[primaryName.trim().toLowerCase()] ?? Tag;
}

export function getCategoryColor(primaryName: string, fallbackHex?: string): string {
  return (
    PRIMARY_COLOR_MAP[primaryName.trim().toLowerCase()] ??
    (fallbackHex && fallbackHex !== '#9AA5B1' ? fallbackHex : '#9AA5B1')
  );
}
