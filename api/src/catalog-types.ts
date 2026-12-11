// Catalog shapes shared by the API and the web app (type-only, no imports).
// Prices are in cents.

export interface Location {
  id: string;
  name: string;
  addressLines: string[];
  phone?: string;
  /** Pickup instructions from the admin settings. */
  instructions: string;
}

export interface Variation {
  id: string;
  name: string;
  price: number;
  /** Pickup location IDs where this variation can be ordered (sold, and not sold out). */
  availableAt: string[];
  /** Pickup location IDs where this variation is sold but currently sold out. */
  soldOutAt: string[];
}

export interface Modifier {
  id: string;
  name: string;
  price: number;
}

export interface ModifierList {
  id: string;
  name: string;
  minSelected: number;
  /** 0 means no limit. */
  maxSelected: number;
  modifiers: Modifier[];
}

export interface Item {
  id: string;
  slug: string;
  name: string;
  description: string;
  categoryIds: string[];
  imageUrls: string[];
  priceRange: { min: number; max: number };
  variations: Variation[];
  modifierLists: ModifierList[];
  /** Pickup location IDs that sell this item at all. */
  soldAt: string[];
}

export interface Category {
  id: string;
  name: string;
}

export interface Catalog {
  items: Item[];
  categories: Category[];
  locations: Location[];
  /** Square item IDs to feature on the home page (admin settings). */
  featuredItemIds: string[];
  fetchedAt: string;
}

