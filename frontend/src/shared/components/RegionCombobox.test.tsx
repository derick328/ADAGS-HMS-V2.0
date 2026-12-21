import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { RegionCombobox } from './RegionCombobox';

function Example() {
  const [region, setRegion] = useState('');
  return <RegionCombobox label="Region" value={region} onChange={setRegion} />;
}

it('shows all regions and filters them as the user types', () => {
  render(<Example />);
  const input = screen.getByRole('combobox', { name: 'Region' });
  fireEvent.focus(input);
  expect(screen.getAllByRole('option')).toHaveLength(31);

  fireEvent.change(input, { target: { value: 'njo' } });
  expect(screen.getAllByRole('option')).toHaveLength(1);
  fireEvent.click(screen.getByRole('option', { name: 'Njombe' }));
  expect(input).toHaveValue('Njombe');
  expect(input).toHaveAttribute('aria-expanded', 'false');
});

it('allows keyboard selection from filtered results', () => {
  render(<Example />);
  const input = screen.getByRole('combobox', { name: 'Region' });
  fireEvent.change(input, { target: { value: 'njo' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(input).toHaveValue('Njombe');
});
