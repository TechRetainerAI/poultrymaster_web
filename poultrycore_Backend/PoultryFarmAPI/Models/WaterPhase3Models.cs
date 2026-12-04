using System.ComponentModel.DataAnnotations;

namespace PoultryFarmAPIWeb.Models
{
    public static class WaterDailyClosingStatus
    {
        public const string Draft     = "Draft";
        public const string Submitted = "Submitted";
        public const string Approved  = "Approved";
        public const string Rejected  = "Rejected";
    }

    public class WaterRawMaterialItemModel
    {
        [Key] public int WaterRawMaterialItemId { get; set; }
        [Required] public string FarmId { get; set; } = string.Empty;
        [Required] [StringLength(150)] public string ItemName { get; set; } = string.Empty;
        [Required] [StringLength(40)] public string Category { get; set; } = "Other";
        [StringLength(30)] public string? UnitOfMeasure { get; set; }          // production-level unit
        [StringLength(30)] public string? PurchaseUnitOfMeasure { get; set; }  // how it's bought
        public decimal MinimumStockAlert { get; set; }
        public decimal CurrentQuantity { get; set; }
        public bool IsActive { get; set; } = true;
        [StringLength(500)] public string? Notes { get; set; }
        /// <summary>Which purchase lot a production batch draws first: FIFO | LIFO | HIFO.</summary>
        [StringLength(10)] public string UsageMethod { get; set; } = "FIFO";
        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
    }

    /// <summary>
    /// An open purchase lot — what's left of one purchase, and what it cost.
    /// Rows arrive already ordered by the item's FIFO/LIFO/HIFO policy, so a
    /// client can walk them straight down to preview what a batch will draw.
    /// </summary>
    public class WaterRawMaterialLotModel
    {
        public int WaterRawMaterialPurchaseId { get; set; }
        public int WaterRawMaterialItemId { get; set; }
        public string? ItemName { get; set; }
        public string? UsageMethod { get; set; }
        public DateTime PurchaseDate { get; set; }
        public string? SupplierName { get; set; }
        /// <summary>Left in the lot, in PURCHASE units.</summary>
        public decimal RemainingQuantity { get; set; }
        public decimal ProductionUnitsPerPurchaseUnit { get; set; }
        /// <summary>The same balance in the PRODUCTION units a batch is typed in.</summary>
        public decimal RemainingProductionQuantity { get; set; }
        /// <summary>Cost per purchase unit, as bought.</summary>
        public decimal UnitCost { get; set; }
        /// <summary>Cost per production unit, as consumed.</summary>
        public decimal ProductionUnitCost { get; set; }
    }

    // One row of a stock recalculation: what an item's CurrentQuantity was vs the
    // value recomputed from purchases, usage and adjustments.
    public class WaterRawMaterialRecalcRow
    {
        public int WaterRawMaterialItemId { get; set; }
        public string? ItemName { get; set; }
        public string? Category { get; set; }
        public string? UnitOfMeasure { get; set; }
        public decimal OldQuantity { get; set; }
        public decimal NewQuantity { get; set; }
        public decimal Delta { get; set; }
    }

    // A manual stock adjustment on a Water raw material / supply. Signed Quantity.
    public class WaterRawMaterialAdjustmentModel
    {
        [Key] public int WaterRawMaterialAdjustmentId { get; set; }
        [Required] public string FarmId { get; set; } = string.Empty;
        [Required] public int WaterRawMaterialItemId { get; set; }
        public string? ItemName { get; set; }
        public string? Category { get; set; }
        public string? UnitOfMeasure { get; set; }
        public DateTime AdjustedDate { get; set; }
        public decimal Quantity { get; set; }
        public decimal? UnitCost { get; set; }
        [StringLength(30)] public string? MovementType { get; set; }
        [StringLength(500)] public string? Note { get; set; }
        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
    }

