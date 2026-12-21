package com.adags.modules.clinical.api;

import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuditRecorder;
import com.adags.shared.authz.AuthorizationService;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.access.AccessDeniedException;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class ConsultationCorrectionHodAccessTest {
    private final NamedParameterJdbcTemplate jdbc = mock(NamedParameterJdbcTemplate.class);
    private final AuthorizationService authorization = mock(AuthorizationService.class);
    private final ConsultationCorrectionController controller =
            new ConsultationCorrectionController(jdbc, authorization, mock(AuditRecorder.class));
    private final Actor actor = new Actor(UUID.randomUUID());

    @Test
    @SuppressWarnings("unchecked")
    void appointedHodCanOpenAnEmptyQueue() {
        when(authorization.hasPermission(actor, "CONSULTATION_CREATE")).thenReturn(true);
        when(jdbc.queryForObject(anyString(), any(MapSqlParameterSource.class), eq(Integer.class))).thenReturn(1);
        when(jdbc.query(anyString(), any(MapSqlParameterSource.class), any(RowMapper.class))).thenReturn(List.of());

        assertThat(controller.hodQueue(actor)).isEmpty();
    }

    @Test
    void clinicianWithoutAppointmentCannotOpenHodQueue() {
        when(authorization.hasPermission(actor, "CONSULTATION_CREATE")).thenReturn(true);
        when(jdbc.queryForObject(anyString(), any(MapSqlParameterSource.class), eq(Integer.class))).thenReturn(0);

        assertThatThrownBy(() -> controller.hodQueue(actor))
                .isInstanceOf(AccessDeniedException.class)
                .hasMessageContaining("HOD appointment");
    }
}
