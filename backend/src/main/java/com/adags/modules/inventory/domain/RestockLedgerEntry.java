package com.adags.modules.inventory.domain;

import java.time.Instant;
import java.util.UUID;

// 18-admin.md §8 "Medication & pharmacy": the admin's medication-and-pharmacy
// expense screen shows every pharmacist restock as a spend row without the
// admin re-entering anything the pharmacist already captured on the receive
// form. This is a joined read model over stock_batch + stock_movement(RECEIPT)
// + item + supplier + app_user — never a materialised table, so a corrected
// pharmacy receipt never leaves a stale expense figure behind.
//
// totalCostMinor is the exact receipt value. For sealed packages the purchase
// price is stored per package, even when no whole-minor-unit base cost exists.
public record RestockLedgerEntry(
        UUID batchId,
        UUID itemId,
        String itemName,
        String batchNumber,
        double receivedQuantity,
        Long unitCostAmountMinor,
        Long sealedPackageCostMinor,
        String purchaseUnit,
        Long totalCostMinor,
        String currencyCode,
        UUID supplierId,
        String supplierName,
        String deliveryNoteRef,
        Instant receivedAt,
        UUID receivedById,
        String receivedByName
) {
}
