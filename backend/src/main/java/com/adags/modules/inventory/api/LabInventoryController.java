package com.adags.modules.inventory.api;

import com.adags.modules.inventory.application.LabConsumptionService;
import com.adags.modules.inventory.application.LabReceiptService;
import com.adags.modules.inventory.application.CreateItemService;
import com.adags.modules.inventory.application.ActivateItemService;
import com.adags.modules.inventory.application.CreateItemCommand;
import com.adags.modules.inventory.application.LabInventoryReportService;
import com.adags.modules.inventory.application.LabInventoryXlsxWriter;
import com.adags.modules.inventory.application.StockAlertService;
import com.adags.modules.inventory.domain.Item;
import com.adags.shared.kernel.DecimalQuantity;
import com.adags.modules.inventory.domain.Store;
import com.adags.modules.inventory.domain.StoreRepository;
import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuditRecorder;
import com.adags.shared.authz.AuthorizationService;
import com.adags.shared.authz.ScopeRef;
import com.adags.shared.authz.ScopeType;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.UUID;

@RestController
@RequestMapping("/api/lab-inventory")
public class LabInventoryController {
    public record StockRow(UUID itemId, String itemCode, String itemName, String category, String unit,
                           int minimumLevel, UUID batchId, String batchNumber, LocalDate expiryDate,
                           String batchStatus, double quantity, Instant receivedAt) { }
    public record Association(UUID itemId, UUID testId, String testName, Double defaultQuantity) { }
    public record AssociationInput(UUID testId, Double defaultQuantity) { }
    public record HistoryRow(Instant occurredAt, UUID eventId, String category, String itemName, String itemCode,
                             String batchNumber, Double quantity, String unit, String testName,
                             UUID labOrderId, UUID actorId, String reason, String note, UUID movementId,
                             Double remainingQuantity) { }
    public record ItemInput(String code, String name, String category, String baseUnit) { }
    public record ItemProfileUpdate(String description, String receivingUnit, double baseUnitsPerPackage,
                                    int minimumStockLevel, String storageRequirements) { }
    public record ItemProfile(UUID itemId, String code, String name, String category, String description,
                              String baseUnit, String receivingUnit, double baseUnitsPerPackage,
                              int minimumStockLevel, String storageRequirements, boolean active) { }

    private final NamedParameterJdbcTemplate jdbc;
    private final StoreRepository stores;
    private final AuthorizationService authorization;
    private final LabConsumptionService consumption;
    private final LabReceiptService receipts;
    private final CreateItemService createItems;
    private final ActivateItemService activateItems;
    private final LabInventoryReportService reports;
    private final StockAlertService alerts;
    private final AuditRecorder audit;

    public LabInventoryController(NamedParameterJdbcTemplate jdbc, StoreRepository stores,
                                  AuthorizationService authorization, LabConsumptionService consumption,
                                  LabReceiptService receipts, CreateItemService createItems, ActivateItemService activateItems,
                                  LabInventoryReportService reports, StockAlertService alerts, AuditRecorder audit) {
        this.jdbc = jdbc; this.stores = stores; this.authorization = authorization;
        this.consumption = consumption; this.receipts = receipts; this.createItems = createItems; this.activateItems = activateItems;
        this.reports = reports; this.alerts = alerts; this.audit = audit;
    }

    @GetMapping("/items")
    public List<ItemProfile> items(@RequestParam UUID storeId, @AuthenticationPrincipal Actor actor) {
        requireStore(storeId, actor, "LAB_STOCK_VIEW");
        return jdbc.query("""
                SELECT i.id,i.code,i.name,i.classification,i.unit,
                       coalesce(a.minimum_quantity,i.reorder_level) reorder_level,i.active,
                       p.description,p.receiving_unit,p.base_units_per_package,p.storage_requirements
                FROM lab_item_profile p JOIN item i ON i.id=p.item_id
                LEFT JOIN pharmacy_stock_alert_setting a ON a.item_id=i.id AND a.store_id=:store
                ORDER BY i.name
                """, new MapSqlParameterSource("store",storeId), (rs,row) -> new ItemProfile((UUID)rs.getObject("id"),rs.getString("code"),
                rs.getString("name"),rs.getString("classification"),rs.getString("description"),
                rs.getString("unit"),rs.getString("receiving_unit"),rs.getDouble("base_units_per_package"),
                rs.getInt("reorder_level"),rs.getString("storage_requirements"),rs.getBoolean("active")));
    }

