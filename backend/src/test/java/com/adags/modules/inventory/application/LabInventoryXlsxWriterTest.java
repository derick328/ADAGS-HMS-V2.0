package com.adags.modules.inventory.application;

import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class LabInventoryXlsxWriterTest {
    @Test
    void exportsNumericQuantitiesAndLabelsUnknownCosts() throws Exception {
        var report=new LabInventoryReportService.Report(
                List.of(new LabInventoryReportService.ConsumptionRow("2026-12-15","Antigen","LOT-1",1,
                        "TEST","TEST","Typhoid","tech","order",null,null)),
                List.of(new LabInventoryReportService.ReceiptRow("2026-12-15","R-1","DONATION","Antigen",
                        "LOT-1",50,"TEST",null)),
                List.of(new LabInventoryReportService.TestCoverage("Typhoid",1,0,2)),List.of(),List.of(),List.of(),0,0,null,false);
        try (var book=new XSSFWorkbook(new ByteArrayInputStream(LabInventoryXlsxWriter.write(report)))) {
            assertThat(book.getSheet("Consumption").getRow(0).getCell(10).getStringCellValue())
                    .isEqualTo("Estimated cost (TZS minor units)");
            assertThat(book.getSheet("Consumption").getRow(1).getCell(3).getNumericCellValue()).isEqualTo(1);
            assertThat(book.getSheet("Consumption").getRow(1).getCell(10).getStringCellValue()).isEqualTo("Unknown");
            assertThat(book.getSheet("Receipts").getRow(1).getCell(7).getStringCellValue()).isEqualTo("Unknown");
            assertThat(book.getSheet("Test coverage").getRow(1).getCell(3).getNumericCellValue()).isEqualTo(2);
        }
    }
}
