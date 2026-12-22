package com.adags.modules.pharmacy.api;

import com.adags.modules.inventory.InventoryFacade;
import com.adags.modules.patients.PatientFacade;
import com.adags.modules.pharmacy.application.PlacePrescriptionCommand;
import com.adags.modules.pharmacy.application.PlacePrescriptionService;
import com.adags.modules.pharmacy.application.PrescriptionDocumentStorage;
import com.adags.modules.pharmacy.domain.PrescriptionLine;
import com.adags.modules.pharmacy.domain.PrescriptionSource;
import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuditRecorder;
import com.adags.shared.authz.AuthorizationService;
import com.adags.shared.authz.ScopeRef;
import com.adags.shared.authz.ScopeType;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Types;
import java.time.Instant;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.Set;
import java.util.UUID;

@RestController
@RequestMapping("/api/prescription-visits")
public class PrescriptionVisitController {
    private static final Set<String> DIRECT_SCHEDULES = Set.of("PHARMACY_ONLY_BTC", "PHARMACY_ONLY_OTC", "GENERAL_SALES");
    private final NamedParameterJdbcTemplate jdbc;
    private final AuthorizationService auth;
    private final PatientFacade patients;
    private final InventoryFacade inventory;
    private final PlacePrescriptionService prescriptions;
    private final PrescriptionDocumentStorage storage;
    private final AuditRecorder audit;

    public PrescriptionVisitController(NamedParameterJdbcTemplate jdbc, AuthorizationService auth,
                                       PatientFacade patients, InventoryFacade inventory,
                                       PlacePrescriptionService prescriptions, PrescriptionDocumentStorage storage,
                                       AuditRecorder audit) {
        this.jdbc = jdbc;
        this.auth = auth;
        this.patients = patients;
        this.inventory = inventory;
        this.prescriptions = prescriptions;
        this.storage = storage;
        this.audit = audit;
    }

    public record CreateVisitRequest(@NotNull UUID patientId, @NotNull UUID facilityId,
                                     @NotBlank String route, UUID assignedPrescriberId) {}
    public record VisitResponse(UUID id, UUID patientId, String patientName, String hospitalNumber,
                                UUID facilityId, String route, String status, UUID assignedPrescriberId,
                                String assignedPrescriberName, boolean hasDocument, String pregnancyStatus,
                                String declinedReason, Instant createdAt, Instant completedAt,
                                boolean demographicsReady, String region, String location,
                                boolean pregnancyPromptRequired) {}
    public record VisitMedicationRequest(@NotNull UUID itemId, double quantityPrescribed,
                                         @NotBlank String dosageInstructions, boolean substitutionAllowed,
                                         @NotBlank String route, Double doseAmount, String doseUnit,
                                         com.adags.modules.pharmacy.domain.PrescriptionFrequency frequency,
                                         Integer durationDays, Double requestedQuantity, String requestedUnit,
                                         String pregnancyStatus, String supplyMode) {}
    public record VisitOrderLine(UUID id, UUID itemId, String itemName, double quantityPrescribed, double treatmentQuantity,
                                 double quantityDispensed, String status, UUID invoiceLineId) {}
    public record DeclineRequest(@NotBlank String reason) {}
    public record AllowlistItem(UUID itemId, String itemName, String schedule, boolean enabled, String reason) {}
    public record DirectSupplyProposal(UUID id, UUID facilityId, UUID itemId, String itemName, String schedule,
                                       boolean enabled, String reason, String status, UUID proposedBy,
                                       Instant proposedAt, UUID reviewedBy, Instant reviewedAt, String reviewNote) {}
    public record DirectSupplyProposalRequest(boolean enabled, @NotBlank String reason) {}
    public record DirectSupplyProposalReviewRequest(boolean approved, @NotBlank String note) {}
    public record DocumentResponse(String url) {}