    @PostMapping("/items")
    @org.springframework.transaction.annotation.Transactional
    public ItemProfile createItem(@RequestParam UUID storeId, @RequestBody ItemInput input,
                                  @AuthenticationPrincipal Actor actor) {
        requireStore(storeId, actor, "LAB_ITEM_MANAGE");
        if (input.code()==null || input.code().isBlank() || input.name()==null || input.name().isBlank() ||
                input.category()==null || input.category().isBlank() || input.baseUnit()==null || input.baseUnit().isBlank())
            throw new IllegalArgumentException("Invalid laboratory item details");
        if (!java.util.Set.of("REAGENTS","TEST_KITS","TEST_STRIPS","CHEMICALS","LABORATORY_CONSUMABLES",
                "MICROSCOPY_SUPPLIES","SAMPLE_COLLECTION_SUPPLIES","PROTECTIVE_EQUIPMENT",
                "CLEANING_MATERIALS","OTHER_LABORATORY_SUPPLIES").contains(input.category()) ||
                !java.util.Set.of("PIECE","TEST","KIT","PACK","BOX","BOTTLE","STRIP","PAIR","ML","L","G","KG")
                    .contains(input.baseUnit().toUpperCase(java.util.Locale.ROOT)))
            throw new IllegalArgumentException("Unsupported laboratory category or unit");
        Item item=createItems.create(new CreateItemCommand(input.code().trim(),input.name().trim(),
                input.category().trim(),"LABORATORY_SUPPLY",null,input.baseUnit().trim(),
                0,actor.userId()));
        jdbc.update("""
                INSERT INTO lab_item_profile(item_id,description,receiving_unit,base_units_per_package,
                    storage_requirements,updated_by)
                VALUES (:item,:description,:unit,:factor,:storage,:actor)
                """,new MapSqlParameterSource().addValue("item",item.id()).addValue("description",null)
                .addValue("unit",item.unit()).addValue("factor",1)
                .addValue("storage",null).addValue("actor",actor.userId()));
        activateItems.activate(item.id());
        return new ItemProfile(item.id(),item.code(),item.name(),item.classification(),null,
                item.unit(),item.unit(),1,0,null,true);
    }

    @PutMapping("/items/{itemId}/profile")
    @org.springframework.transaction.annotation.Transactional
    public ItemProfile updateProfile(@PathVariable UUID itemId, @RequestParam UUID storeId,
                                     @RequestBody ItemProfileUpdate input, @AuthenticationPrincipal Actor actor) {
        requireStore(storeId, actor, "LAB_ITEM_MANAGE");
        if (input==null || input.receivingUnit()==null || input.minimumStockLevel()<0 ||
                !Double.isFinite(input.baseUnitsPerPackage()) || input.baseUnitsPerPackage()<=0 ||
                !java.util.Set.of("PIECE","TEST","KIT","PACK","BOX","BOTTLE","STRIP","PAIR","ML","L","G","KG")
                    .contains(input.receivingUnit().toUpperCase(java.util.Locale.ROOT)))
            throw new IllegalArgumentException("Invalid laboratory item profile");
        List<ItemProfile> existing=jdbc.query("""
                SELECT i.id,i.code,i.name,i.classification,i.unit,
                       coalesce(a.minimum_quantity,i.reorder_level) reorder_level,i.active,
                       p.description,p.receiving_unit,p.base_units_per_package,p.storage_requirements
                FROM lab_item_profile p JOIN item i ON i.id=p.item_id
                LEFT JOIN pharmacy_stock_alert_setting a ON a.item_id=i.id AND a.store_id=:store
                WHERE p.item_id=:item
                """,new MapSqlParameterSource().addValue("item",itemId).addValue("store",storeId),(rs,row) -> new ItemProfile(
                (UUID)rs.getObject("id"),rs.getString("code"),rs.getString("name"),rs.getString("classification"),
                rs.getString("description"),rs.getString("unit"),rs.getString("receiving_unit"),
                rs.getDouble("base_units_per_package"),rs.getInt("reorder_level"),
                rs.getString("storage_requirements"),rs.getBoolean("active")));
        if (existing.isEmpty()) throw new NoSuchElementException("Laboratory item not found");
        ItemProfile current=existing.getFirst();
        DecimalQuantity.requireForUnit(input.baseUnitsPerPackage(),current.baseUnit());
        var p=new MapSqlParameterSource().addValue("item",itemId).addValue("description",input.description())
                .addValue("unit",input.receivingUnit().toUpperCase(java.util.Locale.ROOT))
                .addValue("factor",input.baseUnitsPerPackage()).addValue("minimum",input.minimumStockLevel())
                .addValue("storage",input.storageRequirements()).addValue("actor",actor.userId());
        jdbc.update("""
                UPDATE lab_item_profile SET description=:description,receiving_unit=:unit,
                    base_units_per_package=:factor,storage_requirements=:storage,updated_by=:actor,updated_at=now()
                WHERE item_id=:item
                """,p);
        if (current.active())
            alerts.setMinimum(itemId,storeId,java.math.BigDecimal.valueOf(input.minimumStockLevel()),actor.userId());
        else
            jdbc.update("UPDATE item SET reorder_level=:minimum WHERE id=:item",p);
        audit.record(actor.userId(),"LAB_ITEM_PROFILE_UPDATED","ITEM",itemId,null);
        return new ItemProfile(itemId,current.code(),current.name(),current.category(),input.description(),
                current.baseUnit(),input.receivingUnit().toUpperCase(java.util.Locale.ROOT),
                input.baseUnitsPerPackage(),input.minimumStockLevel(),input.storageRequirements(),current.active());
    }

