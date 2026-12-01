import type { LucideIcon } from 'lucide-react';
import {
  Baby,
  Bed,
  Bike,
  BookOpen,
  Brain,
  Briefcase,
  Building,
  Car,
  CircleHelp,
  Coffee,
  Coins,
  Compass,
  Dog,
  Dumbbell,
  Film,
  Footprints,
  Fuel,
  Gift,
  GraduationCap,
  Heart,
  HeartPulse,
  Home,
  Landmark,
  Laptop,
  Leaf,
  Mountain,
  Music,
  Package,
  Palette,
  PiggyBank,
  Pill,
  Plane,
  Plug,
  Phone,
  Receipt,
  Repeat,
  RotateCcw,
  Shield,
  ShieldCheck,
  ShieldPlus,
  Shirt,
  ShoppingBasket,
  ShoppingCart,
  Smartphone,
  Sofa,
  Sparkles,
  SprayCan,
  Star,
  Stethoscope,
  Tag,
  Train,
  Utensils,
  Wallet,
  Wine,
  Wrench,
  Zap,
} from 'lucide-react';
import type { Category } from '../../types/models';

export const CATEGORY_COLOR_PALETTE: readonly string[] = [
  '#2D7A59', // botanical pine
  '#3B966E', // bright pine
  '#4DB6AC', // mineral teal
  '#577590', // slate blue
  '#8C9EFF', // slate lavender
  '#7986CB', // indigo mist
  '#9B72CF', // soft plum
  '#B5838D', // dusty mauve
  '#E5989B', // rose clay
  '#E57373', // muted coral
  '#E07A5F', // terracotta
  '#E76F51', // burnt sienna
  '#F4A261', // warm apricot
  '#E6A23C', // ochre amber
  '#78909C', // cool mineral
  '#64B5F6', // sky slate
  '#81A1C1', // nordic blue
  '#A3BE8C', // moss sage
];

export interface CategoryIconOption {
  key: string;
  label: string;
  icon: LucideIcon;
}

export const CATEGORY_ICON_OPTIONS: readonly CategoryIconOption[] = [
  { key: 'tag', label: 'Tag', icon: Tag },
  { key: 'shopping-cart', label: 'Groceries', icon: ShoppingCart },
  { key: 'shopping-basket', label: 'Basket', icon: ShoppingBasket },
  { key: 'utensils', label: 'Dining', icon: Utensils },
  { key: 'coffee', label: 'Coffee', icon: Coffee },
  { key: 'home', label: 'Home', icon: Home },
  { key: 'phone', label: 'Phone', icon: Phone },
  { key: 'smartphone', label: 'Mobile', icon: Smartphone },
  { key: 'zap', label: 'Utilities', icon: Zap },
  { key: 'receipt', label: 'Bills', icon: Receipt },
  { key: 'wallet', label: 'Wallet', icon: Wallet },
  { key: 'briefcase', label: 'Work', icon: Briefcase },
  { key: 'coins', label: 'Coins', icon: Coins },
  { key: 'piggy-bank', label: 'Savings', icon: PiggyBank },
  { key: 'rotate-ccw', label: 'Refund', icon: RotateCcw },
  { key: 'book-open', label: 'Books', icon: BookOpen },
  { key: 'graduation-cap', label: 'Education', icon: GraduationCap },
  { key: 'laptop', label: 'Tech', icon: Laptop },
  { key: 'gift', label: 'Gifts', icon: Gift },
  { key: 'sparkles', label: 'Special', icon: Sparkles },
  { key: 'stethoscope', label: 'Medical', icon: Stethoscope },
  { key: 'heart-pulse', label: 'Health', icon: HeartPulse },
  { key: 'pill', label: 'Pharmacy', icon: Pill },
  { key: 'brain', label: 'Therapy', icon: Brain },
  { key: 'heart', label: 'Care', icon: Heart },
  { key: 'shirt', label: 'Clothing', icon: Shirt },
  { key: 'package', label: 'Packages', icon: Package },
  { key: 'sofa', label: 'Furniture', icon: Sofa },
  { key: 'plug', label: 'Appliances', icon: Plug },
  { key: 'spray-can', label: 'Supplies', icon: SprayCan },
  { key: 'shield-plus', label: 'Health Ins.', icon: ShieldPlus },
  { key: 'shield-check', label: 'Auto Ins.', icon: ShieldCheck },
  { key: 'shield', label: 'Insurance', icon: Shield },
  { key: 'film', label: 'Movies', icon: Film },
  { key: 'repeat', label: 'Subscriptions', icon: Repeat },
  { key: 'palette', label: 'Hobbies', icon: Palette },
  { key: 'wine', label: 'Going Out', icon: Wine },
  { key: 'music', label: 'Music', icon: Music },
  { key: 'circle-help', label: 'Other', icon: CircleHelp },
  { key: 'bike', label: 'Cycling', icon: Bike },
  { key: 'dumbbell', label: 'Gym', icon: Dumbbell },
  { key: 'mountain', label: 'Hiking', icon: Mountain },
  { key: 'footprints', label: 'Running', icon: Footprints },
  { key: 'landmark', label: 'Taxes', icon: Landmark },
  { key: 'building', label: 'Property', icon: Building },
  { key: 'train', label: 'Transit', icon: Train },
  { key: 'car', label: 'Car', icon: Car },
  { key: 'fuel', label: 'Fuel', icon: Fuel },
  { key: 'wrench', label: 'Maintenance', icon: Wrench },
  { key: 'plane', label: 'Flights', icon: Plane },
  { key: 'bed', label: 'Lodging', icon: Bed },
  { key: 'compass', label: 'Travel', icon: Compass },
  { key: 'baby', label: 'Family', icon: Baby },
  { key: 'dog', label: 'Pets', icon: Dog },
  { key: 'leaf', label: 'Nature', icon: Leaf },
  { key: 'star', label: 'Favorite', icon: Star },
];

