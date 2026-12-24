import { nextItemCode } from "./itemCode";
import { buildProductName } from "./productName";

/**
 * Bulk Add Products: one category picked once, then a row per product.
 *
 * Numbers stay as typed text until they are checked, so an empty box is told
 * apart from a 0. An empty subcategory, brand, supplier or min stock means "the
 * one set at the top"; an empty name or code means the automatic one.
 */
export interface BulkProductRow {
  /** Stable identity, independent of position. */
  key: number;
  subcategory: string;
  brand: string;
  model: string;
  variant: string;
  name: string;
  code: string;
  barcode: string;
  buying: string;
  selling: string;
  stock: string;
  minStock: string;
  supplier: string;
  insight: string;
  /** Why the last save of this row failed. */
  error?: string;
}

/** What every row uses unless it says otherwise. */
export interface BulkProductDefaults {
  category: string;
  subcategory: string;
  brand: string;
  supplier: string;
  minStock: string;
  addedDate: string;
}

/** A row with its blanks filled in: what would be saved. */
export interface ResolvedBulkRow {
  subcategory: string;
  brand: string;
  model: string;
  name: string;
  code: string;
  barcode: string;
  buyingPrice: number;
  sellingPrice: number;
  stock: number;
  minStock: number;
  supplier: string;
  insight: string;
}

export const blankBulkRow = (key: number): BulkProductRow => ({
  key, subcategory: "", brand: "", model: "", variant: "", name: "", code: "", barcode: "",
  buying: "", selling: "", stock: "", minStock: "", supplier: "", insight: "",
});

/** Has anything been entered? Untouched rows are ignored, not flagged. */
export function isBulkRowFilled(row: BulkProductRow): boolean {
  return [
    row.subcategory, row.brand, row.model, row.variant, row.name, row.code, row.barcode,
    row.buying, row.selling, row.stock, row.minStock, row.supplier, row.insight,
  ].some(v => v.trim() !== "");
}

const num = (typed: string) => (typed.trim() === "" ? NaN : Number(typed));

/**
 * Fills in each row's blanks. Codes run on from the highest one in use, in row
 * order; an untouched row takes no code, so it leaves no gap.
 */
export function resolveBulkRows(
  rows: BulkProductRow[], defaults: BulkProductDefaults, takenCodes: string[],
): Map<number, ResolvedBulkRow> {
  const filled = rows.filter(isBulkRowFilled);
  let next = nextItemCode(defaults.category, [...takenCodes, ...filled.map(r => r.code)]);
  const out = new Map<number, ResolvedBulkRow>();
  for (const row of filled) {
    const subcategory = row.subcategory || defaults.subcategory;
    const brand = row.brand || defaults.brand;
    let code = row.code.trim();
    if (!code) {
      code = next;
      next = nextItemCode(defaults.category, [code]);
    }
    out.set(row.key, {
      subcategory, brand, code,
      model: row.model.trim(),
      name: row.name.trim() || buildProductName({ brand, model: row.model, category: defaults.category, subcategory, variant: row.variant }),
      barcode: row.barcode.trim(),
      buyingPrice: num(row.buying),
      sellingPrice: num(row.selling),
      stock: num(row.stock),
      minStock: num(row.minStock.trim() === "" ? defaults.minStock : row.minStock),
      supplier: row.supplier || defaults.supplier,
      insight: row.insight.trim(),
    });
  }
  return out;
}

export type BulkField = "subcategory" | "brand" | "name" | "code" | "buying" | "selling" | "stock" | "minStock" | "supplier";

/** What stops each row being saved, by field. Rows with nothing wrong are left out. */
export function bulkRowProblems(
  resolved: Map<number, ResolvedBulkRow>, takenCodes: string[], needsSubcategory: boolean, knownBrands?: string[],
): Map<number, Partial<Record<BulkField, string>>> {
  const brandSet = knownBrands && new Set(knownBrands.map(b => b.trim().toLowerCase()));
  const codeKey = (c: string) => c.trim().toLowerCase();
  const taken = new Set(takenCodes.map(codeKey));
  const uses = new Map<string, number>();
  for (const r of resolved.values()) uses.set(codeKey(r.code), (uses.get(codeKey(r.code)) ?? 0) + 1);

  const wholeNumber = (n: number) => Number.isInteger(n) && n >= 0;
  const out = new Map<number, Partial<Record<BulkField, string>>>();
  for (const [key, r] of resolved) {
    const e: Partial<Record<BulkField, string>> = {};
    if (needsSubcategory && !r.subcategory) e.subcategory = "Pick a subcategory";
    if (!r.brand) e.brand = "Pick a brand";
    else if (brandSet && !brandSet.has(r.brand.trim().toLowerCase())) e.brand = unknownBrandText(r.brand);
    if (!r.name) e.name = "Name is missing";
    if (!r.code) e.code = "Code is missing";
    else if (taken.has(codeKey(r.code))) e.code = `Code ${r.code} is already used`;
    else if ((uses.get(codeKey(r.code)) ?? 0) > 1) e.code = `Code ${r.code} is on two rows`;
    if (!(r.buyingPrice > 0)) e.buying = "Enter the buying price";
    if (!(r.sellingPrice > 0)) e.selling = "Enter the selling price";
    if (!wholeNumber(r.stock)) e.stock = "Enter the stock (0 if none)";
    if (!wholeNumber(r.minStock)) e.minStock = "Min stock must be a whole number";
    if (!r.supplier) e.supplier = "Pick a supplier";
    if (Object.keys(e).length > 0) out.set(key, e);
  }
  return out;
}

export function unknownBrandText(brand: string): string {
  return `"${brand.trim()}" isn't in the brand list for this category`;
}

/**
 * The brand a typed text means: the same name in any case, or else the only
 * brand starting with it, or else the only one containing it. Null when it
 * could be more than one, or none.
 */
export function matchBrand(text: string, brands: string[]): string | null {
  const q = text.trim().toLowerCase();
  if (!q) return null;
  const exact = brands.find(b => b.toLowerCase() === q);
  if (exact) return exact;
  const starts = brands.filter(b => b.toLowerCase().startsWith(q));
  if (starts.length === 1) return starts[0];
  if (starts.length > 1) return null;
  const has = brands.filter(b => b.toLowerCase().includes(q));
  return has.length === 1 ? has[0] : null;
}