    @PostMapping("/receipts")
    public LabReceiptService.Result receive(@RequestBody LabReceiptService.Command input,
                                            @AuthenticationPrincipal Actor actor) {
        requireStore(input.storeId(),actor,"LAB_STOCK_RECEIPT_CREATE");
        return receipts.confirm(input,actor.userId());
    }

    private Store requireStore(UUID id, Actor actor, String permission) {
        Store store = stores.findById(id).orElseThrow(() -> new NoSuchElementException("Store not found"));
        if (!store.active() || !store.type().equals("LAB") ||
                !authorization.hasPermission(actor, permission, ScopeRef.of(ScopeType.STORE, id)))
            throw new AccessDeniedException("Laboratory store access denied");
        return store;
    }

    public record LabStore(UUID id, String name, UUID facilityId) { }
    public record RequestItem(UUID id,String code,String name,String unit) { }
    @GetMapping("/request-items")
    public List<RequestItem> requestItems(@RequestParam UUID storeId,@RequestParam(defaultValue="") String q,
                                          @AuthenticationPrincipal Actor actor) {
        requireStore(storeId,actor,"LAB_STOCK_VIEW");
        return jdbc.query("""
                SELECT id,code,name,unit FROM item
                WHERE active AND regulatory_schedule<>'CONTROLLED'
                  AND (name ILIKE :q OR code ILIKE :q)
                ORDER BY name LIMIT 30
                """,new MapSqlParameterSource("q","%"+q.trim()+"%"),(rs,row) -> new RequestItem(
                (UUID)rs.getObject("id"),rs.getString("code"),rs.getString("name"),rs.getString("unit")));
    }
    @GetMapping("/admin/stores")
    public List<LabStore> adminStores(@AuthenticationPrincipal Actor actor) {
        if (!authorization.hasPermission(actor,"LAB_INVENTORY_REPORT"))
            throw new AccessDeniedException("Laboratory inventory reporting access denied");
        return stores.findAllActive().stream().filter(s -> s.type().equals("LAB") &&
                authorization.hasPermission(actor,"LAB_INVENTORY_REPORT",ScopeRef.of(ScopeType.STORE,s.id())))
                .map(s -> new LabStore(s.id(),s.name(),s.facilityId())).toList();
    }

    @GetMapping("/stock")
    public List<StockRow> stock(@RequestParam UUID storeId, @AuthenticationPrincipal Actor actor) {
        requireStore(storeId, actor, "LAB_STOCK_VIEW");
        return jdbc.query("""
                SELECT i.id item_id,i.code,i.name,i.classification,i.unit,
                       coalesce(a.minimum_quantity,i.reorder_level) reorder_level,
                       b.id batch_id,b.batch_number,b.expiry_date,b.status,coalesce(bal.quantity,0) quantity,
                       b.received_at
                FROM item i LEFT JOIN lab_item_profile p ON p.item_id=i.id
                LEFT JOIN pharmacy_stock_alert_setting a ON a.item_id=i.id AND a.store_id=:store
                LEFT JOIN stock_balance bal ON bal.item_id=i.id AND bal.store_id=:store
                LEFT JOIN stock_batch b ON b.id=bal.batch_id
                WHERE p.item_id IS NOT NULL OR bal.item_id IS NOT NULL
                ORDER BY i.name,b.expiry_date NULLS LAST,b.received_at
                """, new MapSqlParameterSource("store", storeId), (rs, row) -> new StockRow(
                (UUID) rs.getObject("item_id"), rs.getString("code"), rs.getString("name"),
                rs.getString("classification"), rs.getString("unit"), rs.getInt("reorder_level"),
                (UUID) rs.getObject("batch_id"), rs.getString("batch_number"),
                rs.getDate("expiry_date") == null ? null : rs.getDate("expiry_date").toLocalDate(),
                rs.getString("status"), rs.getDouble("quantity"),
                rs.getTimestamp("received_at") == null ? null : rs.getTimestamp("received_at").toInstant()));
    }

