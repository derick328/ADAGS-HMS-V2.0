package com.adags.modules.inventory.infrastructure;

import com.adags.modules.inventory.api.UnpricedStockResponse;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.UUID;

/** Read model joining stock and billing definitions by their shared product code. */
@Repository
public class UnpricedStockReadModel {
    private final NamedParameterJdbcTemplate jdbc;

    public UnpricedStockReadModel(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public List<UnpricedStockResponse> find(List<UUID> storeIds) {
        if (storeIds.isEmpty()) return List.of();
        return jdbc.query("""
                SELECT i.id, i.code, i.name, i.strength, i.form, i.unit,
                       SUM(sb.quantity) AS available_quantity
                  FROM stock_balance sb
                  JOIN stock_batch b ON b.id = sb.batch_id
                  JOIN item i ON i.id = sb.item_id
                  LEFT JOIN service_item si ON si.code = i.code AND si.category = 'PHARMACY' AND si.is_active = TRUE
                 WHERE sb.store_id IN (:storeIds) AND sb.quantity > 0
                   AND b.status = 'ACTIVE'
                   AND (b.expiry_date IS NULL OR b.expiry_date > (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date)
                   AND i.active = TRUE AND i.regulatory_schedule <> 'CONTROLLED'
                   AND NOT EXISTS (
                       SELECT 1 FROM price_list_entry ple
                       JOIN price_list pl ON pl.id = ple.price_list_id
                       WHERE ple.service_item_id = si.id AND pl.payer_category = 'CASH'
                         AND ple.valid_to IS NULL)
                 GROUP BY i.id, i.code, i.name, i.strength, i.form, i.unit
                 ORDER BY i.name
                """, new MapSqlParameterSource("storeIds", storeIds), (rs, row) ->
                new UnpricedStockResponse((UUID) rs.getObject("id"), rs.getString("code"),
                        rs.getString("name"), rs.getString("strength"), rs.getString("form"),
                        rs.getString("unit"), rs.getDouble("available_quantity")));
    }
}
