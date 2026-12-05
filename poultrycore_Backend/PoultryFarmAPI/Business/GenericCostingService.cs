using Npgsql;

namespace PoultryFarmAPIWeb.Business
{
    // Generic inventory costing engine (migration 555, Phase 1). Reads the
    // stored cost layers / allocations and manages the costing method. The
    // engine itself runs in the database (trigger on genericstockmovements);
    // nothing here posts stock or money. Independent of every Poultry service.

    public class GenericCostingSettings
    {
        public string CostingMethod { get; set; } = "FIFO";
        public bool IsConfigured { get; set; }
        public string? UpdatedBy { get; set; }
        public DateTime? UpdatedAt { get; set; }
        /// <summary>557: EXPENSE_AT_PURCHASE | DEFERRED -- company default cost recognition.</summary>
        public string RecognitionPolicy { get; set; } = "EXPENSE_AT_PURCHASE";
        public bool AllowPurchaseOverride { get; set; }
        /// <summary>558: the P&L applies the recognition rules from this date (null = always).</summary>
        public DateTime? RecognitionCutover { get; set; }
    }

    public class GenericRecognitionSettingsRequest
    {
        public string? RecognitionPolicy { get; set; }
        public bool AllowPurchaseOverride { get; set; }
        public string? Reason { get; set; }
    }

    public class GenericRecognitionRequest
    {
        /// <summary>EXPENSE_AT_PURCHASE | DEFERRED; null or "DEFAULT" = inherit.</summary>
        public string? RecognitionPolicy { get; set; }
        public string? Reason { get; set; }
    }

    public class GenericCostDocumentEffect
    {
        public int GenericProductId { get; set; }
        public string? ProductName { get; set; }
        public int MovementId { get; set; }
        public DateTime MovementDate { get; set; }
        public string? MovementType { get; set; }
        public string? Effect { get; set; }
        public int? GenericCostLayerId { get; set; }
        public string? LayerSource { get; set; }
        public string? LayerPolicy { get; set; }
        public decimal Quantity { get; set; }
        public decimal? UnitCost { get; set; }
        public decimal Cost { get; set; }
        public decimal DeferredCost { get; set; }
        public decimal RecognizedCost { get; set; }
        public string? CostingMethod { get; set; }
    }

    public class GenericCostingMethodRequest
    {
        /// <summary>FIFO | LIFO | HIFO; for a product, null or "DEFAULT" = follow the company default.</summary>
        public string? CostingMethod { get; set; }
        public string? Reason { get; set; }
    }

    public class GenericProductCostingMethod
    {
        public int GenericProductId { get; set; }
        public string? CostingMethod { get; set; }
        public string EffectiveMethod { get; set; } = "FIFO";
        public string Source { get; set; } = "Company";
        public string? RecognitionPolicy { get; set; }
        public string EffectiveRecognition { get; set; } = "EXPENSE_AT_PURCHASE";
        public string RecognitionSource { get; set; } = "Company";
    }

    public class GenericCostLayer
    {
        public int GenericCostLayerId { get; set; }
        public string? Source { get; set; }
        public string? SourceType { get; set; }
        public string? ReferenceType { get; set; }
        public int? ReferenceId { get; set; }
        public string? SupplierName { get; set; }
        public DateTime AcquisitionDate { get; set; }
        public decimal OriginalQuantity { get; set; }
        public decimal RemainingQuantity { get; set; }
        public decimal UnitCost { get; set; }
        public decimal TotalCost { get; set; }
        public decimal RemainingCost { get; set; }
        public string? CostBasis { get; set; }
        public string? RecognitionPolicy { get; set; }
        public bool IsBackfilled { get; set; }
        public decimal DeferredTotalCost { get; set; }
        public decimal DeferredRemainingCost { get; set; }
    }