    @GetMapping("/alerts")
    public StockAlertService.Alerts alerts(@RequestParam UUID storeId,@AuthenticationPrincipal Actor actor) {
        requireStore(storeId,actor,"LAB_STOCK_VIEW");
        return alerts.alerts(List.of(storeId));
    }

    @GetMapping("/associations")
    public List<Association> associations(@RequestParam UUID storeId, @RequestParam UUID testId,
                                           @AuthenticationPrincipal Actor actor) {
        requireStore(storeId, actor, "LAB_STOCK_VIEW");
        return jdbc.query("""
                SELECT a.item_id,a.lab_test_id,t.name,a.default_quantity
                FROM lab_item_test a JOIN lab_test t ON t.id=a.lab_test_id
                WHERE a.lab_test_id=:test AND t.is_active
                ORDER BY t.name
                """, new MapSqlParameterSource("test", testId), (rs, row) -> new Association(
                (UUID) rs.getObject("item_id"), (UUID) rs.getObject("lab_test_id"),
                rs.getString("name"), rs.getObject("default_quantity") == null ? null : rs.getDouble("default_quantity")));
    }

    @PutMapping("/items/{itemId}/associations")
    @org.springframework.transaction.annotation.Transactional
    public List<Association> replaceAssociations(@PathVariable UUID itemId, @RequestParam UUID storeId,
            @RequestBody List<AssociationInput> input, @AuthenticationPrincipal Actor actor) {
        requireStore(storeId, actor, "LAB_ITEM_ASSOCIATE");
        if (input == null) throw new IllegalArgumentException("Associations are required");
        List<String> units=jdbc.query("SELECT i.unit FROM lab_item_profile p JOIN item i ON i.id=p.item_id WHERE p.item_id=:item",
                new MapSqlParameterSource("item",itemId),(rs,row) -> rs.getString(1));
        if (units.isEmpty()) throw new IllegalArgumentException("A registered laboratory item is required");
        jdbc.update("DELETE FROM lab_item_test WHERE item_id=:item", new MapSqlParameterSource("item", itemId));
        for (AssociationInput a : input) {
            if (a.testId()==null) throw new IllegalArgumentException("A laboratory test is required");
            if (a.defaultQuantity() != null) {
                if (!Double.isFinite(a.defaultQuantity()) || a.defaultQuantity() <= 0)
                    throw new IllegalArgumentException("Default quantity must be positive");
                DecimalQuantity.requireForUnit(a.defaultQuantity(),units.getFirst());
            }
            jdbc.update("""
                    INSERT INTO lab_item_test(item_id,lab_test_id,default_quantity,updated_by)
                    VALUES (:item,:test,:quantity,:actor)
                    """, new MapSqlParameterSource().addValue("item", itemId).addValue("test", a.testId())
                    .addValue("quantity", a.defaultQuantity()).addValue("actor", actor.userId()));
        }
        return jdbc.query("""
                SELECT a.item_id,a.lab_test_id,t.name,a.default_quantity FROM lab_item_test a
                JOIN lab_test t ON t.id=a.lab_test_id WHERE a.item_id=:item ORDER BY t.name
                """, new MapSqlParameterSource("item", itemId), (rs, row) -> new Association(
                (UUID) rs.getObject("item_id"), (UUID) rs.getObject("lab_test_id"), rs.getString("name"),
                rs.getObject("default_quantity") == null ? null : rs.getDouble("default_quantity")));
    }