    private static final String VISIT_SELECT = """
            SELECT v.*, concat_ws(' ',p.given_name,p.middle_name,p.family_name) AS patient_name,
                   p.hospital_no, p.date_of_birth IS NOT NULL AND p.gender IS NOT NULL AS demographics_ready,
                   (p.gender='FEMALE' AND p.date_of_birth <= current_date - interval '18 years'
                    AND p.date_of_birth > current_date - interval '43 years') AS pregnancy_prompt_required,
                   (SELECT a.street_or_village FROM patient_address a WHERE a.patient_id=p.id
                    AND a.address_type='CURRENT' ORDER BY a.created_at DESC LIMIT 1) AS patient_location,
                   (SELECT a.region FROM patient_address a WHERE a.patient_id=p.id
                    AND a.address_type='CURRENT' ORDER BY a.created_at DESC LIMIT 1) AS patient_region,
                   u.username AS prescriber_name
            FROM prescription_visit v JOIN patient p ON p.id=v.patient_id
            LEFT JOIN app_user u ON u.id=v.assigned_prescriber_id
            """;

    private VisitResponse map(ResultSet rs, int row) throws SQLException {
        return new VisitResponse((UUID) rs.getObject("id"), (UUID) rs.getObject("patient_id"),
                rs.getString("patient_name"), rs.getString("hospital_no"),
                (UUID) rs.getObject("facility_id"), rs.getString("route"), rs.getString("status"),
                (UUID) rs.getObject("assigned_prescriber_id"), rs.getString("prescriber_name"),
                rs.getString("document_object_key") != null, rs.getString("pregnancy_status"),
                rs.getString("declined_reason"), rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("completed_at") == null ? null : rs.getTimestamp("completed_at").toInstant(),
                rs.getBoolean("demographics_ready"), rs.getString("patient_region"), rs.getString("patient_location"),
                rs.getBoolean("pregnancy_prompt_required"));
    }

    private VisitResponse find(UUID id) {
        return jdbc.query(VISIT_SELECT + " WHERE v.id=:id", new MapSqlParameterSource("id", id), this::map)
                .stream().findFirst().orElseThrow(() -> new NoSuchElementException("Prescription visit not found: " + id));
    }

    private void require(Actor actor, String permission, UUID facilityId) {
        if (!auth.hasPermission(actor, permission, ScopeRef.of(ScopeType.FACILITY, facilityId)))
            throw new AccessDeniedException("Missing permission: " + permission);
    }

    private void requirePrescriber(Actor actor, VisitResponse visit) {
        if (!auth.hasPermissionForPendingEncounter(actor, "PRESCRIPTION_CREATE", visit.facilityId()))
            throw new AccessDeniedException("Missing PRESCRIPTION_CREATE at this facility.");
        if (!actor.userId().equals(visit.assignedPrescriberId()))
            throw new AccessDeniedException("This prescription visit is assigned to another prescriber.");
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public VisitResponse create(@Valid @RequestBody CreateVisitRequest body, @AuthenticationPrincipal Actor actor) {
        require(actor, "PRESCRIPTION_VISIT_CREATE", body.facilityId());
        if (!patients.exists(body.patientId())) throw new NoSuchElementException("Patient not found");
        if (!Set.of("DIRECT_PHARMACY", "EXTERNAL_DOCUMENT").contains(body.route()))
            throw new IllegalArgumentException("Choose direct pharmacy or outside document.");
        if (body.route().equals("EXTERNAL_DOCUMENT")) {
            if (body.assignedPrescriberId() == null) throw new IllegalArgumentException("Assign a prescriber.");
            if (!isEligiblePrescriber(body.assignedPrescriberId(), body.facilityId()))
                throw new IllegalArgumentException("Choose an active prescriber at this facility.");
        } else if (body.assignedPrescriberId() != null) {
            throw new IllegalArgumentException("Direct pharmacy visits do not have a prescriber.");
        }
        String status = body.route().equals("EXTERNAL_DOCUMENT") ? "DOCUMENT_PENDING" : "WAITING_PHARMACY";
        try {
            UUID id = jdbc.queryForObject("""
                    INSERT INTO prescription_visit(patient_id,facility_id,route,status,assigned_prescriber_id,created_by)
                    VALUES (:patient,:facility,:route,:status,:prescriber,:actor) RETURNING id
                    """, new MapSqlParameterSource().addValue("patient", body.patientId())
                    .addValue("facility", body.facilityId()).addValue("route", body.route())
                    .addValue("status", status).addValue("prescriber", body.assignedPrescriberId(), Types.OTHER)
                    .addValue("actor", actor.userId()), UUID.class);
            audit.record(actor.userId(), "PRESCRIPTION_VISIT_CREATED", "prescription_visit", id, body.patientId());
            return find(id);
        } catch (DuplicateKeyException duplicate) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This patient already has an active prescription visit at this facility.");
        }
    }

