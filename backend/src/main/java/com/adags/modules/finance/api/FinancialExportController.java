package com.adags.modules.finance.api;

import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuthorizationService;
import com.adags.shared.authz.ScopeRef;
import com.adags.shared.authz.ScopeType;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;

@RestController
@RequestMapping("/api/finance/exports")
public class FinancialExportController {
    private static final Set<String> TYPES=Set.of("DEPARTMENT_REVENUE","DEPARTMENT_EXPENSE",
        "PHARMACY_PROCUREMENT","LABORATORY_PROCUREMENT","GENERAL_EXPENSE","PROFIT_LOSS","MONTHLY_REPORTS");
    private static final Set<String> DEPARTMENTS=Set.of("PHARMACY","LABORATORY","SURGERY_PROCEDURES",
        "WARDS","CONSULTATION_CLINICS","GENERAL");
    private final NamedParameterJdbcTemplate jdbc;
    private final AuthorizationService authorization;
    private final FinancialOverviewController overview;
    private final FinancialMonthController months;

    public FinancialExportController(NamedParameterJdbcTemplate jdbc,AuthorizationService authorization,
                                     FinancialOverviewController overview,FinancialMonthController months) {
        this.jdbc=jdbc;this.authorization=authorization;this.overview=overview;this.months=months;
    }