    public class GenericCostConsumption
    {
        public int GenericCostAllocationId { get; set; }
        public int ConsumerMovementId { get; set; }
        public DateTime MovementDate { get; set; }
        public string? MovementType { get; set; }
        public string? Document { get; set; }
        public string? Kind { get; set; }
        public int? GenericCostLayerId { get; set; }
        public string? LayerSource { get; set; }
        public decimal Quantity { get; set; }
        public decimal UnitCost { get; set; }
        public decimal Cost { get; set; }
        public decimal RestoredQuantity { get; set; }
        public decimal RestoredCost { get; set; }
        public string? CostingMethod { get; set; }
        public decimal DeferredCost { get; set; }
        /// <summary>What this use put on the P&L (net of anything given back).</summary>
        public decimal RecognizedCost { get; set; }
        public string? LayerPolicy { get; set; }
    }

    public class GenericCostMovementEffect
    {
        public string? Effect { get; set; }
        public int? GenericCostLayerId { get; set; }
        public string? LayerSource { get; set; }
        public decimal Quantity { get; set; }
        public decimal? UnitCost { get; set; }
        public decimal Cost { get; set; }
        public string? CostingMethod { get; set; }
    }

    public class GenericCostReconciliationRow
    {
        public int GenericProductId { get; set; }
        public string? ProductName { get; set; }
        public string? EffectiveMethod { get; set; }
        public decimal CurrentStock { get; set; }
        public decimal LayerQuantity { get; set; }
        public decimal ProvisionalOpenQuantity { get; set; }
        public decimal Difference { get; set; }
        public decimal OperationalValue { get; set; }
        public decimal CostPriceValue { get; set; }
        public int OpenLayers { get; set; }
        public int UncertainLayers { get; set; }
        public string? Status { get; set; }
        public string? Note { get; set; }
    }

    public class GenericCostingPolicyLogRow
    {
        public int GenericCostingPolicyLogId { get; set; }
        public int? GenericProductId { get; set; }
        public string? ProductName { get; set; }
        public string? Scope { get; set; }
        public string? Field { get; set; }
        public string? OldMethod { get; set; }
        public string? NewMethod { get; set; }
        public DateTime EffectiveAt { get; set; }
        public string? ChangedBy { get; set; }
        public string? Reason { get; set; }
    }

    public interface IGenericCostingService
    {
        // 565: cost recognition adjustments (JSON straight from the functions).
        Task<string> GetRecognitionPreviewAsync(string farmId, int purchaseId, string toPolicy);
        Task<string> PostRecognitionAdjustmentAsync(string farmId, GenericRecognitionAdjustmentRequest req, string? by);
        Task<string> ReverseRecognitionAdjustmentAsync(string farmId, int adjustmentId, string reason, string? by);
        Task<string> GetRecognitionAdjustmentAsync(string farmId, int adjustmentId);
        Task<string> ListRecognitionAdjustmentsAsync(string farmId, int? purchaseId, DateTime? from, DateTime? to, int? productId, string? status);
        Task<string> GetDeferredReconciliationAsync(string farmId, DateTime from, DateTime to);
        Task<GenericCostingSettings> GetSettingsAsync(string farmId);
        Task SaveSettingsAsync(string farmId, string costingMethod, string? by, string? reason);
        Task<List<GenericProductCostingMethod>> GetProductMethodsAsync(string farmId);
        Task SetProductMethodAsync(string farmId, int productId, string? costingMethod, string? by, string? reason);
        Task<List<GenericCostLayer>> GetLayersAsync(string farmId, int productId);
        Task<List<GenericCostConsumption>> GetConsumptionAsync(string farmId, int productId);
        Task<List<GenericCostMovementEffect>> GetMovementEffectsAsync(string farmId, int movementId);
        Task<List<GenericCostReconciliationRow>> GetReconciliationAsync(string farmId);
        Task<List<GenericCostingPolicyLogRow>> GetPolicyLogAsync(string farmId, int? productId);
        Task SaveRecognitionAsync(string farmId, string policy, bool allowPurchaseOverride, string? by, string? reason);
        Task SetProductRecognitionAsync(string farmId, int productId, string? policy, string? by, string? reason);
        Task SetPurchaseLineRecognitionAsync(string farmId, int purchaseId, int productId, string? policy, string? by);
        Task<List<GenericCostDocumentEffect>> GetDocumentEffectsAsync(string farmId, string referenceType, int referenceId);
    }

