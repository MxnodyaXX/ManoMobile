"use client";

import { getSupabaseBrowserClient, isSupabaseConfigured } from "@/lib/supabase/client";
import type { AccessoryProduct } from "@/cashier/contexts/AccessoriesContext";
import { accessoryLabelRow, type LabelRow } from "@/lib/purchasing/labelRows";

/**
 * Bulk Add history: every Bulk Add Products session that saved something, with
 * what went in, so its labels can be printed later on whichever machine has
 * the label printer. See supabase/migrations/20261224000101_accessory_bulk_add_history.sql.
 */

export interface BulkAddItem {
  productId: number;
  qty: number;
  printedAt: string | null;
}

export interface BulkAddRecord {
  id: number;
  createdAt: string;
  createdByName: string;
  items: BulkAddItem[];
}

interface BulkAddRow {
  id: number;
  created_at: string;
  created_by_name: string;
  accessory_bulk_add_items: { product_id: number; qty: number; printed_at: string | null; added_at: string }[] | null;
}

/** Starts a record. Who made it is filled in by the database from the login. */
export async function createBulkAdd(): Promise<number> {
  const { data, error } = await getSupabaseBrowserClient()
    .from("accessory_bulk_adds").insert({}).select("id").single();
  if (error) throw new Error(error.message);
  return (data as { id: number }).id;
}

export async function addBulkAddItem(bulkAddId: number, productId: number, qty: number): Promise<void> {
  const { error } = await getSupabaseBrowserClient()
    .from("accessory_bulk_add_items")
    .insert({ bulk_add_id: bulkAddId, product_id: productId, qty: Math.max(0, qty) });
  if (error) throw new Error(error.message);
}

/** Newest first. Records whose products were all deleted come back empty. */
export async function fetchBulkAdds(limit = 60): Promise<BulkAddRecord[]> {
  if (!isSupabaseConfigured()) return [];
  const { data, error } = await getSupabaseBrowserClient()
    .from("accessory_bulk_adds")
    .select("id, created_at, created_by_name, accessory_bulk_add_items(product_id, qty, printed_at, added_at)")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return ((data ?? []) as BulkAddRow[]).map(r => ({
    id: r.id,
    createdAt: r.created_at,
    createdByName: r.created_by_name,
    items: [...(r.accessory_bulk_add_items ?? [])]
      .sort((a, b) => a.added_at.localeCompare(b.added_at))
      .map(i => ({ productId: i.product_id, qty: i.qty, printedAt: i.printed_at })),
  }));
}

export async function markBulkItemsPrinted(bulkAddId: number, productIds: number[]): Promise<void> {
  if (productIds.length === 0) return;
  const { error } = await getSupabaseBrowserClient()
    .from("accessory_bulk_add_items")
    .update({ printed_at: new Date().toISOString() })
    .eq("bulk_add_id", bulkAddId)
    .in("product_id", productIds);
  if (error) throw new Error(error.message);
}

/** Label rows for a record: as many labels as were added, not today's stock. */
export function bulkAddLabelRows(record: BulkAddRecord, products: AccessoryProduct[]): LabelRow[] {
  const byId = new Map(products.map(p => [p.id, p]));
  return record.items.flatMap(item => {
    const product = byId.get(item.productId);
    return product ? [{ ...accessoryLabelRow(product), qty: item.qty }] : [];
  });
}

/** Keys of rows already printed, to start them unticked. */
export function printedLabelKeys(record: BulkAddRecord): string[] {
  return record.items.filter(i => i.printedAt).map(i => `accessory-${i.productId}`);
}

export function productIdFromLabelKey(key: string): number | null {
  const m = /^accessory-(\d+)$/.exec(key);
  return m ? Number(m[1]) : null;
}

export type BulkPrintState = "none" | "partly" | "all" | "nothing";

export function bulkPrintState(record: BulkAddRecord): BulkPrintState {
  const needing = record.items.filter(i => i.qty > 0);
  if (needing.length === 0) return "nothing";
  const printed = needing.filter(i => i.printedAt).length;
  return printed === 0 ? "none" : printed === needing.length ? "all" : "partly";
}