    public class WaterRawMaterialAdjustRequest
    {
        public string FarmId { get; set; } = string.Empty;
        public decimal Quantity { get; set; }   // signed delta
        public decimal? UnitCost { get; set; }
        public string? MovementType { get; set; }
        public string? Note { get; set; }
        public string? CreatedBy { get; set; }
    }

    public class WaterRawMaterialPurchaseModel
    {
        [Key] public int WaterRawMaterialPurchaseId { get; set; }
        [Required] public string FarmId { get; set; } = string.Empty;
        [Required] public int WaterRawMaterialItemId { get; set; }
        public string? ItemName { get; set; }
        public string? Category { get; set; }
        public string? UnitOfMeasure { get; set; }
        [StringLength(200)] public string? SupplierName { get; set; }
        // Migration 078: FK to WaterSuppliers. SupplierName above kept as freetext fallback.
        public int? SupplierId { get; set; }
        public DateTime PurchaseDate { get; set; }
        [Range(0.0001, double.MaxValue)] public decimal Quantity { get; set; }
        [Range(0, double.MaxValue)] public decimal UnitCost { get; set; }
        public decimal TotalCost { get; set; }
        [StringLength(30)] public string? PaymentMethod { get; set; }
        public decimal AmountPaid { get; set; }
        // Which cash account the payment leaves. NULL => SP falls back to the
        // first active account (legacy behavior).
        public int? WaterCashAccountId { get; set; }
        // Outstanding balance = TotalCost - AmountPaid. Computed in the SP
        // (migration 087); read-only here. Without this column the raw materials
        // list rendered Balance as 0.00 even when a part-payment was made.
        public decimal Balance { get; set; }
        // Migration 116: production-unit conversion. You buy in the PurchaseUnit
        // (the item's UnitOfMeasure, e.g. Roll) but consume in a ProductionUnit
        // (e.g. Sachet). ProductionUnitsPerPurchaseUnit = how many production
        // units one purchase unit yields. ProductionQuantity / ProductionUnitCost
        // are derived in the GetAll SP (read-only).
        [StringLength(30)] public string? ProductionUnit { get; set; }
        public decimal? ProductionUnitsPerPurchaseUnit { get; set; }
        public decimal? ProductionQuantity { get; set; }
        public decimal? ProductionUnitCost { get; set; }
        [StringLength(500)] public string? ReceiptUrl { get; set; }
        public int? ReceivedByStaffId { get; set; }
        [StringLength(500)] public string? Notes { get; set; }
        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
        // Migration 462 -- a lot created by Receive Purchase is changed only
        // through its receipt; a reversed one owes nothing and holds no stock.
        public bool IsReversed { get; set; }
        public string? ReceiptNumber { get; set; }
        public int? WaterPurchaseReceiptId { get; set; }
    }

    public class WaterRawMaterialUsageModel
    {
        [Key] public int WaterRawMaterialUsageId { get; set; }
        [Required] public string FarmId { get; set; } = string.Empty;
        [Required] public int WaterRawMaterialItemId { get; set; }
        public string? ItemName { get; set; }
        public string? Category { get; set; }
        public string? UnitOfMeasure { get; set; }
        public int? WaterProductionBatchId { get; set; }
        public string? BatchNumber { get; set; }
        public DateTime UsedDate { get; set; }
        [Range(0.0001, double.MaxValue)] public decimal QuantityUsed { get; set; }
        public decimal? ExpectedQuantityUsed { get; set; }
        public decimal Variance { get; set; }
        [StringLength(500)] public string? VarianceReason { get; set; }
        public int? UsedByStaffId { get; set; }
        [StringLength(500)] public string? Notes { get; set; }
        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
    }

    public class WaterLossRecordModel
    {
        [Key] public int WaterLossRecordId { get; set; }
        [Required] public string FarmId { get; set; } = string.Empty;
        public DateTime LossDate { get; set; }
        [Required] [StringLength(40)] public string LossType { get; set; } = "Other";
        public int? WaterProductId { get; set; }
        public string? ProductName { get; set; }
        public decimal? QuantityBags { get; set; }
        public decimal? QuantitySachets { get; set; }
        public decimal? EstimatedValue { get; set; }
        public int? ResponsibleStaffId { get; set; }
        [StringLength(500)] public string? Reason { get; set; }
        [StringLength(20)] public string Status { get; set; } = "Pending";
        public string? ApprovedBy { get; set; }
        [StringLength(500)] public string? Notes { get; set; }
        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
    }