    @GetMapping("/prescribers")
    public List<PrescriberOption> prescribers(@RequestParam UUID facilityId, @AuthenticationPrincipal Actor actor) {
        require(actor, "PRESCRIPTION_VISIT_CREATE", facilityId);
        return jdbc.query("""
                SELECT DISTINCT u.id,u.username FROM app_user u JOIN role_assignment ra ON ra.user_id=u.id
                JOIN role_permission rp ON rp.role_id=ra.role_id JOIN permission p ON p.id=rp.permission_id
                WHERE u.status='ACTIVE' AND p.code='PRESCRIPTION_CREATE' AND ra.revoked_at IS NULL
                  AND ra.valid_from<=now() AND (ra.valid_to IS NULL OR ra.valid_to>now())
                  AND (ra.scope_type='GLOBAL' OR ra.scope_type='FACILITY' AND ra.scope_id=:facility
                       OR ra.scope_type='DEPARTMENT' AND ra.scope_id IN
                          (SELECT id FROM department WHERE facility_id=:facility))
                ORDER BY u.username
                """, new MapSqlParameterSource("facility", facilityId),
                (rs, row) -> new PrescriberOption((UUID) rs.getObject("id"), rs.getString("username")));
    }
    public record PrescriberOption(UUID id, String username) {}

    private boolean isEligiblePrescriber(UUID userId, UUID facilityId) {
        Integer count = jdbc.queryForObject("""
                SELECT count(*) FROM app_user u JOIN role_assignment ra ON ra.user_id=u.id
                JOIN role_permission rp ON rp.role_id=ra.role_id JOIN permission p ON p.id=rp.permission_id
                WHERE u.id=:user AND u.status='ACTIVE' AND p.code='PRESCRIPTION_CREATE'
                  AND ra.revoked_at IS NULL AND ra.valid_from<=now() AND (ra.valid_to IS NULL OR ra.valid_to>now())
                  AND (ra.scope_type='GLOBAL' OR ra.scope_type='FACILITY' AND ra.scope_id=:facility
                       OR ra.scope_type='DEPARTMENT' AND ra.scope_id IN
                          (SELECT id FROM department WHERE facility_id=:facility))
                """, new MapSqlParameterSource().addValue("user", userId).addValue("facility", facilityId), Integer.class);
        return count != null && count > 0;
    }

    @GetMapping("/reception")
    public List<VisitResponse> reception(@RequestParam UUID facilityId, @AuthenticationPrincipal Actor actor) {
        require(actor, "PRESCRIPTION_VISIT_CREATE", facilityId);
        return jdbc.query(VISIT_SELECT + " WHERE v.facility_id=:facility ORDER BY v.created_at DESC LIMIT 100",
                new MapSqlParameterSource("facility", facilityId), this::map);
    }

    @GetMapping("/pharmacy")
    public List<VisitResponse> pharmacy(@RequestParam UUID facilityId, @AuthenticationPrincipal Actor actor) {
        if (!auth.hasPermissionForPendingEncounter(actor, "PHARMACY_DIRECT_SUPPLY_CREATE", facilityId))
            throw new AccessDeniedException("Missing direct supply permission at this facility.");
        return jdbc.query(VISIT_SELECT + " WHERE v.facility_id=:facility AND v.route='DIRECT_PHARMACY' AND v.status IN ('WAITING_PHARMACY','PRESCRIBED','PARTIALLY_FULFILLED') ORDER BY v.created_at",
                new MapSqlParameterSource("facility", facilityId), this::map);
    }

