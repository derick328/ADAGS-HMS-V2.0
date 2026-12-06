package com.adags.modules.reporting.api;

import com.adags.modules.reporting.application.LegacyClinicalHistoryService;
import com.adags.modules.reporting.application.LegacyClinicalHistoryService.LegacyClinicalRecord;
import com.adags.shared.authz.Actor;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

/** Read-only historical records imported from the former installation. */
@RestController
@RequestMapping("/api/patients/{patientId}/legacy-clinical-records")
public class LegacyClinicalHistoryController {
    private final LegacyClinicalHistoryService history;

    public LegacyClinicalHistoryController(LegacyClinicalHistoryService history) {
        this.history = history;
    }

    @GetMapping
    public List<LegacyClinicalRecord> list(@PathVariable UUID patientId,
                                           @RequestParam(defaultValue = "100") int limit,
                                           @RequestParam(defaultValue = "0") int offset,
                                           @AuthenticationPrincipal Actor actor) {
        return history.forPatient(patientId, actor, limit, offset);
    }
}
