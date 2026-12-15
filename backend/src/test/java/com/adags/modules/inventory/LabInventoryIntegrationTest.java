package com.adags.modules.inventory;

import com.adags.modules.inventory.application.*;
import com.adags.modules.inventory.domain.InsufficientStockException;
import com.adags.support.IntegrationTestSupport;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class LabInventoryIntegrationTest extends IntegrationTestSupport {
    private static final UUID FACILITY=UUID.fromString("00000000-0000-0000-0000-000000000001");
    @Autowired private NamedParameterJdbcTemplate jdbc;
    @Autowired private CreateItemService createItems;
    @Autowired private ActivateItemService activateItems;
    @Autowired private LabReceiptService receipts;
    @Autowired private LabConsumptionService consumption;

    @Test @Transactional
    void receiptAndTwoConsumptionEventsUseOneLedgerAndIdempotentRetries() {
        UUID actor=admin(); UUID store=labStore(); UUID item=item(actor,"TEST","TEST",1);
        receipts.confirm(new LabReceiptService.Command("receipt-"+UUID.randomUUID(),store,"DONATION","Partner",
                null,"DN-1",LocalDate.now(),null,
                List.of(new LabReceiptService.Line(item,50,"TEST","LOT-1",null,null,null))),actor);
        UUID batch=batch(item,store);
        assertThat(balance(item,batch,store)).isEqualTo(50);
        String firstKey="usage-"+UUID.randomUUID();
        var first=new LabConsumptionService.Command(firstKey,store,null,null,"GENERAL","Quality control",
                List.of(new LabConsumptionService.Line(item,batch,1,null)));
        consumption.confirm(first,actor);
        assertThat(balance(item,batch,store)).isEqualTo(49);
        consumption.confirm(first,actor);
        assertThat(balance(item,batch,store)).isEqualTo(49);
        consumption.confirm(new LabConsumptionService.Command("usage-"+UUID.randomUUID(),store,null,null,"GENERAL",
                "Calibration",List.of(new LabConsumptionService.Line(item,batch,2,null))),actor);
        assertThat(balance(item,batch,store)).isEqualTo(47);
        assertThatThrownBy(() -> consumption.confirm(new LabConsumptionService.Command("usage-"+UUID.randomUUID(),
                store,null,null,"GENERAL","Calibration",List.of(new LabConsumptionService.Line(item,batch,48,null))),actor))
                .isInstanceOf(InsufficientStockException.class);
    }

    @Test @Transactional
    void twoKitsConvertToOneHundredTestUnits() {
        UUID actor=admin(); UUID store=labStore(); UUID item=item(actor,"TEST","KIT",50);
        receipts.confirm(new LabReceiptService.Command("receipt-"+UUID.randomUUID(),store,"DONATION","Partner",
                null,"DN-2",LocalDate.now(),null,
                List.of(new LabReceiptService.Line(item,2,"KIT","LOT-2",LocalDate.now().plusYears(1),null,null))),actor);
        assertThat(balance(item,batch(item,store),store)).isEqualTo(100);
    }

    private UUID admin() {
        return jdbc.queryForObject("SELECT id FROM app_user WHERE username='admin' LIMIT 1",
                new MapSqlParameterSource(),UUID.class);
    }
    private UUID labStore() {
        return jdbc.queryForObject("""
                INSERT INTO store(name,type,facility_id) VALUES ('Laboratory test store','LAB',:facility)
                RETURNING id
                """,new MapSqlParameterSource("facility",FACILITY),UUID.class);
    }
    private UUID item(UUID actor,String baseUnit,String receivingUnit,int factor) {
        var created=createItems.create(new CreateItemCommand("LAB-"+UUID.randomUUID(),"Lab test supply","REAGENTS",
                "LABORATORY_SUPPLY",null,baseUnit,1,actor));
        jdbc.update("INSERT INTO lab_item_profile(item_id,receiving_unit,base_units_per_package,updated_by) VALUES (:item,:unit,:factor,:actor)",
                new MapSqlParameterSource().addValue("item",created.id()).addValue("unit",receivingUnit)
                        .addValue("factor",factor).addValue("actor",actor));
        activateItems.activate(created.id());
        return created.id();
    }
    private UUID batch(UUID item,UUID store) {
        return jdbc.queryForObject("SELECT batch_id FROM stock_balance WHERE item_id=:item AND store_id=:store",
                new MapSqlParameterSource().addValue("item",item).addValue("store",store),UUID.class);
    }
    private double balance(UUID item,UUID batch,UUID store) {
        return jdbc.queryForObject("SELECT quantity FROM stock_balance WHERE item_id=:item AND batch_id=:batch AND store_id=:store",
                new MapSqlParameterSource().addValue("item",item).addValue("batch",batch).addValue("store",store),Double.class);
    }
}
