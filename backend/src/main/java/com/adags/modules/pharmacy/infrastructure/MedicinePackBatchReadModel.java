package com.adags.modules.pharmacy.infrastructure;

import com.adags.modules.pharmacy.domain.BatchAllocation;
import com.adags.modules.pharmacy.domain.FefoAllocator;
import com.adags.shared.kernel.BatchAvailability;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/** A known purchase package must match the pack promised on the prescription. */
@Repository
public class MedicinePackBatchReadModel {
    private final NamedParameterJdbcTemplate jdbc;

    public MedicinePackBatchReadModel(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public List<BatchAvailability> eligible(List<BatchAvailability> batches, UUID packagingId) {
        if (packagingId == null || batches.isEmpty()) return batches;
        Set<UUID> allowed = Set.copyOf(jdbc.query("""
                SELECT b.id FROM stock_batch b LEFT JOIN stock_receipt_line l ON l.id=b.receipt_line_id
                WHERE b.id IN (:ids) AND (l.packaging_id IS NULL OR l.packaging_id=:packaging)
                """, new MapSqlParameterSource().addValue("ids", batches.stream().map(BatchAvailability::batchId).toList())
                .addValue("packaging", packagingId), (rs, row) -> (UUID) rs.getObject(1)));
        return batches.stream().filter(batch -> allowed.contains(batch.batchId())).toList();
    }

    public void assertEligible(Set<UUID> batchIds, UUID packagingId) {
        if (packagingId == null || batchIds.isEmpty()) return;
        Integer mismatches = jdbc.queryForObject("""
                SELECT count(*) FROM stock_batch b JOIN stock_receipt_line l ON l.id=b.receipt_line_id
                WHERE b.id IN (:ids) AND l.packaging_id IS NOT NULL AND l.packaging_id<>:packaging
                """, new MapSqlParameterSource().addValue("ids", batchIds).addValue("packaging", packagingId), Integer.class);
        if (mismatches != null && mismatches > 0)
            throw new IllegalArgumentException("Selected batch was received in a different package size");
    }

    public List<BatchAllocation> allocateFullPacks(UUID itemId, List<BatchAvailability> batches,
                                                    double quantity, double packFactor, UUID packagingId) {
        List<BatchAvailability> eligible = eligible(batches, packagingId);
        return FefoAllocator.allocateFullPacks(itemId, eligible, quantity, packFactor,
                groups(eligible.stream().map(BatchAvailability::batchId).collect(Collectors.toSet())));
    }

    public void assertFullPacks(Map<UUID, Double> quantityByBatch, double packFactor) {
        Map<UUID, UUID> groups = groups(quantityByBatch.keySet());
        Map<UUID, Double> quantityByGroup = new java.util.HashMap<>();
        quantityByBatch.forEach((batch, quantity) -> quantityByGroup.merge(
                groups.getOrDefault(batch, batch), quantity, com.adags.shared.kernel.DecimalQuantity::add));
        for (double quantity : quantityByGroup.values()) {
            if (!com.adags.shared.kernel.DecimalQuantity.multiple(quantity, packFactor))
                throw new IllegalArgumentException("Each receipt must supply intact full packs");
        }
    }

    private Map<UUID, UUID> groups(Set<UUID> batchIds) {
        if (batchIds.isEmpty()) return Map.of();
        return jdbc.query("""
                SELECT id, COALESCE(receipt_line_id, id) AS group_id FROM stock_batch WHERE id IN (:ids)
                """, new MapSqlParameterSource("ids", batchIds), (rs, row) ->
                Map.entry((UUID) rs.getObject(1), (UUID) rs.getObject(2))).stream()
                .collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
    }
}
