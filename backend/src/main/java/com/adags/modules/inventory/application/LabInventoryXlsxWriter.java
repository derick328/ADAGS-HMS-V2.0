package com.adags.modules.inventory.application;

import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;

import java.io.ByteArrayOutputStream;
import java.io.IOException;

/** Uses the repository's existing Apache POI dependency for a typed Excel report. */
public final class LabInventoryXlsxWriter {
    private LabInventoryXlsxWriter() { }

    public static byte[] write(LabInventoryReportService.Report report) {
        try (XSSFWorkbook workbook=new XSSFWorkbook(); ByteArrayOutputStream output=new ByteArrayOutputStream()) {
            Sheet consumption=workbook.createSheet("Consumption");
            header(consumption,"Date and time","Item","Batch","Quantity","Unit","Category","Test",
                    "Technician","Order reference","Reason or notes","Estimated cost (TZS minor units)");
            int row=1;
            for (var r:report.consumption()) {
                Row cells=consumption.createRow(row++);
                string(cells,0,r.occurredAt()); string(cells,1,r.itemName()); string(cells,2,r.batchNumber());
                cells.createCell(3).setCellValue(r.quantity()); string(cells,4,r.unit()); string(cells,5,r.category());
                string(cells,6,r.testName()); string(cells,7,r.technician()); string(cells,8,r.orderReference());
                string(cells,9,r.reason()); cost(cells,10,r.estimatedCostMinor());
            }
            Sheet receipts=workbook.createSheet("Receipts");
            header(receipts,"Received at","Receipt number","Source","Item","Batch","Base quantity",
                    "Unit","Accepted cost (TZS minor units)");
            row=1;
            for (var r:report.receipts()) {
                Row cells=receipts.createRow(row++);
                string(cells,0,r.receivedAt()); string(cells,1,r.receiptNumber()); string(cells,2,r.source());
                string(cells,3,r.itemName()); string(cells,4,r.batchNumber()); cells.createCell(5).setCellValue(r.quantity());
                string(cells,6,r.unit()); cost(cells,7,r.costMinor());
            }
            Sheet coverage=workbook.createSheet("Test coverage");
            header(coverage,"Laboratory test","Consumption recorded","Explicitly no items used","Consumption unrecorded");
            row=1;
            for (var r:report.testCoverage()) {
                Row cells=coverage.createRow(row++);
                string(cells,0,r.testName()); cells.createCell(1).setCellValue(r.recorded());
                cells.createCell(2).setCellValue(r.noneUsed()); cells.createCell(3).setCellValue(r.unrecorded());
            }
            Sheet discrepancies=workbook.createSheet("Discrepancies");
            header(discrepancies,"Received at","Request ID","Issued quantity","Physically received","Discrepancy note");
            row=1;
            for (var r:report.discrepancies()) {
                Row cells=discrepancies.createRow(row++);
                string(cells,0,r.receivedAt()); string(cells,1,r.requestId());
                cells.createCell(2).setCellValue(r.releasedQuantity());
                cells.createCell(3).setCellValue(r.receivedQuantity());
                string(cells,4,r.note());
            }
            Sheet requests=workbook.createSheet("Stock requests");
            header(requests,"Requested at","Request ID","Item","Requested","Issued","Received","Status");
            row=1;
            for (var r:report.requests()) {
                Row cells=requests.createRow(row++);
                string(cells,0,r.requestedAt()); string(cells,1,r.requestId()); string(cells,2,r.itemName());
                cells.createCell(3).setCellValue(r.requestedQuantity());
                cells.createCell(4).setCellValue(r.issuedQuantity());
                cells.createCell(5).setCellValue(r.receivedQuantity()); string(cells,6,r.status());
            }
            Sheet adjustments=workbook.createSheet("Adjustments");
            header(adjustments,"Requested at","Item","Batch","Type","Quantity change","Reason","Status");
            row=1;
            for (var r:report.adjustmentRows()) {
                Row cells=adjustments.createRow(row++);
                string(cells,0,r.requestedAt()); string(cells,1,r.itemName()); string(cells,2,r.batchNumber());
                string(cells,3,r.type()); cells.createCell(4).setCellValue(r.quantityDelta());
                string(cells,5,r.reason()); string(cells,6,r.status());
            }
            workbook.write(output);
            return output.toByteArray();
        } catch (IOException ex) { throw new IllegalStateException("Could not build laboratory spreadsheet",ex); }
    }

    private static void header(Sheet sheet,String... labels) {
        Row row=sheet.createRow(0);
        for(int i=0;i<labels.length;i++) string(row,i,labels[i]);
        sheet.createFreezePane(0,1);
    }
    private static void string(Row row,int column,String value) {
        row.createCell(column).setCellValue(value==null?"":value);
    }
    private static void cost(Row row,int column,Long value) {
        if(value==null) string(row,column,"Unknown");
        else row.createCell(column).setCellValue(value);
    }
}