const ICON_KEY_MAP: Record<string, LucideIcon> = Object.fromEntries(
  CATEGORY_ICON_OPTIONS.map((opt) => [opt.key, opt.icon]),
);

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
  food: '#2D7A59',
  gifts: '#E5989B',
  health: '#E07A5F',
  homeneeds: '#B5838D',
  income: '#2D7A59',
  insurance: '#78909C',
  leisure: '#9B72CF',
  miscellaneous: '#9AA5B1',
  sport: '#48CAE4',
  taxes: '#E76F51',
  transport: '#577590',
  vacation: '#E6A23C',
};

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function hslToHex(h: number, s: number, l: number): string {
  const sNorm = s / 100;
  const lNorm = l / 100;
  const c = (1 - Math.abs(2 * lNorm - 1)) * sNorm;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = lNorm - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;

  if (h < 60) {
    r = c;
    g = x;
  } else if (h < 120) {
    r = x;
    g = c;
  } else if (h < 180) {
    g = c;
    b = x;
  } else if (h < 240) {
    g = x;
    b = c;
  } else if (h < 300) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }

  const toHex = (v: number) =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();

  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function getCategoryIcon(
  primaryName: string,
  iconKey?: string | null,
): LucideIcon {
  const normalizedKey = iconKey?.trim().toLowerCase();
  if (normalizedKey && ICON_KEY_MAP[normalizedKey]) {
    return ICON_KEY_MAP[normalizedKey];
  }
  return PRIMARY_ICON_MAP[primaryName.trim().toLowerCase()] ?? Tag;
}

export function getCategoryColor(
  primaryName: string,
  storedHex?: string | null,
): string {
  const cleanedStored = storedHex?.trim();
  if (cleanedStored && cleanedStored.toUpperCase() !== '#9AA5B1') {
    return cleanedStored;
  }
  const normalizedPrimary = primaryName.trim().toLowerCase();
  if (PRIMARY_COLOR_MAP[normalizedPrimary]) {
    return PRIMARY_COLOR_MAP[normalizedPrimary];
  }
  if (!normalizedPrimary) {
    return CATEGORY_COLOR_PALETTE[0];
  }
  const idx = hashString(normalizedPrimary) % CATEGORY_COLOR_PALETTE.length;
  return CATEGORY_COLOR_PALETTE[idx];
}

