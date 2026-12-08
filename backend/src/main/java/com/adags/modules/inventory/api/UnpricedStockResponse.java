package com.adags.modules.inventory.api;

import java.util.UUID;

public record UnpricedStockResponse(UUID itemId, String itemCode, String itemName,
                                    String strength, String form, String baseUnit,
                                    double availableQuantity) {}
