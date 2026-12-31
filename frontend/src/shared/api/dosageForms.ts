import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthProvider';
import { authFetch } from './client';
import { registerCustomDosageForms } from '../../workspaces/doctor/prescriptionQuantity';

export type CustomDosageForm = { code: string; label: string };

export function fetchCustomDosageForms(accessToken: string): Promise<CustomDosageForm[]> {
  return authFetch('/api/dosage-forms', accessToken);
}

export function addCustomDosageForm(label: string, accessToken: string): Promise<CustomDosageForm> {
  return authFetch('/api/dosage-forms', accessToken, { method: 'POST', body: JSON.stringify({ label }) });
}

export function useDosageFormCatalogue() {
  const { accessToken } = useAuth();
  return useQuery({ queryKey: ['dosage-forms'], queryFn: async () => {
    const forms = await fetchCustomDosageForms(accessToken as string);
    registerCustomDosageForms(forms);
    return forms;
  }, enabled: !!accessToken });
}
