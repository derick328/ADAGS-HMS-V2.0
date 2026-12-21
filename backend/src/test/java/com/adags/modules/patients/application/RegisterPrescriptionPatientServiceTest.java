package com.adags.modules.patients.application;

import com.adags.modules.patients.domain.DuplicateCandidate;
import com.adags.modules.patients.domain.Patient;
import com.adags.modules.patients.domain.PatientAddress;
import com.adags.modules.patients.domain.PatientRepository;
import com.adags.shared.authz.AuditRecorder;
import com.adags.shared.events.DomainEventPublisher;
import com.adags.shared.numbering.GaplessNumberAllocator;
import com.adags.shared.settings.ProtocolSettingReader;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class RegisterPrescriptionPatientServiceTest {
    private final PatientRepository patients = mock(PatientRepository.class);
    private final GaplessNumberAllocator numbers = mock(GaplessNumberAllocator.class);
    private final ProtocolSettingReader settings = mock(ProtocolSettingReader.class);
    private final AuditRecorder audit = mock(AuditRecorder.class);
    private final DomainEventPublisher events = mock(DomainEventPublisher.class);
    private final RegisterPrescriptionPatientService service = new RegisterPrescriptionPatientService(
            patients, numbers, settings, audit, events, Clock.fixed(Instant.parse("2026-12-21T00:00:00Z"), ZoneOffset.UTC));

    @Test
    void registersPatientWithEstimatedAgeAndGender() {
        UUID facility = UUID.randomUUID();
        UUID actor = UUID.randomUUID();
        when(patients.findDuplicateCandidates(any())).thenReturn(List.of());
        when(numbers.allocate("HOSPITAL_NO", facility, 2026, 6)).thenReturn("H-000001");
        when(patients.insert(any(), eq(actor))).thenAnswer(invocation -> {
            Patient draft = invocation.getArgument(0);
            assertThat(draft.dateOfBirth()).isEqualTo(java.time.LocalDate.of(1996, 12, 21));
            assertThat(draft.dobIsEstimated()).isTrue();
            assertThat(draft.gender()).isEqualTo("FEMALE");
            assertThat(draft.identityProvisional()).isTrue();
            return new Patient(UUID.randomUUID(), draft.hospitalNo(), draft.givenName(), draft.middleName(),
                    draft.familyName(), draft.dateOfBirth(), true, draft.gender(), null, null, draft.phone(), null, null, true, true, null);
        });

        Patient result = service.register("Asha", "Mushi", "0712345678", "", "", 30, "FEMALE", facility, actor);

        assertThat(result.hospitalNo()).isEqualTo("H-000001");
        verify(patients, never()).insertAddress(any());
        verify(audit).record(eq(actor), eq("PRESCRIPTION_PATIENT_REGISTERED"), any(), eq(result.id()), eq(result.id()));
    }

    @Test
    void duplicateNameStopsRegistrationBeforeNumberAllocation() {
        when(patients.findDuplicateCandidates(any())).thenReturn(List.of(new DuplicateCandidate(
                UUID.randomUUID(), "H-1", "Asha Mushi", 1.0,
                Set.of(com.adags.modules.patients.domain.MatchReason.FULL_NAME_EXACT))));

        assertThatThrownBy(() -> service.register("Asha", "Mushi", "0712345678", null, null, 30, "FEMALE",
                UUID.randomUUID(), UUID.randomUUID())).isInstanceOf(DuplicatePatientException.class);
        verifyNoInteractions(numbers);
    }

    @Test
    void storesRegionAndLocationAsSeparateCurrentAddressFields() {
        UUID facility = UUID.randomUUID();
        UUID actor = UUID.randomUUID();
        when(patients.findDuplicateCandidates(any())).thenReturn(List.of());
        when(numbers.allocate("HOSPITAL_NO", facility, 2026, 6)).thenReturn("H-000002");
        when(patients.insert(any(), eq(actor))).thenAnswer(invocation -> {
            Patient draft = invocation.getArgument(0);
            return new Patient(UUID.randomUUID(), draft.hospitalNo(), draft.givenName(), draft.middleName(),
                    draft.familyName(), null, false, null, null, null, draft.phone(), null, null, true, true, null);
        });

        service.register("Asha", "Mushi", "0712345678", "Njombe", "Makambako", 30, "FEMALE", facility, actor);

        var address = org.mockito.ArgumentCaptor.forClass(PatientAddress.class);
        verify(patients).insertAddress(address.capture());
        assertThat(address.getValue().region()).isEqualTo("Njombe");
        assertThat(address.getValue().streetOrVillage()).isEqualTo("Makambako");
    }
}
