import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { LegacyClinicalRecord } from '../../shared/api/legacyClinicalHistory';
import { LegacyClinicalHistory } from './LegacyClinicalHistory';

it('labels old pharmacy work as historical while showing the prescribed medicine', () => {
  const visit = {
    id: 'visit-1', sourceId: 'old-visit-1', sourceTable: 'appointments',
    occurredAt: '2026-07-04T05:45:00Z', sourceStatus: 'COMPLETED',
    payload: { appointment_type: 'OUTPATIENT' },
  } as unknown as LegacyClinicalRecord;
  const consultation = {
    id: 'consultation-1', sourceId: 'old-consultation-1', sourceTable: 'medical_records',
    parentSourceTable: 'appointments', parentSourceId: 'old-visit-1',
    occurredAt: '2026-07-04T06:00:00Z', sourceStatus: 'FINALIZED',
    payload: { history_of_presenting_illness: 'Synthetic symptom' },
  } as unknown as LegacyClinicalRecord;
  const prescription = {
    id: 'prescription-1', sourceTable: 'prescriptions', parentSourceTable: 'medical_records',
    parentSourceId: 'old-consultation-1',
    occurredAt: '2026-07-04T06:15:00Z', sourceStatus: 'READY_TO_DISPENSE',
    title: 'Paracetamol 500mg',
    payload: { product: { product_name: 'Paracetamol 500mg' }, dosage: '1 tablet',
      frequency: 'twice daily', duration: '3 days', total_quantity_to_dispense: '6' },
  } as unknown as LegacyClinicalRecord;
  const labRequest = {
    id: 'lab-1', sourceId: 'old-lab-1', sourceTable: 'lab_requests',
    parentSourceTable: 'medical_records', parentSourceId: 'old-consultation-1',
    occurredAt: '2026-07-04T06:30:00Z', sourceStatus: 'COMPLETED',
    title: 'Synthetic test', payload: { test_name: 'Synthetic test' },
  } as unknown as LegacyClinicalRecord;
  const labResult = {
    id: 'result-1', sourceTable: 'lab_results',
    parentSourceTable: 'lab_requests', parentSourceId: 'old-lab-1',
    occurredAt: '2026-07-04T07:00:00Z', payload: { result_value: 'Synthetic result' },
  } as unknown as LegacyClinicalRecord;

  render(<LegacyClinicalHistory records={[visit, consultation, prescription, labRequest, labResult]} loading={false} error={false} />);
  fireEvent.click(screen.getByText(/previous visit/i, { selector: 'strong' }));

  expect(screen.getByText(/past status: ready to dispense \(not active\)/i)).toBeInTheDocument();
  expect(screen.getByText('Paracetamol 500mg', { selector: 'strong' })).toBeInTheDocument();
  expect(screen.getByText('Synthetic symptom')).toBeInTheDocument();
  expect(screen.getByText('Synthetic test')).toBeInTheDocument();
  expect(screen.getByText('Synthetic result')).toBeInTheDocument();
  expect(screen.getByText('OUTPATIENT')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /dispense/i })).not.toBeInTheDocument();
});

it('shows an attended previous visit even when no consultation was recorded', () => {
  const visit = {
    id: 'visit-2', sourceId: 'old-visit-2', sourceTable: 'appointments',
    occurredAt: '2026-07-05T06:00:00Z', sourceStatus: 'IN_PROGRESS', payload: {},
  } as unknown as LegacyClinicalRecord;
  render(<LegacyClinicalHistory records={[visit]} loading={false} error={false} />);
  fireEvent.click(screen.getByText(/previous visit/i, { selector: 'strong' }));
  expect(screen.getByText('No consultation was recorded for this visit.')).toBeInTheDocument();
});
