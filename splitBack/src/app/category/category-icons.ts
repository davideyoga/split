/**
 * Icone che una categoria puo' avere: i nomi di CATEGORY_ICONS in
 * splitFront/src/app/models/category.model.ts (seconda copia: si cambiano
 * insieme). Prima l'icona era testo libero, anche un URL.
 */
export const CATEGORY_ICON_NAMES: readonly string[] = [
  'fast-food-outline',
  'restaurant-outline',
  'cart-outline',
  'bus-outline',
  'car-outline',
  'bed-outline',
  'ticket-outline',
  'bag-handle-outline',
  'medkit-outline',
  'pricetag-outline',
  'sparkles-outline',
];

/** Colore di una categoria: `#rrggbb`. */
export const CATEGORY_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