    @GetMapping("/mine")
    public List<VisitResponse> mine(@AuthenticationPrincipal Actor actor) {
        if (!auth.hasPermission(actor, "PRESCRIPTION_CREATE")) throw new AccessDeniedException("Missing PRESCRIPTION_CREATE");
        return jdbc.query(VISIT_SELECT + " WHERE v.assigned_prescriber_id=:actor AND v.status IN ('WAITING_PRESCRIBER','PRESCRIBED','PARTIALLY_FULFILLED') ORDER BY v.created_at",
                new MapSqlParameterSource("actor", actor.userId()), this::map);
    }

    @GetMapping("/{id}")
    public VisitResponse get(@PathVariable UUID id, @AuthenticationPrincipal Actor actor) {
        VisitResponse visit = find(id);
        if (auth.hasPermission(actor, "PRESCRIPTION_VISIT_CREATE", ScopeRef.of(ScopeType.FACILITY, visit.facilityId()))
                || (visit.route().equals("DIRECT_PHARMACY")
                    && auth.hasPermissionForPendingEncounter(actor, "PHARMACY_DIRECT_SUPPLY_CREATE", visit.facilityId()))
                || (actor.userId().equals(visit.assignedPrescriberId())
                    && auth.hasPermissionForPendingEncounter(actor, "PRESCRIPTION_CREATE", visit.facilityId()))) return visit;
        throw new AccessDeniedException("No access to this prescription visit.");
    }

    @PostMapping("/{id}/document")
    @Transactional
    public VisitResponse upload(@PathVariable UUID id, @RequestParam("file") MultipartFile file,
                                @AuthenticationPrincipal Actor actor) {
        VisitResponse visit = find(id);
        require(actor, "PRESCRIPTION_VISIT_CREATE", visit.facilityId());
        if (!visit.route().equals("EXTERNAL_DOCUMENT") || !visit.status().equals("DOCUMENT_PENDING"))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This visit is not waiting for an outside document.");
        String key = storage.upload(file);
        int changed = jdbc.update("""
                UPDATE prescription_visit SET document_object_key=:key, document_content_type=:type,
                    status='WAITING_PRESCRIBER',updated_at=now()
                WHERE id=:id AND status='DOCUMENT_PENDING'
                """, new MapSqlParameterSource().addValue("id", id).addValue("key", key)
                .addValue("type", file.getContentType()));
        if (changed != 1) throw new ResponseStatusException(HttpStatus.CONFLICT, "Document already uploaded or visit closed.");
        audit.record(actor.userId(), "PRESCRIPTION_DOCUMENT_UPLOADED", "prescription_visit", id, visit.patientId());
        return find(id);
    }

    @GetMapping("/{id}/document")
    public DocumentResponse document(@PathVariable UUID id, @AuthenticationPrincipal Actor actor) {
        VisitResponse visit = find(id);
        requirePrescriber(actor, visit);
        String key = jdbc.queryForObject("SELECT document_object_key FROM prescription_visit WHERE id=:id",
                new MapSqlParameterSource("id", id), String.class);
        if (key == null) throw new NoSuchElementException("Outside document not uploaded");
        audit.record(actor.userId(), "PRESCRIPTION_DOCUMENT_READ", "prescription_visit", id, visit.patientId());
        return new DocumentResponse(storage.viewUrl(key));
    }

