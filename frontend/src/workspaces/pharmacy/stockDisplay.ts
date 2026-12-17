import { decimalQuantity } from '../../shared/quantity';
import type { CurrentStockResponse } from '../../shared/api/stockReports';
import { isAutomaticForm } from '../doctor/prescriptionQuantity';

type PackageGroup = { unit: string; factor: number; quantity: number };

export type StockPackageTotal = {
  itemId: string;
  itemName: string;
  itemCode: string;
  storeId: string;
  storeName: string;
  baseUnit: string;
  purchaseUnit: string | null;
  packageFactor: number | null;
  totalBase: number;
  wholePackages: number | null;
  looseBase: number;
};

/** A package count is meaningful only within one item, store, purchase unit and conversion factor. */
export function stockPackageTotals(rows: CurrentStockResponse[]): StockPackageTotal[] {
  const groups = new Map<string, StockPackageTotal>();
  for (const row of rows) {
    if (!row.itemId || !row.storeId) continue;
    const baseUnit = row.baseUnit ?? 'units';
    const purchaseUnit = row.purchaseUnit && row.packageFactor && row.packageFactor > 0
      && row.purchaseUnit.toUpperCase() !== baseUnit.toUpperCase() ? row.purchaseUnit : null;
    const packageFactor = purchaseUnit ? row.packageFactor ?? null : null;
    const key = [row.itemId, row.storeId, purchaseUnit ?? '', packageFactor ?? ''].join('|');
    const group = groups.get(key) ?? {
      itemId: row.itemId, itemName: row.itemName ?? 'Item', itemCode: row.itemCode ?? '',
      storeId: row.storeId, storeName: row.storeName ?? 'Store', baseUnit,
      purchaseUnit, packageFactor, totalBase: 0, wholePackages: null, looseBase: 0,
    };
    group.totalBase = decimalQuantity(group.totalBase + (row.quantity ?? 0)) ?? group.totalBase + (row.quantity ?? 0);
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => {
    if (!group.packageFactor) return { ...group, looseBase: group.totalBase };
    const wholePackages = Math.floor(group.totalBase / group.packageFactor);
    const looseBase = decimalQuantity(group.totalBase - wholePackages * group.packageFactor)
      ?? group.totalBase - wholePackages * group.packageFactor;
    return { ...group, wholePackages, looseBase };
  }).sort((a, b) => a.itemName.localeCompare(b.itemName) || a.storeName.localeCompare(b.storeName)
    || (a.purchaseUnit ?? '').localeCompare(b.purchaseUnit ?? ''));
}

function packageName(unit: string, count: number): string {
  const kind = unit.split('_')[0]?.toLowerCase() ?? 'package';
  const name = ['bottle', 'vial', 'ampoule', 'tube', 'pack'].includes(kind) ? kind : 'package';
  return `${count} ${name}${count === 1 ? '' : 's'}`;
}

/** Stock balances remain in base units; only the current-stock total is presented in purchase packages. */
export function stockTotalDisplay(rows: CurrentStockResponse[]): string {
  if (rows.length === 0) return '0';
  const baseUnit = rows[0].baseUnit ?? 'units';
  const totalBase = rows.reduce((sum, row) => (decimalQuantity(sum + (row.quantity ?? 0)) ?? sum + (row.quantity ?? 0)), 0);
  if (isAutomaticForm(rows[0].form)) return `${totalBase} ${baseUnit}`;

  const groups = new Map<string, PackageGroup>();
  let unpackagedBase = 0;
  for (const row of rows) {
    const quantity = row.quantity ?? 0;
    const factor = row.packageFactor;
    if (!row.purchaseUnit || !factor || factor <= 0 || row.purchaseUnit.toUpperCase() === baseUnit.toUpperCase()) {
      unpackagedBase = decimalQuantity(unpackagedBase + quantity) ?? unpackagedBase + quantity;
      continue;
    }
    const key = `${row.purchaseUnit}|${factor}`;
    const group = groups.get(key) ?? { unit: row.purchaseUnit, factor, quantity: 0 };
    group.quantity = decimalQuantity(group.quantity + quantity) ?? group.quantity + quantity;
    groups.set(key, group);
  }
  const parts = [...groups.values()].flatMap((group) => {
    const whole = Math.floor(decimalQuantity(group.quantity / group.factor) ?? group.quantity / group.factor);
    const remainder = decimalQuantity(group.quantity - whole * group.factor) ?? group.quantity - whole * group.factor;
    return [whole ? packageName(group.unit, whole) : '', remainder ? `${remainder} ${baseUnit}` : ''].filter(Boolean);
  });
  if (unpackagedBase) parts.push(`${unpackagedBase} ${baseUnit}`);
  return parts.length ? parts.join(' + ') : `0 ${baseUnit}`;
}
