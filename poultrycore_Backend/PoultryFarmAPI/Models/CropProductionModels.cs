namespace PoultryFarmAPIWeb.Models
{
    // ================================================================
    // 668: Crop Production & Harvest Management — Foundation Models
    // ================================================================

    public class GenericFarmModel
    {
        public int GenericFarmId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public string FarmName { get; set; } = string.Empty;
        public string? Location { get; set; }
        public decimal? FarmSize { get; set; }
        public string AreaUnit { get; set; } = "acres";
        public string? Description { get; set; }
        public bool IsActive { get; set; } = true;
        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
    }

    public class GenericFieldModel
    {
        public int GenericFieldId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public int? GenericFarmId { get; set; }
        public string? FarmName { get; set; }
        public string FieldName { get; set; } = string.Empty;
        public string? Location { get; set; }
        public decimal? FieldSize { get; set; }
        public string AreaUnit { get; set; } = "acres";
        public string? SoilType { get; set; }
        public string? Description { get; set; }
        public bool IsActive { get; set; } = true;
        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
    }

    public class GenericProductionCycleModel
    {
        public int GenericProductionCycleId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public string CycleName { get; set; } = string.Empty;
        public int? GenericProductId { get; set; }
        public string? ProductName { get; set; }
        public int? GenericFarmId { get; set; }
        public string? FarmName { get; set; }
        public int? GenericFieldId { get; set; }
        public string? FieldName { get; set; }
        public int? GenericProjectId { get; set; }
        public string? CropVariety { get; set; }
        public string HarvestMethod { get; set; } = "Single";
        public DateTime? ProductionStartDate { get; set; }
        public DateTime? PlantingDate { get; set; }
        public DateTime? ExpectedHarvestStartDate { get; set; }
        public DateTime? ExpectedCompletionDate { get; set; }
        public decimal? ProductionArea { get; set; }
        public string AreaUnit { get; set; } = "acres";
        public decimal? ExpectedTotalYield { get; set; }
        public string YieldUnit { get; set; } = "kg";
        public decimal EstimatedProductionBudget { get; set; }
        public string CostingMethod { get; set; } = "Automatic";
        public string CostRecognitionPolicy { get; set; } = "ExpenseAsIncurred";
        public string? ContinuousPeriodType { get; set; }
        public decimal ActualTotalYield { get; set; }
        public decimal ActualTotalCost { get; set; }
        public decimal CostPerUnit { get; set; }
        public string Status { get; set; } = "Draft";
        public int? ResponsibleStaffId { get; set; }
        public string? Notes { get; set; }
        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
        public DateTime? CompletedAt { get; set; }
        public DateTime? FinalizedAt { get; set; }
        public string? FinalizedBy { get; set; }
        // Aggregates from SP
        public decimal TotalCosts { get; set; }
        public decimal TotalHarvested { get; set; }
        public int HarvestCount { get; set; }
    }

    public class GenericProductionCostModel
    {
        public int GenericProductionCostId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public int GenericProductionCycleId { get; set; }
        public string SourceType { get; set; } = "Manual";
        public int? SourceId { get; set; }
        public int? SourceLineId { get; set; }
        public string? Description { get; set; }
        public string? CostCategory { get; set; }
        public decimal CostAmount { get; set; }
        public decimal AllocatedAmount { get; set; }
        public string AllocationMethod { get; set; } = "Direct";
        public decimal? AllocationPercent { get; set; }
        public decimal TaxAmount { get; set; }
        public decimal RecoverableTax { get; set; }
        public decimal NonRecoverableTax { get; set; }
        public string RecognitionStatus { get; set; } = "Incurred";
        public decimal RecognizedAmount { get; set; }
        public decimal DeferredAmount { get; set; }
        public DateTime? ProductionPeriodStart { get; set; }
        public DateTime? ProductionPeriodEnd { get; set; }
        public DateTime? CostDate { get; set; }
        public string Status { get; set; } = "Active";
        public string? ApprovedBy { get; set; }
        public DateTime? ApprovedAt { get; set; }
        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
    }

    public class GenericProductionMaterialModel
    {
        public int GenericProductionMaterialId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public int GenericProductionCycleId { get; set; }
        public int GenericProductId { get; set; }
        public string? ProductName { get; set; }
        public int? GenericProjectId { get; set; }
        public decimal Quantity { get; set; }
        public string Unit { get; set; } = "kg";
        public decimal UnitFactor { get; set; } = 1;
        public decimal AcquisitionCost { get; set; }
        public decimal PreviouslyExpensedAmount { get; set; }
        public decimal DeferredAmount { get; set; }
        public DateTime? UsageDate { get; set; }
        public string? Purpose { get; set; }
        public string? Notes { get; set; }
        public string Status { get; set; } = "Draft";
        public string? ApprovedBy { get; set; }
        public DateTime? ApprovedAt { get; set; }
        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
    }

    public class CropDashboardModel
    {
        public int ActiveCycles { get; set; }
        public int DraftCycles { get; set; }
        public int CompletedCycles { get; set; }
        public decimal TotalProductionCost { get; set; }
        public decimal TotalHarvested { get; set; }
        public int CyclesRequiringReconciliation { get; set; }
        public decimal UnclassifiedCosts { get; set; }
    }
}
