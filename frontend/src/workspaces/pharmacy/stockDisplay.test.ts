import { describe, expect, it } from 'vitest';
import { stockPackageTotals, stockTotalDisplay } from './stockDisplay';
import type { CurrentStockResponse } from '../../shared/api/stockReports';

const row = (overrides: Partial<CurrentStockResponse>): CurrentStockResponse => ({
  itemId: 'medicine-1', itemName: 'Medicine', itemCode: 'MED', storeId: 'store-1',
  storeName: 'Main pharmacy', quantity: 0, baseUnit: 'mL', form: 'SYRUP',
  purchaseUnit: 'BOTTLE_100', packageFactor: 100, ...overrides,
});

describe('item package totals', () => {
  it('combines matching batches and keeps different package sizes separate', () => {
    const totals = stockPackageTotals([
      row({ quantity: 125 }), row({ quantity: 100 }),
      row({ quantity: 30, purchaseUnit: 'BOTTLE_30', packageFactor: 30 }),
    ]);
    expect(totals).toEqual(expect.arrayContaining([
      expect.objectContaining({ purchaseUnit: 'BOTTLE_100', totalBase: 225,
        wholePackages: 2, looseBase: 25 }),
      expect.objectContaining({ purchaseUnit: 'BOTTLE_30', totalBase: 30,
        wholePackages: 1, looseBase: 0 }),
    ]));
  });

  it('shows unpackaged stock as loose units and separates stores', () => {
    const totals = stockPackageTotals([
      row({ quantity: 40, purchaseUnit: undefined, packageFactor: undefined }),
      row({ quantity: 100, storeId: 'store-2', storeName: 'Other store' }),
    ]);
    expect(totals).toHaveLength(2);
    expect(totals).toContainEqual(expect.objectContaining({ storeId: 'store-1',
      wholePackages: null, looseBase: 40 }));
    expect(totals).toContainEqual(expect.objectContaining({ storeId: 'store-2',
      wholePackages: 1, looseBase: 0 }));
  });
});

describe('current stock totals', () => {
  it('counts liquid stock in bottles while preserving a partial bottle in base units', () => {
    expect(stockTotalDisplay([row({ quantity: 200 }), row({ quantity: 50 })])).toBe('2 bottles + 50 mL');
  });

  it('keeps tablet stock in base units and does not invent bottles for old batches', () => {
    expect(stockTotalDisplay([row({ quantity: 100, form: 'ORAL_TABLETS', baseUnit: 'TABLET' })])).toBe('100 TABLET');
    expect(stockTotalDisplay([row({ quantity: 75, purchaseUnit: undefined, packageFactor: undefined })])).toBe('75 mL');
  });

  it('uses the actual package unit for non-solid stock kept in vials', () => {
    expect(stockTotalDisplay([row({ quantity: 30, form: 'INJECTION', baseUnit: 'mL',
      purchaseUnit: 'VIAL_10', packageFactor: 10 })])).toBe('3 vials');
  });
});