    @PostMapping("/{id}/orders")
    @Transactional
    @ResponseStatus(HttpStatus.CREATED)
    public VisitOrderLine order(@PathVariable UUID id, @Valid @RequestBody VisitMedicationRequest body,
                                @AuthenticationPrincipal Actor actor) {
        jdbc.queryForObject("SELECT id FROM prescription_visit WHERE id=:id FOR UPDATE",
                new MapSqlParameterSource("id", id), UUID.class);
        VisitResponse visit = find(id);
        boolean direct = visit.route().equals("DIRECT_PHARMACY");
        if (direct && !auth.hasPermissionForPendingEncounter(actor, "PHARMACY_DIRECT_SUPPLY_CREATE", visit.facilityId()))
            throw new AccessDeniedException("Missing direct supply permission at this facility.");
        else requirePrescriber(actor, visit);
        if (!(direct && Set.of("WAITING_PHARMACY", "PRESCRIBED", "PARTIALLY_FULFILLED").contains(visit.status())
                || !direct && Set.of("WAITING_PRESCRIBER", "PRESCRIBED", "PARTIALLY_FULFILLED").contains(visit.status())))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This visit is not open for new medicine orders.");
        if (!direct && !visit.hasDocument()) throw new IllegalArgumentException("Upload the outside document before prescribing.");
        if (body.pregnancyStatus() != null && !Set.of("YES", "NO", "UNKNOWN").contains(body.pregnancyStatus()))
            throw new IllegalArgumentException("Choose pregnancy status Yes, No or Unknown.");
        var command = new PlacePrescriptionCommand(null, body.itemId(), body.quantityPrescribed(),
                body.dosageInstructions(), false, actor.userId(), body.route(),
                body.doseAmount(), body.doseUnit(), body.frequency(), body.durationDays(),
                body.requestedQuantity(), body.requestedUnit(), body.supplyMode());
        PrescriptionLine line = prescriptions.placeVisitOrder(command, id, visit.patientId(), visit.facilityId(),
                direct ? PrescriptionSource.DIRECT_SUPPLY : PrescriptionSource.EXTERNAL_DOCUMENT,
                direct ? body.pregnancyStatus()
                       : body.pregnancyStatus() == null ? visit.pregnancyStatus() : body.pregnancyStatus());
        jdbc.update("UPDATE prescription_visit SET status='PRESCRIBED', pregnancy_status=COALESCE(:pregnancy,pregnancy_status),updated_at=now() WHERE id=:id",
                new MapSqlParameterSource().addValue("id", id).addValue("pregnancy", body.pregnancyStatus()));
        audit.record(actor.userId(), direct ? "PHARMACY_DIRECT_SUPPLY_AUTHORIZED" : "EXTERNAL_DOCUMENT_PRESCRIPTION_SIGNED",
                "prescription_visit", id, visit.patientId());
        return line(line.id());
    }

    @GetMapping("/{id}/orders")
    public List<VisitOrderLine> orders(@PathVariable UUID id, @AuthenticationPrincipal Actor actor) {
        get(id, actor);
        return jdbc.query("""
                SELECT l.id,l.item_id,i.name AS item_name,l.quantity_prescribed,
                       COALESCE(l.treatment_quantity,l.quantity_prescribed) AS treatment_quantity,
                       l.quantity_dispensed,l.status,l.invoice_line_id
                FROM prescription_order o JOIN prescription_line l ON l.prescription_order_id=o.id
                LEFT JOIN item i ON i.id=l.item_id WHERE o.prescription_visit_id=:id ORDER BY l.created_at
                """, new MapSqlParameterSource("id", id), (rs,row) -> new VisitOrderLine(
                (UUID) rs.getObject("id"), (UUID) rs.getObject("item_id"), rs.getString("item_name"),
                rs.getDouble("quantity_prescribed"), rs.getDouble("treatment_quantity"), rs.getDouble("quantity_dispensed"), rs.getString("status"),
                (UUID) rs.getObject("invoice_line_id")));
    }

