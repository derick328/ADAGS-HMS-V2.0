package com.adags.shared.kernel;

import java.time.Instant;
import java.util.UUID;

/** Identifiers and completion time only; no clinical notes cross module boundaries. */
public record ConsultationCompletion(UUID recordId, UUID clinicianId, Instant completedAt) {}
