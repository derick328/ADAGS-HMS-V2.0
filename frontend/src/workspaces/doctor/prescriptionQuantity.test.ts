import { describe, expect, it } from 'vitest';
import { dosageForms, dosageFormLabels, automaticSupply, baseUnitForForm, dosageForm, dosageFormLabel, isAutomaticForm, isLiquidOralForm, manualSupplyUnits, supplyCountLabel } from './prescriptionQuantity';

describe('prescription supply policy', () => {
  it('calculates whole solid-dose supplies for regular schedules and STAT', () => {
    expect(automaticSupply(1, 'OD', 5)).toBe(5);
    expect(automaticSupply(2, 'BD', 3)).toBe(12);
    expect(automaticSupply(1, 'TDS', 7)).toBe(21);
    expect(automaticSupply(2, 'QDS', 5)).toBe(40);
    expect(automaticSupply(2, 'STAT', 0)).toBe(2);
  });

  it('does not invent a supply for PRN or invalid doses', () => {
    expect(automaticSupply(1, 'PRN', 3)).toBeNull();
    expect(automaticSupply(1, 'OTHER', 7)).toBeNull();
    expect(automaticSupply(0.5, 'BD', 3)).toBeNull();
    expect(automaticSupply(1, 'OD', 0)).toBeNull();
  });

  it('recognizes catalogue forms without treating manual forms as automatic', () => {
    expect(dosageForm(' Capsule ')).toBe('CAPSULE');
    expect(isAutomaticForm('caplet')).toBe(true);
    expect(isAutomaticForm('syrup')).toBe(false);
    expect(isAutomaticForm('injection')).toBe(false);
  });

  it('keeps tablet and suspension presentations distinct with the right supply policy', () => {
    expect(dosageForm('Tablets')).toBe('TABLET');
    expect(dosageForm('Oral Tablets')).toBe('TABLET');
    expect(dosageForm('Suspension')).toBe('SUSPENSION');
    expect(dosageForm('Oral Suspension')).toBe('ORAL_SUSPENSION');
    expect(dosageFormLabel('ORAL_TABLETS')).toBe('Tablet');
    expect(baseUnitForForm('ORAL_TABLETS')).toBe('TABLET');
    expect(isAutomaticForm('Oral Tablets')).toBe(true);
    expect(isLiquidOralForm('Oral Suspension')).toBe(true);
    expect(isAutomaticForm('Suspension')).toBe(false);
  });

  it('uses approved bottle sizes as countable supplies', () => {
    expect(manualSupplyUnits('mL', [
      { unit: 'BOTTLE_100', factor: 100, status: 'APPROVED' },
      { unit: 'BOTTLE_200', factor: 200, status: 'PENDING' },
    ])).toEqual([{ unit: 'BOTTLE_100', factor: 100 }]);
    expect(supplyCountLabel('BOTTLE_100')).toBe('Number of bottles to dispense');
    expect(supplyCountLabel('VIAL_10')).toBe('Number of vials to dispense');
  });

  it('requires configured packaging for measured stock but counts complete base units', () => {
    expect(manualSupplyUnits('mL', [])).toEqual([]);
    expect(manualSupplyUnits('VIAL', [])).toEqual([{ unit: 'VIAL', factor: 1 }]);
  });
});

it('recognizes every listed form and its display name without stripping meaningful endings', () => {
  expect(dosageForms).toHaveLength(178);
  expect(new Set(dosageForms).size).toBe(178);
  for (const form of dosageForms) {
    expect(dosageForm(form)).toBe(form);
    expect(dosageForm(dosageFormLabels[form])).toBe(form);
  }
  expect(dosageForms).not.toContain('TABLETS');
  expect(dosageForm('Inhalation Gas')).toBe('INHALATION_GAS');
  expect(dosageForm('Oral Granules')).toBe('ORAL_GRANULES');
  expect(dosageForm('Effervescent Powder')).toBe('EFFERVESCENT_POWDER');
  expect(dosageForm('Powder')).toBe('POWDER');
  expect(dosageForm('Powder for Oral Solution')).toBe('POWDER_FOR_ORAL_SOLUTION');
  expect(dosageForm('canulla')).toBe('CANNULA');
  for (const form of ['PIECE', 'PAIR', 'ROLL', 'SET', 'PACK', 'SYRINGE', 'INHALER', 'CANNULA', 'TUBE']) {
    expect(dosageForm(form.toLowerCase())).toBe(form);
    expect(baseUnitForForm(form)).toBe(form);
    expect(isAutomaticForm(form)).toBe(false);
  }
});