    public class WaterDailyClosingModel
    {
        [Key] public int WaterDailyClosingId { get; set; }
        [Required] public string FarmId { get; set; } = string.Empty;
        public DateTime ClosingDate { get; set; }
        public decimal OpeningStockBags { get; set; }
        public decimal BagsProduced { get; set; }
        public decimal BagsSold { get; set; }
        public decimal BagsReturned { get; set; }
        public decimal BagsDamaged { get; set; }
        public decimal ClosingStockBags { get; set; }
        public decimal TotalIncome { get; set; }
        public decimal TotalExpenses { get; set; }
        public decimal TotalProductionCost { get; set; }
        public decimal CashAtHand { get; set; }
        public decimal ActualCashCounted { get; set; }
        public decimal CashDifference { get; set; }
        public decimal CreditSales { get; set; }
        public decimal CustomerCollections { get; set; }
        public decimal DriverShortagesTotal { get; set; }
        // MoMo / Bank money collected for the day (driver returns + customer
        // payments by method). Informational tiles on the closing.
        public decimal MoMoBalance { get; set; }
        public decimal BankBalance { get; set; }
        [StringLength(2000)] public string? ManagerNotes { get; set; }
        [StringLength(500)] public string? DifferenceReason { get; set; }
        [StringLength(20)] public string Status { get; set; } = WaterDailyClosingStatus.Draft;
        public string? CreatedBy { get; set; }
        public string? SubmittedBy { get; set; }
        public DateTime? SubmittedAt { get; set; }
        public string? ApprovedBy { get; set; }
        public DateTime? ApprovedAt { get; set; }
        [StringLength(500)] public string? RejectionReason { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }

        // Migration 068 — reopen / resubmit support. IsActive flips to 0 when
        // the closing is reopened; SupersededByClosingId points at the new
        // closing that replaces this one in the audit chain.
        public bool IsActive { get; set; } = true;
        public int? SupersededByClosingId { get; set; }
        public string? ReopenedBy { get; set; }
        public DateTime? ReopenedAt { get; set; }
        [StringLength(500)] public string? ReopenReason { get; set; }
    }

    /// <summary>
    /// Migration 553 -- one record behind a closing's owed figures.
    /// Section: CustomerOwed | SupplierUnpaid | SupplierPaidToday.
    /// </summary>
    public class WaterDailyClosingDetailRow
    {
        public string Section { get; set; } = string.Empty;
        public string? Reference { get; set; }
        public string? Party { get; set; }
        public string? Description { get; set; }
        public DateTime? DocDate { get; set; }
        public decimal TotalAmount { get; set; }
        public decimal PaidAmount { get; set; }
        public decimal OwedAmount { get; set; }
    }

    public class WaterDailyClosingSubmitRequest
    {
        public decimal? ActualCashCounted { get; set; }
        [StringLength(2000)] public string? ManagerNotes { get; set; }
        [StringLength(500)] public string? DifferenceReason { get; set; }
    }

    public class WaterDailyClosingRejectRequest
    {
        [Required] [StringLength(500)] public string RejectionReason { get; set; } = string.Empty;
    }

    // Report row models
    public class WaterPeriodPnLModel
    {
        public DateTime PeriodStart { get; set; }
        public DateTime PeriodEnd { get; set; }
        public decimal TotalIncome { get; set; }
        public decimal TotalExpenses { get; set; }
        public decimal RawMaterialCost { get; set; }
        public decimal ProductionCost { get; set; }
        public decimal TotalLosses { get; set; }
        public decimal NetProfit { get; set; }
        public decimal ProfitMarginPct { get; set; }
        public int BagsProduced { get; set; }
        public int BagsSold { get; set; }
        public decimal AvgProfitPerBag { get; set; }
    }

