package com.adags.modules.reporting.api;

import com.adags.modules.reporting.application.LegacyRegistrationService;
import com.adags.modules.reporting.application.LegacyRegistrationService.LegacyRegistrationEntry;
import com.adags.shared.authz.Actor;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/patients/{patientId}/legacy-registration")
public class LegacyRegistrationController {
    private final LegacyRegistrationService registration;

    public LegacyRegistrationController(LegacyRegistrationService registration) {
        this.registration = registration;
    }

    @GetMapping
    public List<LegacyRegistrationEntry> list(@PathVariable UUID patientId, @AuthenticationPrincipal Actor actor) {
        return registration.forPatient(patientId, actor);
    }
}