    @GetMapping("/{id}/allergies")
    public List<String> allergies(@PathVariable UUID id, @AuthenticationPrincipal Actor actor) {
        VisitResponse visit = get(id, actor);
        if (!auth.hasPermissionForPendingEncounter(actor, "PHARMACY_DIRECT_SUPPLY_CREATE", visit.facilityId())
                && !auth.hasPermissionForPendingEncounter(actor, "PRESCRIPTION_CREATE", visit.facilityId()))
            throw new AccessDeniedException("Only the treating clinician or pharmacist may read allergies.");
        audit.record(actor.userId(), "PRESCRIPTION_VISIT_ALLERGIES_READ", "prescription_visit", id, visit.patientId());
        return jdbc.query("SELECT description FROM allergy_record WHERE patient_id=:patient ORDER BY recorded_at DESC",
                new MapSqlParameterSource("patient", visit.patientId()), (rs, row) -> rs.getString(1));
    }

    private VisitOrderLine line(UUID id) {
        return jdbc.query("""
                SELECT l.id,l.item_id,i.name AS item_name,l.quantity_prescribed,
                       COALESCE(l.treatment_quantity,l.quantity_prescribed) AS treatment_quantity,
                       l.quantity_dispensed,l.status,l.invoice_line_id
                FROM prescription_line l LEFT JOIN item i ON i.id=l.item_id WHERE l.id=:id
                """, new MapSqlParameterSource("id", id), (rs,row) -> new VisitOrderLine(
                (UUID) rs.getObject("id"), (UUID) rs.getObject("item_id"), rs.getString("item_name"),
                rs.getDouble("quantity_prescribed"), rs.getDouble("treatment_quantity"), rs.getDouble("quantity_dispensed"), rs.getString("status"),
                (UUID) rs.getObject("invoice_line_id"))).getFirst();
    }

    @PostMapping("/{id}/decline")
    @Transactional
    public VisitResponse decline(@PathVariable UUID id, @Valid @RequestBody DeclineRequest body,
                                 @AuthenticationPrincipal Actor actor) {
        VisitResponse visit = find(id);
        requirePrescriber(actor, visit);
        int changed = jdbc.update("""
                UPDATE prescription_visit SET status='DECLINED',declined_reason=:reason,updated_at=now()
                WHERE id=:id AND status='WAITING_PRESCRIBER'
                """, new MapSqlParameterSource().addValue("id", id).addValue("reason", body.reason().trim()));
        if (changed != 1) throw new ResponseStatusException(HttpStatus.CONFLICT, "Visit already processed.");
        audit.record(actor.userId(), "EXTERNAL_DOCUMENT_DECLINED", "prescription_visit", id, visit.patientId());
        return find(id);
    }

    @PostMapping("/{id}/cancel")
    @Transactional
    public VisitResponse cancel(@PathVariable UUID id, @Valid @RequestBody DeclineRequest body,
                                @AuthenticationPrincipal Actor actor) {
        VisitResponse visit = find(id);
        require(actor, "PRESCRIPTION_VISIT_CREATE", visit.facilityId());
        int changed = jdbc.update("""
                UPDATE prescription_visit SET status='CANCELLED',declined_reason=:reason,updated_at=now()
                WHERE id=:id AND status IN ('DOCUMENT_PENDING','WAITING_PHARMACY','WAITING_PRESCRIBER')
                """, new MapSqlParameterSource().addValue("id", id).addValue("reason", body.reason().trim()));
        if (changed != 1) throw new ResponseStatusException(HttpStatus.CONFLICT, "Only a visit without medicine orders can be cancelled.");
        audit.record(actor.userId(), "PRESCRIPTION_VISIT_CANCELLED", "prescription_visit", id, visit.patientId());
        return find(id);
    }