    public class WaterRouteProfitabilityRow
    {
        public int WaterRouteId { get; set; }
        public string RouteName { get; set; } = string.Empty;
        public decimal TotalBagsLoaded { get; set; }
        public decimal TotalBagsSold { get; set; }
        public decimal TotalBagsReturned { get; set; }
        public decimal TotalBagsLost { get; set; }
        public decimal TotalRevenue { get; set; }
        public decimal TotalShortages { get; set; }
        public decimal TotalOverages { get; set; }
        public decimal NetRouteIncome { get; set; }
    }

    public class WaterDriverReconciliationRow
    {
        public int WaterDriverId { get; set; }
        public string DriverName { get; set; } = string.Empty;
        public string? PhoneNumber { get; set; }
        public decimal TotalBagsLoaded { get; set; }
        public decimal TotalBagsSold { get; set; }
        public decimal TotalBagsReturned { get; set; }
        public decimal TotalBagsLost { get; set; }
        public decimal ExpectedRevenue { get; set; }
        public decimal ActualAccountedFor { get; set; }
        public decimal TotalShortages { get; set; }
        public int ShortageOccurrences { get; set; }
    }

    // Migration 066: Driver Collection Report — per-driver per-product detail
    // plus a per-driver roll-up totals row.
    public class WaterDriverCollectionDetailRow
    {
        public int? WaterDriverId { get; set; }
        public string? DriverName { get; set; }
        public int WaterProductId { get; set; }
        public string? ProductName { get; set; }
        public int BagsLoaded { get; set; }
        public int BagsSold { get; set; }
        public int BagsReturned { get; set; }
        public int BagsDamaged { get; set; }
        public decimal ExpectedCash { get; set; }
        public decimal SalesValue { get; set; }
    }

    public class WaterDriverCollectionTotalsRow
    {
        public int? WaterDriverId { get; set; }
        public string? DriverName { get; set; }
        public int DeliveryRuns { get; set; }
        public int ReconciledRuns { get; set; }
        public decimal CashCollected { get; set; }
        public decimal MoMoCollected { get; set; }
        public decimal BankCollected { get; set; }
        public decimal CreditSales { get; set; }
        public decimal Shortage { get; set; }
        public decimal Overage { get; set; }
    }

    public class WaterDriverCollectionReport
    {
        public List<WaterDriverCollectionDetailRow> Detail { get; set; } = new();
        public List<WaterDriverCollectionTotalsRow> Totals { get; set; } = new();
    }

    public class WaterRawMaterialVarianceRow
    {
        public int WaterRawMaterialItemId { get; set; }
        public string ItemName { get; set; } = string.Empty;
        public string Category { get; set; } = string.Empty;
        public string? UnitOfMeasure { get; set; }
        public decimal TotalExpected { get; set; }
        public decimal TotalActual { get; set; }
        public decimal TotalVariance { get; set; }
        public int UsageCount { get; set; }
    }

    public class WaterDashboardExtendedToday
    {
        public decimal TodayBagsProduced { get; set; }
        public decimal TodayBagsSold { get; set; }
        public decimal TodayRevenue { get; set; }
        public decimal TodayProductionCost { get; set; }
        public decimal BagsOnHand { get; set; }
        public decimal TotalCustomerDebt { get; set; }
        public decimal PendingDriverShortages { get; set; }
    }

    public class WaterDashboardExtendedAlerts
    {
        public int LowRawMaterialCount { get; set; }
        public int PendingShortagesCount { get; set; }
        public int DraftBatchesCount { get; set; }
        public int LoadingsAwaitingReturnCount { get; set; }
        public int DraftReturnsCount { get; set; }
        public int MachinesDownCount { get; set; }
        public int VehiclesDownCount { get; set; }
    }