    @GetMapping("/items/{itemId}/associations")
    public List<Association> itemAssociations(@PathVariable UUID itemId, @RequestParam UUID storeId,
                                               @AuthenticationPrincipal Actor actor) {
        requireStore(storeId,actor,"LAB_STOCK_VIEW");
        return jdbc.query("""
                SELECT a.item_id,a.lab_test_id,t.name,a.default_quantity FROM lab_item_test a
                JOIN lab_test t ON t.id=a.lab_test_id WHERE a.item_id=:item ORDER BY t.name
                """,new MapSqlParameterSource("item",itemId),(rs,row) -> new Association(
                (UUID)rs.getObject("item_id"),(UUID)rs.getObject("lab_test_id"),rs.getString("name"),
                rs.getObject("default_quantity")==null ? null : rs.getDouble("default_quantity")));
    }

    @PostMapping("/consumption")
    public LabConsumptionService.Result consume(@RequestBody LabConsumptionService.Command input,
                                                  @AuthenticationPrincipal Actor actor) {
        if (input==null || input.category()==null) throw new IllegalArgumentException("Consumption category is required");
        requireStore(input.storeId(), actor, input.category().equals("WASTAGE") ? "LAB_WASTAGE_RECORD" : "LAB_CONSUMPTION_RECORD");
        return consumption.confirm(input, actor.userId());
    }

    @GetMapping("/consumption")
    public List<HistoryRow> history(@RequestParam UUID storeId, @AuthenticationPrincipal Actor actor) {
        requireStore(storeId, actor, "LAB_STOCK_VIEW");
        return jdbc.query("""
                SELECT e.occurred_at,e.id event_id,e.category,l.item_name,l.item_code,l.batch_number,
                       l.quantity,l.unit,coalesce(l.lab_test_name,t.name) test_name,e.lab_order_id,e.actor_id,e.reason,l.note,
                       l.movement_id,l.remaining_quantity
                FROM lab_consumption_event e LEFT JOIN lab_consumption_line l ON l.event_id=e.id
                LEFT JOIN lab_test t ON t.id=l.lab_test_id
                WHERE e.store_id=:store ORDER BY e.occurred_at DESC
                """, new MapSqlParameterSource("store", storeId), (rs, row) -> new HistoryRow(
                rs.getTimestamp("occurred_at").toInstant(), (UUID) rs.getObject("event_id"),
                rs.getString("category"), rs.getString("item_name"), rs.getString("item_code"),
                rs.getString("batch_number"), rs.getObject("quantity") == null ? null : rs.getDouble("quantity"),
                rs.getString("unit"), rs.getString("test_name"), (UUID) rs.getObject("lab_order_id"),
                (UUID) rs.getObject("actor_id"), rs.getString("reason"), rs.getString("note"),
                (UUID) rs.getObject("movement_id"), rs.getObject("remaining_quantity") == null ? null : rs.getDouble("remaining_quantity")));
    }

    public record AttemptStatus(UUID eventId,String category) { }
    @GetMapping("/consumption/attempt")
    public AttemptStatus attempt(@RequestParam UUID storeId,@RequestParam UUID specimenId,
                                 @AuthenticationPrincipal Actor actor) {
        requireStore(storeId,actor,"LAB_STOCK_VIEW");
        return jdbc.query("""
                SELECT id,category FROM lab_consumption_event
                WHERE store_id=:store AND specimen_id=:specimen AND category IN ('TEST','NONE_USED')
                """,new MapSqlParameterSource().addValue("store",storeId).addValue("specimen",specimenId),
                (rs,row) -> new AttemptStatus((UUID)rs.getObject("id"),rs.getString("category")))
                .stream().findFirst().orElse(null);
    }

    @GetMapping("/admin/report")
    public LabInventoryReportService.Report report(@RequestParam UUID storeId,
                                                   @RequestParam LocalDate from, @RequestParam LocalDate to,
                                                   @AuthenticationPrincipal Actor actor) {
        requireStore(storeId,actor,"LAB_INVENTORY_REPORT");
        return reports.report(storeId,from,to);
    }

    @GetMapping(value="/admin/export",produces="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    public org.springframework.http.ResponseEntity<byte[]> export(@RequestParam UUID storeId,
            @RequestParam LocalDate from,@RequestParam LocalDate to,@AuthenticationPrincipal Actor actor) {
        requireStore(storeId,actor,"LAB_INVENTORY_EXPORT");
        byte[] bytes=LabInventoryXlsxWriter.write(reports.report(storeId,from,to));
        return org.springframework.http.ResponseEntity.ok()
                .header("Content-Disposition","attachment; filename=lab-inventory-"+from+"-"+to+".xlsx")
                .body(bytes);
    }
}