    @GetMapping("/allowlist")
    public List<AllowlistItem> allowlist(@RequestParam UUID facilityId, @AuthenticationPrincipal Actor actor) {
        if (!auth.hasPermissionForPendingEncounter(actor, "PHARMACY_DIRECT_SUPPLY_CREATE", facilityId)
                && !auth.hasPermissionForPendingEncounter(actor, "PHARMACY_DIRECT_SUPPLY_PROPOSE", facilityId)
                && !auth.hasPermissionForPendingEncounter(actor, "PHARMACY_DIRECT_SUPPLY_APPROVE", facilityId))
            throw new AccessDeniedException("Missing direct supply permission");
        return jdbc.query("""
                SELECT a.item_id,i.name,i.regulatory_schedule,a.enabled,a.reason FROM pharmacy_direct_supply_allowlist a
                JOIN item i ON i.id=a.item_id WHERE a.facility_id=:facility ORDER BY i.name
                """, new MapSqlParameterSource("facility", facilityId), (rs,row) -> new AllowlistItem(
                (UUID) rs.getObject("item_id"), rs.getString("name"), rs.getString("regulatory_schedule"),
                rs.getBoolean("enabled"), rs.getString("reason")));
    }

    private static final String PROPOSAL_SELECT = """
            SELECT p.*, i.name AS item_name, i.regulatory_schedule AS schedule
            FROM pharmacy_direct_supply_proposal p JOIN item i ON i.id=p.item_id
            """;

    private DirectSupplyProposal mapProposal(ResultSet rs, int row) throws SQLException {
        return new DirectSupplyProposal((UUID) rs.getObject("id"), (UUID) rs.getObject("facility_id"),
                (UUID) rs.getObject("item_id"), rs.getString("item_name"), rs.getString("schedule"),
                rs.getBoolean("enabled"), rs.getString("reason"), rs.getString("status"),
                (UUID) rs.getObject("proposed_by"), rs.getTimestamp("proposed_at").toInstant(),
                (UUID) rs.getObject("reviewed_by"),
                rs.getTimestamp("reviewed_at") == null ? null : rs.getTimestamp("reviewed_at").toInstant(),
                rs.getString("review_note"));
    }

    @GetMapping("/proposals/mine")
    public List<DirectSupplyProposal> myDirectSupplyProposals(@RequestParam UUID facilityId, @AuthenticationPrincipal Actor actor) {
        require(actor, "PHARMACY_DIRECT_SUPPLY_PROPOSE", facilityId);
        return jdbc.query(PROPOSAL_SELECT + " WHERE p.facility_id=:facility AND p.proposed_by=:actor ORDER BY p.proposed_at DESC LIMIT 100",
                new MapSqlParameterSource().addValue("facility", facilityId).addValue("actor", actor.userId()), this::mapProposal);
    }

    @GetMapping("/proposals/pending")
    public List<DirectSupplyProposal> pendingDirectSupplyProposals(@RequestParam UUID facilityId, @AuthenticationPrincipal Actor actor) {
        require(actor, "PHARMACY_DIRECT_SUPPLY_APPROVE", facilityId);
        return jdbc.query(PROPOSAL_SELECT + " WHERE p.facility_id=:facility AND p.status='PENDING' ORDER BY p.proposed_at",
                new MapSqlParameterSource("facility", facilityId), this::mapProposal);
    }