    public class WaterDashboardExtendedModel
    {
        public WaterDashboardExtendedToday Today { get; set; } = new();
        public WaterDashboardExtendedAlerts Alerts { get; set; } = new();
    }

    // Migration 057: dashboard intelligence (gap #7 — owner-intelligence cards)
    public class WaterExpenseByCategoryRow
    {
        public int WaterExpenseCategoryId { get; set; }
        public string CategoryName { get; set; } = string.Empty;
        public int ExpenseCount { get; set; }
        public decimal TotalAmount { get; set; }
    }

    public class WaterTopCustomerRow
    {
        public int WaterCustomerId { get; set; }
        public string CustomerName { get; set; } = string.Empty;
        public string? PhoneNumber { get; set; }
        public int SalesCount { get; set; }
        public decimal TotalSales { get; set; }
        public decimal TotalPaid { get; set; }
        public decimal OutstandingBalance { get; set; }
    }

    // Migration 081 — Supplier Report row.
    public class WaterSupplierActivityRow
    {
        public int      WaterSupplierId { get; set; }
        public string   SupplierName { get; set; } = string.Empty;
        public string?  SupplierType { get; set; }
        public string?  ContactPerson { get; set; }
        public string?  Phone { get; set; }
        public string?  Email { get; set; }
        public decimal  TotalPurchaseAmount { get; set; }
        public int      PurchaseCount { get; set; }
        public DateTime? LastPurchaseDate { get; set; }
        public decimal  TotalExpenseAmount { get; set; }
        public int      ExpenseCount { get; set; }
        public DateTime? LastExpenseDate { get; set; }
        public decimal  OutstandingBalance { get; set; }
    }

    // Migration 221 — Inventory Tracker. One row per product for the period.
    // Quantities are in BASE units (sachets) because that is the only unit the
    // ledger can be summed in without mixing bags and sachets; the *Bags fields
    // are the same figures divided by sachetsPerBag, for display only.
    public class WaterInventoryTrackerRow
    {
        public int      WaterProductId { get; set; }
        public string   ProductName { get; set; } = string.Empty;
        public string?  Sku { get; set; }
        public string?  BaseUnit { get; set; }
        public bool     IsSachetProduct { get; set; }
        public decimal  SachetsPerBag { get; set; }
        public decimal  OpeningBase { get; set; }
        public decimal  StockInBase { get; set; }
        public decimal  StockOutBase { get; set; }
        public decimal  ClosingBase { get; set; }
        public decimal  OpeningBags { get; set; }
        public decimal  ClosingBags { get; set; }
        public decimal  UnitCost { get; set; }
        public decimal  ClosingValue { get; set; }
        public int      MovementCount { get; set; }
    }

    // Migration 221 — the movements behind one product's figures. RunningBase
    // is seeded from the same opening the row above reports, so the last entry
    // lands exactly on that row's closing.
    public class WaterInventoryTrackerMovementRow
    {
        public int      StockTxnId { get; set; }
        public DateTime CreatedDate { get; set; }
        public string   TxnType { get; set; } = string.Empty;
        public string   MovementLabel { get; set; } = string.Empty;
        public decimal  BaseQuantity { get; set; }
        public decimal  QuantityBags { get; set; }
        public decimal  RunningBase { get; set; }
        public decimal? UnitCost { get; set; }
        public string?  Note { get; set; }
        public string?  CreatedBy { get; set; }
    }

    // Migration 068 — currency + display settings on the Farms row.
    public class WaterFarmSettingsModel
    {
        public string FarmId { get; set; } = string.Empty;
        public string Name { get; set; } = string.Empty;
        public string CurrencyCode { get; set; } = "GHS";
        public string CurrencySymbol { get; set; } = "GHC";
        public bool ShowCurrencySymbol { get; set; } = true;
    }

    public class WaterFarmSettingsCurrencyRequest
    {
        public string CurrencyCode { get; set; } = "GHS";
        public string CurrencySymbol { get; set; } = "GHC";
        public bool ShowCurrencySymbol { get; set; } = true;
    }
}