export function pickNextCategoryColor(
  existingCategories: readonly Category[],
  primaryName?: string,
): string {
  const active = existingCategories.filter((c) => c.deleted_at_ms === null);
  const normalizedPrimary = primaryName?.trim().toLowerCase();

  if (normalizedPrimary) {
    const existingSamePrimary = active.find(
      (c) => c.primary_name.trim().toLowerCase() === normalizedPrimary,
    );
    if (existingSamePrimary) {
      return getCategoryColor(
        existingSamePrimary.primary_name,
        existingSamePrimary.color_hex,
      );
    }
  }

  const used = new Set(
    active.map((c) => getCategoryColor(c.primary_name, c.color_hex).toUpperCase()),
  );

  for (const hex of CATEGORY_COLOR_PALETTE) {
    if (!used.has(hex.toUpperCase())) {
      return hex;
    }
  }

  // All palette slots used: pick a balanced muted hue spaced away from existing primaries
  const distinctCount = new Set(
    active.map((c) => c.primary_name.trim().toLowerCase()),
  ).size;
  const hue = (distinctCount * 137.508 + 152) % 360; // golden-angle offset from pine ~152°
  return hslToHex(hue, 44, 46);
}

const KEYWORD_ICON_RULES: ReadonlyArray<[RegExp, string]> = [
  [/\b(grocer|supermarket|market|food|pantry)\b/i, 'shopping-cart'],
  [/\b(coffee|cafe|espresso|tea|bakery)\b/i, 'coffee'],
  [/\b(dining|restaurant|lunch|dinner|eat|pizza|sushi)\b/i, 'utensils'],
  [/\b(rent|mortgage|home|house|apartment)\b/i, 'home'],
  [/\b(phone|mobile|cell|telecom)\b/i, 'phone'],
  [/\b(utilit|electric|power|water|gas|internet|wifi)\b/i, 'zap'],
  [/\b(salary|paycheck|wage|payroll|income)\b/i, 'wallet'],
  [/\b(freelance|side|consult|business|work)\b/i, 'briefcase'],
  [/\b(refund|cashback|reimburse)\b/i, 'rotate-ccw'],
  [/\b(saving|invest|etf|stock|piggy|reserve)\b/i, 'piggy-bank'],
  [/\b(book|read|study|library)\b/i, 'book-open'],
  [/\b(tuition|school|university|degree|course|learn)\b/i, 'graduation-cap'],
  [/\b(tech|laptop|software|computer|app)\b/i, 'laptop'],
  [/\b(gym|workout|fitness|weight|sport)\b/i, 'dumbbell'],
  [/\b(bike|cycling|bicycle)\b/i, 'bike'],
  [/\b(run|jog|marathon)\b/i, 'footprints'],
  [/\b(hike|mountain|camp|outdoor)\b/i, 'mountain'],
  [/\b(train|metro|subway|bus|transit|commute)\b/i, 'train'],
  [/\b(fuel|gasoline|petrol|diesel|ev)\b/i, 'fuel'],
  [/\b(car|auto|drive|uber|taxi|parking)\b/i, 'car'],
  [/\b(repair|maint|wrench|service)\b/i, 'wrench'],
  [/\b(flight|plane|airline|airport|vacation|travel|trip)\b/i, 'plane'],
  [/\b(hotel|lodging|airbnb|stay|accom)\b/i, 'bed'],
  [/\b(health|doctor|clinic|medical|dentist)\b/i, 'heart-pulse'],
  [/\b(drug|pharma|medicine|pill)\b/i, 'pill'],
  [/\b(therapy|mental|counsel)\b/i, 'brain'],
  [/\b(insur|policy|coverage)\b/i, 'shield'],
  [/\b(tax|irs|vat|fiscal)\b/i, 'landmark'],
  [/\b(gift|present|birthday|wedding)\b/i, 'gift'],
  [/\b(sub|stream|netflix|spotify|membership)\b/i, 'repeat'],
  [/\b(movie|cinema|film|theater)\b/i, 'film'],
  [/\b(music|concert|vinyl)\b/i, 'music'],
  [/\b(cloth|shirt|shoe|fashion|apparel)\b/i, 'shirt'],
  [/\b(pet|dog|cat|vet)\b/i, 'dog'],
  [/\b(baby|kid|child|family)\b/i, 'baby'],
  [/\b(clean|laundry|detergent)\b/i, 'spray-can'],
  [/\b(furniture|sofa|decor)\b/i, 'sofa'],
];

export function suggestIconKeyForName(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return 'tag';
  for (const [pattern, iconKey] of KEYWORD_ICON_RULES) {
    if (pattern.test(cleaned)) {
      return iconKey;
    }
  }
  return 'tag';
}