    @PostMapping("/proposals/{facilityId}/{itemId}")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public DirectSupplyProposal proposeDirectSupply(@PathVariable UUID facilityId, @PathVariable UUID itemId,
                                                   @Valid @RequestBody DirectSupplyProposalRequest body, @AuthenticationPrincipal Actor actor) {
        require(actor, "PHARMACY_DIRECT_SUPPLY_PROPOSE", facilityId);
        String schedule = inventory.regulatorySchedule(itemId).orElseThrow(() -> new NoSuchElementException("Medicine not found"));
        if (body.enabled() && (!DIRECT_SCHEDULES.contains(schedule) || !inventory.isDispensable(itemId)))
            throw new IllegalArgumentException("Only active non-prescription medicines may be proposed for direct supply.");
        UUID id = UUID.randomUUID();
        try {
            jdbc.update("""
                    INSERT INTO pharmacy_direct_supply_proposal(id,facility_id,item_id,enabled,reason,proposed_by)
                    VALUES (:id,:facility,:item,:enabled,:reason,:actor)
                    """, new MapSqlParameterSource().addValue("id", id).addValue("facility", facilityId)
                    .addValue("item", itemId).addValue("enabled", body.enabled())
                    .addValue("reason", body.reason().trim()).addValue("actor", actor.userId()));
        } catch (DuplicateKeyException exception) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "A proposal for this medicine is already pending.", exception);
        }
        audit.record(actor.userId(), "DIRECT_SUPPLY_ITEM_PROPOSED", "item", itemId, null);
        return jdbc.query(PROPOSAL_SELECT + " WHERE p.id=:id", new MapSqlParameterSource("id", id), this::mapProposal).getFirst();
    }

    @PostMapping("/proposals/{id}/review")
    @Transactional
    public DirectSupplyProposal reviewDirectSupply(@PathVariable UUID id, @Valid @RequestBody DirectSupplyProposalReviewRequest body,
                                                  @AuthenticationPrincipal Actor actor) {
        List<DirectSupplyProposal> matches = jdbc.query(PROPOSAL_SELECT + " WHERE p.id=:id FOR UPDATE OF p",
                new MapSqlParameterSource("id", id), this::mapProposal);
        DirectSupplyProposal proposal = matches.stream().findFirst()
                .orElseThrow(() -> new NoSuchElementException("Direct supply proposal not found: " + id));
        require(actor, "PHARMACY_DIRECT_SUPPLY_APPROVE", proposal.facilityId());
        if (!"PENDING".equals(proposal.status()))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This proposal has already been reviewed.");
        if (actor.userId().equals(proposal.proposedBy()))
            throw new AccessDeniedException("Another staff member must review this proposal.");
        if (body.approved()) {
            String schedule = inventory.regulatorySchedule(proposal.itemId()).orElseThrow(() -> new NoSuchElementException("Medicine not found"));
            if (proposal.enabled() && (!DIRECT_SCHEDULES.contains(schedule) || !inventory.isDispensable(proposal.itemId())))
                throw new IllegalArgumentException("This medicine is no longer eligible for direct supply.");
            jdbc.update("""
                    INSERT INTO pharmacy_direct_supply_allowlist(facility_id,item_id,enabled,reason,updated_by)
                    VALUES (:facility,:item,:enabled,:reason,:actor)
                    ON CONFLICT (facility_id,item_id) DO UPDATE SET enabled=EXCLUDED.enabled,reason=EXCLUDED.reason,
                        updated_by=EXCLUDED.updated_by,updated_at=now()
                    """, new MapSqlParameterSource().addValue("facility", proposal.facilityId())
                    .addValue("item", proposal.itemId()).addValue("enabled", proposal.enabled())
                    .addValue("reason", proposal.reason()).addValue("actor", actor.userId()));
            jdbc.update("""
                    INSERT INTO pharmacy_direct_supply_decision(facility_id,item_id,enabled,reason,decided_by)
                    VALUES (:facility,:item,:enabled,:reason,:actor)
                    """, new MapSqlParameterSource().addValue("facility", proposal.facilityId())
                    .addValue("item", proposal.itemId()).addValue("enabled", proposal.enabled())
                    .addValue("reason", body.note().trim()).addValue("actor", actor.userId()));
        }
        jdbc.update("""
                UPDATE pharmacy_direct_supply_proposal SET status=:status,reviewed_by=:actor,
                    reviewed_at=now(),review_note=:note WHERE id=:id
                """, new MapSqlParameterSource().addValue("status", body.approved() ? "APPROVED" : "REJECTED")
                .addValue("actor", actor.userId()).addValue("note", body.note().trim()).addValue("id", id));
        audit.record(actor.userId(), body.approved() ? "DIRECT_SUPPLY_PROPOSAL_APPROVED" : "DIRECT_SUPPLY_PROPOSAL_REJECTED",
                "item", proposal.itemId(), null);
        return jdbc.query(PROPOSAL_SELECT + " WHERE p.id=:id", new MapSqlParameterSource("id", id), this::mapProposal).getFirst();
    }
}