    public class GenericCostingService : IGenericCostingService
    {
        private readonly string _cs;
        public GenericCostingService(string connectionString) => _cs = connectionString;

        private static string? S(NpgsqlDataReader r, string c) { var i = r.GetOrdinal(c); return r.IsDBNull(i) ? null : r.GetValue(i).ToString(); }
        private static decimal D(NpgsqlDataReader r, string c) { var i = r.GetOrdinal(c); return r.IsDBNull(i) ? 0m : Convert.ToDecimal(r.GetValue(i)); }
        private static decimal? DN(NpgsqlDataReader r, string c) { var i = r.GetOrdinal(c); return r.IsDBNull(i) ? null : Convert.ToDecimal(r.GetValue(i)); }
        private static int I(NpgsqlDataReader r, string c) => Convert.ToInt32(r.GetValue(r.GetOrdinal(c)));
        private static int? IN(NpgsqlDataReader r, string c) { var i = r.GetOrdinal(c); return r.IsDBNull(i) ? null : Convert.ToInt32(r.GetValue(i)); }
        private static bool Has(NpgsqlDataReader r, string c)
        {
            for (var i = 0; i < r.FieldCount; i++) if (string.Equals(r.GetName(i), c, StringComparison.OrdinalIgnoreCase)) return true;
            return false;
        }
        private static DateTime? DT(NpgsqlDataReader r, string c) { var i = r.GetOrdinal(c); return r.IsDBNull(i) ? null : r.GetDateTime(i); }

        private async Task<List<T>> ReadAsync<T>(string sql, Action<NpgsqlParameterCollection> bind, Func<NpgsqlDataReader, T> map)
        {
            await using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            await using var cmd = new NpgsqlCommand(sql, conn);
            bind(cmd.Parameters);
            await using var r = await cmd.ExecuteReaderAsync();
            var list = new List<T>();
            while (await r.ReadAsync()) list.Add(map(r));
            return list;
        }

