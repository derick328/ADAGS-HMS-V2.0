package com.adags.modules.pharmacy.domain;

import com.adags.shared.kernel.BatchAvailability;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

// 12-pharmacist.md §5.3: "The system proposes batches in first-expiry-
// first-out order and fills the quantity automatically" — a pure function
// over the (already expiry-ordered) batches InventoryFacade.findFefoBatches
// returns, no I/O. Greedy fill: take everything from the earliest-expiring
// batch before touching the next.
public final class FefoAllocator {

    private FefoAllocator() {
    }

    public static List<BatchAllocation> allocate(UUID itemId, List<BatchAvailability> batchesByExpiry, double quantity) {
        if (quantity <= 0) {
            throw new IllegalArgumentException("quantity must be > 0.");
        }
        List<BatchAllocation> result = new ArrayList<>();
        double remaining = quantity;
        for (BatchAvailability batch : batchesByExpiry) {
            if (remaining <= 0) {
                break;
            }
            double take = Math.min(remaining, batch.quantityAvailable());
            if (take > 0) {
                result.add(new BatchAllocation(batch.batchId(), take));
                remaining = com.adags.shared.kernel.DecimalQuantity.subtract(remaining, take);
            }
        }
        if (remaining > 0) {
            throw new InsufficientBatchStockException(itemId, quantity, quantity - remaining);
        }
        return result;
    }

    /** FEFO allocation that takes intact packages from each batch. */
    public static List<BatchAllocation> allocateFullPacks(UUID itemId, List<BatchAvailability> batchesByExpiry,
                                                           double quantity, double packSize) {
        return allocateFullPacks(itemId, batchesByExpiry, quantity, packSize, java.util.Map.of());
    }

    /** Cost tranches from one receipt share a physical package boundary. */
    public static List<BatchAllocation> allocateFullPacks(UUID itemId, List<BatchAvailability> batchesByExpiry,
                                                           double quantity, double packSize,
                                                           java.util.Map<UUID, UUID> groupByBatch) {
        if (quantity <= 0 || !com.adags.shared.kernel.DecimalQuantity.multiple(quantity, packSize))
            throw new IllegalArgumentException("Requested supply must be a whole number of packs");
        List<BatchAllocation> result = new ArrayList<>();
        double remaining = quantity;
        java.util.Map<UUID, List<BatchAvailability>> groups = new java.util.LinkedHashMap<>();
        for (BatchAvailability batch : batchesByExpiry) {
            groups.computeIfAbsent(groupByBatch.getOrDefault(batch.batchId(), batch.batchId()),
                    ignored -> new ArrayList<>()).add(batch);
        }
        for (List<BatchAvailability> group : groups.values()) {
            if (remaining <= 0) break;
            double available = group.stream().mapToDouble(BatchAvailability::quantityAvailable).sum();
            double fullPacks = java.math.BigDecimal.valueOf(available)
                    .divideToIntegralValue(java.math.BigDecimal.valueOf(packSize)).doubleValue();
            double take = Math.min(remaining, com.adags.shared.kernel.DecimalQuantity.multiply(fullPacks, packSize));
            if (take > 0) {
                double groupRemainder = take;
                for (BatchAvailability batch : group) {
                    if (groupRemainder <= 0) break;
                    double batchTake = Math.min(groupRemainder, batch.quantityAvailable());
                    if (batchTake > 0) {
                        result.add(new BatchAllocation(batch.batchId(), batchTake));
                        groupRemainder = com.adags.shared.kernel.DecimalQuantity.subtract(groupRemainder, batchTake);
                    }
                }
                remaining = com.adags.shared.kernel.DecimalQuantity.subtract(remaining, take);
            }
        }
        if (remaining > 0) throw new InsufficientBatchStockException(itemId, quantity, quantity - remaining);
        return result;
    }
}