    @GetMapping
    public ResponseEntity<byte[]> export(@RequestParam UUID facilityId,
          @RequestParam @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate from,
          @RequestParam @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate to,
          @RequestParam String type,@RequestParam(defaultValue="csv") String format,
          @RequestParam(required=false) String department,
          @AuthenticationPrincipal Actor actor) throws IOException {
        if (!authorization.hasPermission(actor,"FINANCIAL_REPORT_READ",ScopeRef.of(ScopeType.FACILITY,facilityId)))
            throw new AccessDeniedException("Missing permission: FINANCIAL_REPORT_READ");
        if (!TYPES.contains(type) || !Set.of("csv","xlsx").contains(format) ||
            department!=null && !DEPARTMENTS.contains(department) ||
            to.isBefore(from) || from.plusYears(10).isBefore(to))
            throw new IllegalArgumentException("Invalid financial export filter");
        var params=new MapSqlParameterSource().addValue("facility",facilityId).addValue("from",from)
            .addValue("to",to).addValue("department",department);
        List<List<Object>> rows=new ArrayList<>();
        rows.add(List.of("ADAGS HMS V2.0","Accounting & Finance"));
        rows.add(List.of("Report",type.replace('_',' ')));
        rows.add(List.of("Facility",facilityId.toString()));
        rows.add(List.of("Period",from.toString(),to.toString()));
        rows.add(List.of("Department",department==null?"All":department));
        rows.add(List.of("Currency","TZS"));
        long total=0;
        if (type.equals("PROFIT_LOSS")) {
            var summary=overview.read(facilityId,from,to,actor);
            var selected=department==null?null:summary.departments().stream()
                .filter(line->line.department().equals(department)).findFirst().orElse(null);
            long collected=department==null?summary.collectedMinor():
                selected==null?0:selected.collectedMinor();
            long expenses=department==null?summary.expensesMinor():
                department.equals("GENERAL")?summary.generalExpensesMinor():selected==null?0:selected.expensesMinor();
            rows.add(List.of("Line","Amount TZS"));
            rows.add(List.of("Collected revenue",collected));
            for (var line:summary.departments()) if (department==null || line.department().equals(department))
                rows.add(List.of(line.department()+" expenditure",line.expensesMinor()));
            if (department==null || department.equals("GENERAL"))
                rows.add(List.of("General Hospital Expenses",summary.generalExpensesMinor()));
            rows.add(List.of("Total expenditure",expenses));
            rows.add(List.of("Provisional profit before tax",collected-expenses));
            rows.add(List.of("Income tax","Pending Tax Calculation"));
            rows.add(List.of("Finalized net profit","Pending financial closing"));
        } else if (type.equals("MONTHLY_REPORTS")) {
            rows.add(List.of("Month","Collected revenue TZS","Expenditure TZS","Provisional balance TZS","Tax","Status"));
            LocalDate month=from.withDayOfMonth(1);
            long revenueTotal=0,expenseTotal=0;
            while (!month.isAfter(to.withDayOfMonth(1)) && !month.isAfter(LocalDate.now(ZoneId.of("Africa/Dar_es_Salaam")))) {
                var report=months.detail(facilityId,month,actor);
                long monthCollected=report.collectedRevenueMinor(),monthExpense=report.expenditureMinor();
                if (department!=null) {
                    LocalDate end=month.plusMonths(1).minusDays(1);
                    LocalDate today=LocalDate.now(ZoneId.of("Africa/Dar_es_Salaam"));
                    var filtered=overview.read(facilityId,month,end.isAfter(today)?today:end,actor);
                    var line=filtered.departments().stream().filter(d->d.department().equals(department))
                        .findFirst().orElse(null);
                    monthCollected=line==null?0:line.collectedMinor();
                    monthExpense=department.equals("GENERAL")?filtered.generalExpensesMinor():
                        line==null?0:line.expensesMinor();
                }
                rows.add(List.of(month.toString(),monthCollected,monthExpense,
                    monthCollected-monthExpense,"Pending Tax Calculation",report.status()));
                revenueTotal=Math.addExact(revenueTotal,monthCollected);
                expenseTotal=Math.addExact(expenseTotal,monthExpense);
                month=month.plusMonths(1);
            }
            rows.add(List.of("Total",revenueTotal,expenseTotal,Math.subtractExact(revenueTotal,expenseTotal),
                "Pending Tax Calculation","Provisional"));
        } else if (type.equals("DEPARTMENT_REVENUE")) {
            rows.add(List.of("Date","Invoice","Service","Department","Collected TZS"));
            var lines=jdbc.query("""
                SELECT (fc.occurred_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date AS receipt_date,
                       i.invoice_number,s.name,coalesce(l.financial_department,'UNCLASSIFIED') department,
                       fc.signed_amount_minor amount
                FROM financial_collection_event fc
                JOIN invoice_line l ON l.id=fc.invoice_line_id JOIN invoice i ON i.id=l.invoice_id
                JOIN service_item s ON s.id=l.service_item_id
                WHERE i.facility_id=:facility AND i.state<>'VOID'
                  AND (fc.occurred_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date BETWEEN :from AND :to
                  AND (CAST(:department AS text) IS NULL OR l.financial_department=:department)
                ORDER BY fc.occurred_at,fc.id
                """,params,(rs,n)->List.<Object>of(rs.getDate(1).toString(),rs.getString(2),rs.getString(3),
                    rs.getString(4),rs.getLong(5)));
            rows.addAll(lines);for (var line:lines) total+=(long)line.get(4);
            rows.add(List.of("Total collected",total));
        } else if (type.equals("DEPARTMENT_EXPENSE") || type.equals("GENERAL_EXPENSE") ||
                   type.equals("PHARMACY_PROCUREMENT") || type.equals("LABORATORY_PROCUREMENT")) {
            rows.add(List.of("Date","Reference","Item or expense","Department","Source","Amount TZS"));
            boolean procurementOnly=type.endsWith("PROCUREMENT");
            boolean generalOnly=type.equals("GENERAL_EXPENSE");
            String forcedDepartment=type.equals("PHARMACY_PROCUREMENT")?"PHARMACY":
                type.equals("LABORATORY_PROCUREMENT")?"LABORATORY":generalOnly?"GENERAL":department;
            params.addValue("forcedDepartment",forcedDepartment);
            if (!generalOnly) {
                var procurement=jdbc.query("""
                    SELECT (r.confirmed_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date AS receipt_date,
                           r.receipt_number,it.name,fp.department,fp.cost_minor
                    FROM financial_procurement fp JOIN stock_receipt_line l ON l.id=fp.receipt_line_id
                    JOIN stock_receipt r ON r.id=l.receipt_id JOIN item it ON it.id=l.item_id
                    WHERE r.facility_id=:facility AND fp.cost_minor IS NOT NULL
                      AND (r.confirmed_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date BETWEEN :from AND :to
                      AND (CAST(:forcedDepartment AS text) IS NULL OR fp.department=:forcedDepartment)
                    ORDER BY r.confirmed_at,l.line_number
                    """,params,(rs,n)->List.<Object>of(rs.getDate(1).toString(),rs.getString(2),rs.getString(3),
                        rs.getString(4),"PROCUREMENT",rs.getLong(5)));
                rows.addAll(procurement);for (var line:procurement) total+=(long)line.get(5);
            }
            if (!procurementOnly) {
                var manual=jdbc.query("""
                    SELECT expense_date,coalesce(receipt_number,''),title,financial_department,amount_minor
                    FROM expense WHERE facility_id=:facility AND status='APPROVED'
                      AND expense_date BETWEEN :from AND :to
                      AND (CAST(:forcedDepartment AS text) IS NULL OR financial_department=:forcedDepartment)
                    ORDER BY expense_date,id
                    """,params,(rs,n)->List.<Object>of(rs.getDate(1).toString(),rs.getString(2),rs.getString(3),
                        rs.getString(4),"MANUAL_EXPENSE",rs.getLong(5)));
                rows.addAll(manual);for (var line:manual) total+=(long)line.get(5);
            }
            rows.add(List.of("Total expenditure",total));
        }
        byte[] bytes=format.equals("csv")?csv(rows):xlsx(rows);
        String name="adags-finance-"+type.toLowerCase()+"-"+from+"-"+to+"."+format;
        return ResponseEntity.ok().header(HttpHeaders.CONTENT_DISPOSITION,"attachment; filename=\""+name+"\"")
            .contentType(MediaType.parseMediaType(format.equals("csv")?"text/csv":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
            .body(bytes);
    }

    private static byte[] csv(List<List<Object>> rows) {
        StringBuilder out=new StringBuilder("\uFEFF");
        for (var row:rows) {
            for (int i=0;i<row.size();i++) {
                if (i>0) out.append(',');
                String value=String.valueOf(row.get(i));
                if (!(row.get(i) instanceof Number) && !value.isEmpty() &&
                    "=+-@".indexOf(value.charAt(0))>=0) value="'"+value;
                out.append('"').append(value.replace("\"","\"\"")).append('"');
            }
            out.append("\r\n");
        }
        return out.toString().getBytes(StandardCharsets.UTF_8);
    }
    private static byte[] xlsx(List<List<Object>> rows) throws IOException {
        try(var workbook=new XSSFWorkbook();var out=new ByteArrayOutputStream()) {
            Sheet sheet=workbook.createSheet("Finance report");
            for (int i=0;i<rows.size();i++) {
                Row row=sheet.createRow(i);List<Object> values=rows.get(i);
                for (int j=0;j<values.size();j++) {
                    var cell=row.createCell(j);Object value=values.get(j);
                    if (value instanceof Number n) cell.setCellValue(n.doubleValue());
                    else cell.setCellValue(String.valueOf(value));
                }
            }
            workbook.write(out);return out.toByteArray();
        }
    }
}