        private async Task ExecAsync(string sql, Action<NpgsqlParameterCollection> bind)
        {
            await using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            await using var cmd = new NpgsqlCommand(sql, conn);
            bind(cmd.Parameters);
            try { await cmd.ExecuteNonQueryAsync(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        public async Task<GenericCostingSettings> GetSettingsAsync(string farmId)
        {
            var rows = await ReadAsync("SELECT * FROM spgenericcostingsettings_get(p_farmid => @FarmId::text)",
                p => p.AddWithValue("@FarmId", farmId),
                r => new GenericCostingSettings
                {
                    CostingMethod = S(r, "costingmethod") ?? "FIFO",
                    IsConfigured = r.GetBoolean(r.GetOrdinal("isconfigured")),
                    UpdatedBy = S(r, "updatedby"),
                    UpdatedAt = DT(r, "updatedat"),
                    RecognitionPolicy = Has(r, "recognitionpolicy") ? S(r, "recognitionpolicy") ?? "EXPENSE_AT_PURCHASE" : "EXPENSE_AT_PURCHASE",
                    AllowPurchaseOverride = Has(r, "allowpurchaseoverride") && !r.IsDBNull(r.GetOrdinal("allowpurchaseoverride")) && r.GetBoolean(r.GetOrdinal("allowpurchaseoverride")),
                    RecognitionCutover = Has(r, "recognitioncutover") ? DT(r, "recognitioncutover") : null,
                });
            return rows.FirstOrDefault() ?? new GenericCostingSettings();
        }

        public Task SaveSettingsAsync(string farmId, string costingMethod, string? by, string? reason)
            => ExecAsync("SELECT spgenericcostingsettings_save(p_farmid => @FarmId::text, p_costingmethod => @Method::text, p_by => @By::text, p_reason => @Reason::text)",
                p =>
                {
                    p.AddWithValue("@FarmId", farmId);
                    p.AddWithValue("@Method", costingMethod);
                    p.AddWithValue("@By", (object?)by ?? DBNull.Value);
                    p.AddWithValue("@Reason", (object?)reason ?? DBNull.Value);
                });

        public Task<List<GenericProductCostingMethod>> GetProductMethodsAsync(string farmId)
            => ReadAsync("SELECT * FROM spgenericcost_productmethods(p_farmid => @FarmId::text)",
                p => p.AddWithValue("@FarmId", farmId),
                r => new GenericProductCostingMethod
                {
                    GenericProductId = I(r, "genericproductid"),
                    CostingMethod = S(r, "costingmethod"),
                    EffectiveMethod = S(r, "effectivemethod") ?? "FIFO",
                    Source = S(r, "source") ?? "Company",
                    RecognitionPolicy = Has(r, "recognitionpolicy") ? S(r, "recognitionpolicy") : null,
                    EffectiveRecognition = Has(r, "effectiverecognition") ? S(r, "effectiverecognition") ?? "EXPENSE_AT_PURCHASE" : "EXPENSE_AT_PURCHASE",
                    RecognitionSource = Has(r, "recognitionsource") ? S(r, "recognitionsource") ?? "Company" : "Company",
                });

        public Task SetProductMethodAsync(string farmId, int productId, string? costingMethod, string? by, string? reason)
            => ExecAsync("SELECT spgenericproduct_setcostingmethod(p_farmid => @FarmId::text, p_productid => @ProductId::int, p_costingmethod => @Method::text, p_by => @By::text, p_reason => @Reason::text)",
                p =>
                {
                    p.AddWithValue("@FarmId", farmId);
                    p.AddWithValue("@ProductId", productId);
                    p.AddWithValue("@Method", (object?)costingMethod ?? DBNull.Value);
                    p.AddWithValue("@By", (object?)by ?? DBNull.Value);
                    p.AddWithValue("@Reason", (object?)reason ?? DBNull.Value);
                });

        public Task<List<GenericCostLayer>> GetLayersAsync(string farmId, int productId)
            => ReadAsync("SELECT * FROM spgenericcost_productlayers(p_farmid => @FarmId::text, p_productid => @ProductId::int)",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@ProductId", productId); },
                r => new GenericCostLayer
                {
                    GenericCostLayerId = I(r, "genericcostlayerid"),
                    Source = S(r, "source"),
                    SourceType = S(r, "sourcetype"),
                    ReferenceType = S(r, "referencetype"),
                    ReferenceId = IN(r, "referenceid"),
                    SupplierName = S(r, "suppliername"),
                    AcquisitionDate = r.GetDateTime(r.GetOrdinal("acquisitiondate")),
                    OriginalQuantity = D(r, "originalquantity"),
                    RemainingQuantity = D(r, "remainingquantity"),
                    UnitCost = D(r, "unitcost"),
                    TotalCost = D(r, "totalcost"),
                    RemainingCost = D(r, "remainingcost"),
                    CostBasis = S(r, "costbasis"),
                    RecognitionPolicy = S(r, "recognitionpolicy"),
                    IsBackfilled = r.GetBoolean(r.GetOrdinal("isbackfilled")),
                    DeferredTotalCost = Has(r, "deferredtotalcost") ? D(r, "deferredtotalcost") : 0m,
                    DeferredRemainingCost = Has(r, "deferredremainingcost") ? D(r, "deferredremainingcost") : 0m,
                });

        public Task<List<GenericCostConsumption>> GetConsumptionAsync(string farmId, int productId)
            => ReadAsync("SELECT * FROM spgenericcost_productconsumption(p_farmid => @FarmId::text, p_productid => @ProductId::int)",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@ProductId", productId); },
                r => new GenericCostConsumption
                {
                    GenericCostAllocationId = I(r, "genericcostallocationid"),
                    ConsumerMovementId = I(r, "consumermovementid"),
                    MovementDate = r.GetDateTime(r.GetOrdinal("movementdate")),
                    MovementType = S(r, "movementtype"),
                    Document = S(r, "document"),
                    Kind = S(r, "kind"),
                    GenericCostLayerId = IN(r, "genericcostlayerid"),
                    LayerSource = S(r, "layersource"),
                    Quantity = D(r, "quantity"),
                    UnitCost = D(r, "unitcost"),
                    Cost = D(r, "cost"),
                    RestoredQuantity = D(r, "restoredquantity"),
                    RestoredCost = D(r, "restoredcost"),
                    CostingMethod = S(r, "costingmethod"),
                    DeferredCost = Has(r, "deferredcost") ? D(r, "deferredcost") : 0m,
                    RecognizedCost = Has(r, "recognizedcost") ? D(r, "recognizedcost") : 0m,
                    LayerPolicy = Has(r, "layerpolicy") ? S(r, "layerpolicy") : null,
                });

        public Task<List<GenericCostMovementEffect>> GetMovementEffectsAsync(string farmId, int movementId)
            => ReadAsync("SELECT * FROM spgenericcost_movementeffects(p_farmid => @FarmId::text, p_movementid => @MovementId::int)",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@MovementId", movementId); },
                r => new GenericCostMovementEffect
                {
                    Effect = S(r, "effect"),
                    GenericCostLayerId = IN(r, "genericcostlayerid"),
                    LayerSource = S(r, "layersource"),
                    Quantity = D(r, "quantity"),
                    UnitCost = DN(r, "unitcost"),
                    Cost = D(r, "cost"),
                    CostingMethod = S(r, "costingmethod"),
                });

        public Task<List<GenericCostReconciliationRow>> GetReconciliationAsync(string farmId)
            => ReadAsync("SELECT * FROM spgenericcost_reconciliation(p_farmid => @FarmId::text)",
                p => p.AddWithValue("@FarmId", farmId),
                r => new GenericCostReconciliationRow
                {
                    GenericProductId = I(r, "genericproductid"),
                    ProductName = S(r, "productname"),
                    EffectiveMethod = S(r, "effectivemethod"),
                    CurrentStock = D(r, "currentstock"),
                    LayerQuantity = D(r, "layerquantity"),
                    ProvisionalOpenQuantity = D(r, "provisionalopenquantity"),
                    Difference = D(r, "difference"),
                    OperationalValue = D(r, "operationalvalue"),
                    CostPriceValue = D(r, "costpricevalue"),
                    OpenLayers = I(r, "openlayers"),
                    UncertainLayers = I(r, "uncertainlayers"),
                    Status = S(r, "status"),
                    Note = S(r, "note"),
                });

        public Task<List<GenericCostingPolicyLogRow>> GetPolicyLogAsync(string farmId, int? productId)
            => ReadAsync("SELECT * FROM spgenericcost_policylog(p_farmid => @FarmId::text, p_productid => @ProductId::int)",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@ProductId", (object?)productId ?? DBNull.Value); },
                r => new GenericCostingPolicyLogRow
                {
                    GenericCostingPolicyLogId = I(r, "genericcostingpolicylogid"),
                    GenericProductId = IN(r, "genericproductid"),
                    ProductName = S(r, "productname"),
                    Scope = S(r, "scope"),
                    Field = Has(r, "field") ? S(r, "field") : "CostingMethod",
                    OldMethod = S(r, "oldmethod"),
                    NewMethod = S(r, "newmethod"),
                    EffectiveAt = r.GetDateTime(r.GetOrdinal("effectiveat")),
                    ChangedBy = S(r, "changedby"),
                    Reason = S(r, "reason"),
                });
            public Task SaveRecognitionAsync(string farmId, string policy, bool allowPurchaseOverride, string? by, string? reason)
            => ExecAsync("SELECT spgenericcostrecognition_save(p_farmid => @FarmId::text, p_policy => @Policy::text, p_allowpurchaseoverride => @Allow::boolean, p_by => @By::text, p_reason => @Reason::text)",
                p =>
                {
                    p.AddWithValue("@FarmId", farmId);
                    p.AddWithValue("@Policy", policy);
                    p.AddWithValue("@Allow", allowPurchaseOverride);
                    p.AddWithValue("@By", (object?)by ?? DBNull.Value);
                    p.AddWithValue("@Reason", (object?)reason ?? DBNull.Value);
                });

        public Task SetProductRecognitionAsync(string farmId, int productId, string? policy, string? by, string? reason)
            => ExecAsync("SELECT spgenericproduct_setrecognition(p_farmid => @FarmId::text, p_productid => @ProductId::int, p_policy => @Policy::text, p_by => @By::text, p_reason => @Reason::text)",
                p =>
                {
                    p.AddWithValue("@FarmId", farmId);
                    p.AddWithValue("@ProductId", productId);
                    p.AddWithValue("@Policy", (object?)policy ?? DBNull.Value);
                    p.AddWithValue("@By", (object?)by ?? DBNull.Value);
                    p.AddWithValue("@Reason", (object?)reason ?? DBNull.Value);
                });

        public Task SetPurchaseLineRecognitionAsync(string farmId, int purchaseId, int productId, string? policy, string? by)
            => ExecAsync("SELECT spgenericpurchaseitem_setrecognition(p_farmid => @FarmId::text, p_purchaseid => @PurchaseId::int, p_productid => @ProductId::int, p_policy => @Policy::text, p_by => @By::text)",
                p =>
                {
                    p.AddWithValue("@FarmId", farmId);
                    p.AddWithValue("@PurchaseId", purchaseId);
                    p.AddWithValue("@ProductId", productId);
                    p.AddWithValue("@Policy", (object?)policy ?? DBNull.Value);
                    p.AddWithValue("@By", (object?)by ?? DBNull.Value);
                });

        public Task<List<GenericCostDocumentEffect>> GetDocumentEffectsAsync(string farmId, string referenceType, int referenceId)
            => ReadAsync("SELECT * FROM spgenericcost_documenteffects(p_farmid => @FarmId::text, p_referencetype => @Type::text, p_referenceid => @Id::int)",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@Type", referenceType); p.AddWithValue("@Id", referenceId); },
                r => new GenericCostDocumentEffect
                {
                    GenericProductId = I(r, "genericproductid"),
                    ProductName = S(r, "productname"),
                    MovementId = I(r, "movementid"),
                    MovementDate = r.GetDateTime(r.GetOrdinal("movementdate")),
                    MovementType = S(r, "movementtype"),
                    Effect = S(r, "effect"),
                    GenericCostLayerId = IN(r, "genericcostlayerid"),
                    LayerSource = S(r, "layersource"),
                    LayerPolicy = S(r, "layerpolicy"),
                    Quantity = D(r, "quantity"),
                    UnitCost = DN(r, "unitcost"),
                    Cost = D(r, "cost"),
                    DeferredCost = D(r, "deferredcost"),
                    RecognizedCost = D(r, "recognizedcost"),
                    CostingMethod = S(r, "costingmethod"),
                });

        // ------------------------------------------------ 565: recognition adjustments

        private async Task<string> JsonAsync(string sql, Action<NpgsqlParameterCollection> bind)
        {
            await using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            await using var cmd = new NpgsqlCommand(sql, conn);
            bind(cmd.Parameters);
            try { return (await cmd.ExecuteScalarAsync())?.ToString() ?? "null"; }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        public Task<string> GetRecognitionPreviewAsync(string farmId, int purchaseId, string toPolicy)
            => JsonAsync("SELECT spgenericcost_recognitionpreview(@F, @P, @T)::text", p =>
            {
                p.AddWithValue("F", farmId); p.AddWithValue("P", purchaseId); p.AddWithValue("T", toPolicy);
            });

        public Task<string> PostRecognitionAdjustmentAsync(string farmId, GenericRecognitionAdjustmentRequest req, string? by)
            => JsonAsync(@"SELECT spgenericcost_recognitionadjust(@F, @P, @L, @T, @A, @D, @R, @K, @E, @U, @B)::text", p =>
            {
                p.AddWithValue("F", farmId);
                p.AddWithValue("P", req.PurchaseId);
                p.Add(new NpgsqlParameter("L", NpgsqlTypes.NpgsqlDbType.Array | NpgsqlTypes.NpgsqlDbType.Integer)
                      { Value = req.LayerIds is { Length: > 0 } ? req.LayerIds : DBNull.Value });
                p.AddWithValue("T", req.ToPolicy.ToUpperInvariant());
                p.AddWithValue("A", string.IsNullOrWhiteSpace(req.Approach) ? "REMAINING" : req.Approach.ToUpperInvariant());
                p.Add(new NpgsqlParameter("D", NpgsqlTypes.NpgsqlDbType.Date) { Value = req.EffectiveDate.Date });
                p.AddWithValue("R", req.Reason ?? "");
                p.Add(new NpgsqlParameter("K", NpgsqlTypes.NpgsqlDbType.Text) { Value = (object?)req.RequestKey ?? DBNull.Value });
                p.Add(new NpgsqlParameter("E", NpgsqlTypes.NpgsqlDbType.Numeric) { Value = (object?)req.ExpectedAmount ?? DBNull.Value });
                p.AddWithValue("U", req.UpdateProductDefault);
                p.Add(new NpgsqlParameter("B", NpgsqlTypes.NpgsqlDbType.Text) { Value = (object?)by ?? DBNull.Value });
            });

        public Task<string> ReverseRecognitionAdjustmentAsync(string farmId, int adjustmentId, string reason, string? by)
            => JsonAsync("SELECT spgenericcost_recognitionadjustment_reverse(@F, @I, @R, @B)::text", p =>
            {
                p.AddWithValue("F", farmId); p.AddWithValue("I", adjustmentId); p.AddWithValue("R", reason);
                p.Add(new NpgsqlParameter("B", NpgsqlTypes.NpgsqlDbType.Text) { Value = (object?)by ?? DBNull.Value });
            });

        public Task<string> GetRecognitionAdjustmentAsync(string farmId, int adjustmentId)
            => JsonAsync("SELECT spgenericcost_recognitionadjustment_get(@F, @I)::text", p =>
            {
                p.AddWithValue("F", farmId); p.AddWithValue("I", adjustmentId);
            });

        public Task<string> ListRecognitionAdjustmentsAsync(string farmId, int? purchaseId, DateTime? from, DateTime? to, int? productId, string? status)
            => JsonAsync("SELECT spgenericcost_recognitionadjustments_list(@F, @P, @FR, @TO, @PR, @S)::text", p =>
            {
                p.AddWithValue("F", farmId);
                p.Add(new NpgsqlParameter("P", NpgsqlTypes.NpgsqlDbType.Integer) { Value = (object?)purchaseId ?? DBNull.Value });
                p.Add(new NpgsqlParameter("FR", NpgsqlTypes.NpgsqlDbType.Date) { Value = (object?)from?.Date ?? DBNull.Value });
                p.Add(new NpgsqlParameter("TO", NpgsqlTypes.NpgsqlDbType.Date) { Value = (object?)to?.Date ?? DBNull.Value });
                p.Add(new NpgsqlParameter("PR", NpgsqlTypes.NpgsqlDbType.Integer) { Value = (object?)productId ?? DBNull.Value });
                p.Add(new NpgsqlParameter("S", NpgsqlTypes.NpgsqlDbType.Text) { Value = (object?)status ?? DBNull.Value });
            });

        public Task<string> GetDeferredReconciliationAsync(string farmId, DateTime from, DateTime to)
            => JsonAsync("SELECT spgenericcost_deferredreconciliation(@F, @FR, @TO)::text", p =>
            {
                p.AddWithValue("F", farmId);
                p.Add(new NpgsqlParameter("FR", NpgsqlTypes.NpgsqlDbType.Date) { Value = from.Date });
                p.Add(new NpgsqlParameter("TO", NpgsqlTypes.NpgsqlDbType.Date) { Value = to.Date });
            });
    }
}

namespace PoultryFarmAPIWeb.Business
{
    // 565: POST body for a cost recognition adjustment.
    public class GenericRecognitionAdjustmentRequest
    {
        public int PurchaseId { get; set; }
        public int[]? LayerIds { get; set; }
        public string ToPolicy { get; set; } = "";
        public string? Approach { get; set; }
        public DateTime EffectiveDate { get; set; }
        public string? Reason { get; set; }
        public string? RequestKey { get; set; }
        public decimal? ExpectedAmount { get; set; }
        public bool UpdateProductDefault { get; set; }
    }
}
