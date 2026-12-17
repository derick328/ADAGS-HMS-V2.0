package com.adags.modules.finance;

import com.adags.modules.finance.api.FinancialExportController;
import com.adags.modules.finance.api.FinancialMonthController;
import com.adags.modules.finance.api.FinancialOverviewController;
import com.adags.modules.finance.api.HistoricalReconciliationController;
import com.adags.shared.authz.Actor;
import com.adags.support.IntegrationTestSupport;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class FinancialAccountingIntegrationTest extends IntegrationTestSupport {
    private static final UUID FACILITY=UUID.fromString("00000000-0000-0000-0000-000000000001");
    private static final ZoneId ZONE=ZoneId.of("Africa/Dar_es_Salaam");
    @Autowired NamedParameterJdbcTemplate jdbc;
    @Autowired FinancialOverviewController overview;
    @Autowired FinancialMonthController months;
    @Autowired FinancialExportController exports;
    @Autowired HistoricalReconciliationController reconciliation;

    @Test @Transactional
    void unassignedHistoricalExpenseNeedsAnExplicitAuditedFacilityDecision() {
        Actor admin=admin();
        UUID expense=UUID.randomUUID();
        jdbc.update("""
            INSERT INTO expense(id,title,category,amount_minor,expense_date,payment_method,paid_to,
                                created_by,financial_department,status)
            VALUES (:id,'Historical supplies','OTHER_OPERATIONAL',25000,CURRENT_DATE,
                    'CASH','Historical supplier',:actor,'GENERAL','DRAFT')
            """,new MapSqlParameterSource().addValue("id",expense).addValue("actor",admin.userId()));
        assertThat(reconciliation.list(null,"MISSING_FACILITY",50,0,admin))
            .extracting(HistoricalReconciliationController.Issue::id).contains(expense);
        var change=reconciliation.correctExpense(expense,
            new HistoricalReconciliationController.ExpenseCorrection(FACILITY,"LABORATORY",
                "Verified original supplier receipt"),admin);
        assertThat(change.previousFacilityId()).isNull();
        assertThat(change.correctedFacilityId()).isEqualTo(FACILITY);
        assertThat(change.previousDepartment()).isEqualTo("GENERAL");
        assertThat(reconciliation.history(expense,admin)).hasSize(1);
        assertThat(jdbc.queryForObject("SELECT facility_id FROM expense WHERE id=:id",
            new MapSqlParameterSource("id",expense),UUID.class)).isEqualTo(FACILITY);
    }

    @Test @Transactional
    void externalReceiptsAreAtomicIdempotentAndKeepUnknownCostsDistinctFromZero() throws Exception {
        Actor admin=admin();
        UUID pharmacy=UUID.randomUUID(),lab=UUID.randomUUID(),supplier=UUID.randomUUID();
        UUID medicine=UUID.randomUUID(),reagent=UUID.randomUUID();
        jdbc.update("INSERT INTO supplier(id,code,name) VALUES (:id,:code,'Test supplier')",
            new MapSqlParameterSource().addValue("id",supplier).addValue("code","FIN-"+supplier));
        store(pharmacy,"MAIN_PHARMACY");store(lab,"LAB");
        item(medicine,"Medicine",admin);item(reagent,"Typhoid antigen",admin);
        UUID pharmaReceipt=receipt(pharmacy,supplier,"PHARMACY",admin);
        UUID labReceipt=receipt(lab,supplier,"SUPPLIER",admin);
        UUID transfer=receipt(lab,supplier,"OTHER",admin);
        UUID pharmaLine=line(pharmaReceipt,medicine,"PACK",10,20,null);
        line(labReceipt,reagent,"TEST",1,50,2000L);
        line(transfer,reagent,"TEST",1,50,2000L);
        var rows=jdbc.query("SELECT department,costing_status,cost_minor FROM financial_procurement ORDER BY department",
            new MapSqlParameterSource(),(rs,n)->new Object[]{rs.getString(1),rs.getString(2),rs.getObject(3,Long.class)});
        assertThat(rows).hasSize(2);
        assertThat(rows.get(0)[0]).isEqualTo("LABORATORY");
        assertThat(rows.get(0)[2]).isEqualTo(100000L);
        assertThat(rows.get(1)[1]).isEqualTo("PENDING_COST");
        assertThat(rows.get(1)[2]).isNull();
        assertThat(jdbc.queryForObject("SELECT accepted_base_quantity FROM stock_receipt_line WHERE id=:id",
            new MapSqlParameterSource("id",pharmaLine),Integer.class)).isEqualTo(200);
        UUID procurement=jdbc.queryForObject("SELECT id FROM financial_procurement WHERE receipt_line_id=:line",
            new MapSqlParameterSource("line",pharmaLine),UUID.class);
        var corrected=overview.correctCost(procurement,new FinancialOverviewController.CostCorrection(15000,"Supplier invoice received"),admin);
        assertThat(corrected.totalCostMinor()).isEqualTo(300000);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM financial_procurement WHERE receipt_line_id=:line",
            new MapSqlParameterSource("line",pharmaLine),Long.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM financial_procurement_cost_change WHERE procurement_id=:id",
            new MapSqlParameterSource("id",procurement),Long.class)).isEqualTo(1);
        jdbc.update("UPDATE stock_receipt_line SET accepted_cost_minor=400000 WHERE id=:id",
            new MapSqlParameterSource("id",pharmaLine));
        assertThat(jdbc.queryForObject("SELECT cost_minor FROM financial_procurement WHERE id=:id",
            new MapSqlParameterSource("id",procurement),Long.class)).isEqualTo(300000);
        var report=overview.read(FACILITY,LocalDate.now(ZONE),LocalDate.now(ZONE),admin);
        assertThat(report.expensesMinor()).isEqualTo(400000);
        assertThat(report.pendingCostReceipts()).isZero();
        var csv=exports.export(FACILITY,LocalDate.now(ZONE),LocalDate.now(ZONE),"PHARMACY_PROCUREMENT","csv",null,admin).getBody();
        assertThat(new String(csv,StandardCharsets.UTF_8)).contains("300000","TZS");
        var xlsx=exports.export(FACILITY,LocalDate.now(ZONE),LocalDate.now(ZONE),"LABORATORY_PROCUREMENT","xlsx",null,admin).getBody();
        assertThat(xlsx).isNotEmpty();
    }

    @Test @Transactional
    void previousMonthCanBeReviewedButCannotCloseWithoutTaxAndReconciliation() {
        Actor admin=admin();
        LocalDate previous=LocalDate.now(ZONE).withDayOfMonth(1).minusMonths(1);
        var review=months.review(previous,new FinancialMonthController.ReviewRequest(FACILITY,"Reviewed outstanding issues"),admin);
        assertThat(review.report().status()).isEqualTo("PENDING_REVIEW");
        assertThat(review.report().taxStatus()).isEqualTo("PENDING_CALCULATION");
        assertThat(months.reviewHistory(FACILITY,previous,admin)).hasSize(1);
        assertThatThrownBy(()->months.close(previous,new FinancialMonthController.ReviewRequest(FACILITY,"Close"),admin))
            .isInstanceOf(IllegalStateException.class).hasMessageContaining("blocked");
        assertThatThrownBy(()->months.review(LocalDate.now(ZONE).withDayOfMonth(1),
            new FinancialMonthController.ReviewRequest(FACILITY,"Current month"),admin))
            .isInstanceOf(IllegalStateException.class);
    }

    private Actor admin() {
        UUID id=jdbc.queryForObject("SELECT id FROM app_user WHERE username='admin'",new MapSqlParameterSource(),UUID.class);
        return new Actor(id);
    }
    private void store(UUID id,String type) {
        jdbc.update("INSERT INTO store(id,name,type,facility_id) VALUES (:id,:name,:type,:facility)",
            new MapSqlParameterSource().addValue("id",id).addValue("name","Finance "+type+id)
                .addValue("type",type).addValue("facility",FACILITY));
    }
    private void item(UUID id,String name,Actor admin) {
        jdbc.update("""
            INSERT INTO item(id,code,name,classification,form,unit,created_by)
            VALUES (:id,:code,:name,'MEDICINE','TABLET','PILL',:actor)
            """,new MapSqlParameterSource().addValue("id",id).addValue("code","FIN-"+id)
                .addValue("name",name).addValue("actor",admin.userId()));
    }
    private UUID receipt(UUID store,UUID supplier,String source,Actor admin) {
        UUID id=UUID.randomUUID();
        jdbc.update("""
            INSERT INTO stock_receipt(id,facility_id,store_id,supplier_id,receipt_number,invoice_number,
              delivery_note_number,invoice_date,delivery_date,idempotency_key,request_fingerprint,
              received_by,stock_source,source_name)
            VALUES (:id,:facility,:store,:supplier,:number,'INV','DEL',CURRENT_DATE,CURRENT_DATE,
              :key,'test',:actor,:source,'Supplier')
            """,new MapSqlParameterSource().addValue("id",id).addValue("facility",FACILITY)
                .addValue("store",store).addValue("supplier",supplier).addValue("number","FIN-"+id)
                .addValue("key",id.toString()).addValue("actor",admin.userId()).addValue("source",source));
        return id;
    }
    private UUID line(UUID receipt,UUID item,String unit,int factor,int quantity,Long unitCost) {
        UUID id=UUID.randomUUID();Long total=unitCost==null?null:unitCost*quantity;
        jdbc.update("""
            INSERT INTO stock_receipt_line(id,receipt_id,line_number,item_id,purchase_unit,
              quantity_in_base_units,received_quantity,accepted_quantity,rejected_quantity,missing_quantity,
              accepted_base_quantity,rejected_base_quantity,batch_number,expiry_date,
              unit_purchase_cost_minor,received_cost_minor,accepted_cost_minor)
            VALUES (:id,:receipt,1,:item,:unit,:factor,:quantity,:quantity,0,0,:base,0,
              :batch,CURRENT_DATE+365,:unitCost,:total,:total)
            """,new MapSqlParameterSource().addValue("id",id).addValue("receipt",receipt).addValue("item",item)
                .addValue("unit",unit).addValue("factor",factor).addValue("quantity",quantity)
                .addValue("base",factor*quantity).addValue("batch","FIN-"+id)
                .addValue("unitCost",unitCost).addValue("total",total));
        return id;
    }
}
