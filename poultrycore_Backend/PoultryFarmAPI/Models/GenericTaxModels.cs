using System.ComponentModel.DataAnnotations;

namespace PoultryFarmAPIWeb.Models
{
    // =========================================================================
    // Tax configuration constants
    // =========================================================================
    public static class GenericTaxRegimes
    {
        public const string None      = "None";
        public const string VAT       = "VAT";
        public const string GST       = "GST";
        public const string SalesTax  = "SalesTax";
        public const string Multiple  = "Multiple";
        public const string Custom    = "Custom";
    }

    public static class GenericTaxModes
    {
        public const string CompanyDefault = "CompanyDefault";
        public const string Profile        = "Profile";
        public const string CustomRate     = "CustomRate";
        public const string ZeroRated      = "ZeroRated";
        public const string Exempt         = "Exempt";
        public const string OutsideScope   = "OutsideScope";
        public const string Manual         = "Manual";
        public const string NotConfigured  = "NotConfigured";
    }

    public static class GenericTaxRecoverability
    {
        public const string FullyRecoverable      = "FullyRecoverable";
        public const string NonRecoverable         = "NonRecoverable";
        public const string PartiallyRecoverable   = "PartiallyRecoverable";
        public const string RequiresReview         = "RequiresReview";
        public const string NotApplicable          = "NotApplicable";
    }

    public static class GenericTaxProfileTypes
    {
        public const string Standard     = "Standard";
        public const string ZeroRated    = "ZeroRated";
        public const string Exempt       = "Exempt";
        public const string OutsideScope = "OutsideScope";
        public const string Manual       = "Manual";
    }

    // =========================================================================
    // Tax Authority
    // =========================================================================
    public class GenericTaxAuthorityModel
    {
        public int GenericTaxAuthorityId { get; set; }
        public string FarmId { get; set; } = string.Empty;

        [Required] [StringLength(200)]
        public string AuthorityName { get; set; } = string.Empty;

        [StringLength(100)]
        public string? Country { get; set; }

        [StringLength(200)]
        public string? Jurisdiction { get; set; }

        [StringLength(500)]
        public string? ContactInfo { get; set; }

        [StringLength(500)]
        public string? ReferenceInfo { get; set; }

        public bool IsActive { get; set; } = true;
        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
    }

    // =========================================================================
    // Tax Registration
    // =========================================================================
    public class GenericTaxRegistrationModel
    {
        public int GenericTaxRegistrationId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public int GenericTaxAuthorityId { get; set; }
        public string? AuthorityName { get; set; }

        [Required] [StringLength(100)]
        public string RegistrationNumber { get; set; } = string.Empty;

        [StringLength(200)]
        public string? TaxTypes { get; set; }

        [StringLength(10)]
        public string? ReportingCurrency { get; set; }

        [StringLength(30)]
        public string ReportingFrequency { get; set; } = "Monthly";

        public bool IsActive { get; set; } = true;
        public DateTime? EffectiveFrom { get; set; }
        public DateTime? EffectiveTo { get; set; }

        [StringLength(500)]
        public string? ContactInfo { get; set; }

        [StringLength(1000)]
        public string? Notes { get; set; }

        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
    }

    // =========================================================================
    // Tax Profile
    // =========================================================================
    public class GenericTaxProfileComponentModel
    {
        public int GenericTaxProfileComponentId { get; set; }

        [Required] [StringLength(100)]
        public string ComponentName { get; set; } = string.Empty;

        public decimal TaxRate { get; set; }
        public int CalculationOrder { get; set; } = 1;

        [StringLength(30)]
        public string CalculationBasis { get; set; } = "Independent";

        public bool IsActive { get; set; } = true;
    }

    public class GenericTaxProfileModel
    {
        public int GenericTaxProfileId { get; set; }
        public string FarmId { get; set; } = string.Empty;

        [Required] [StringLength(200)]
        public string ProfileName { get; set; } = string.Empty;

        [StringLength(30)]
        public string ProfileType { get; set; } = GenericTaxProfileTypes.Standard;

        public bool TaxInclusive { get; set; }
        public bool SalesApplicable { get; set; } = true;
        public bool PurchaseApplicable { get; set; } = true;
        public bool ExpenseApplicable { get; set; } = true;

        [StringLength(30)]
        public string DefaultRecoverability { get; set; } = GenericTaxRecoverability.FullyRecoverable;

        public decimal DefaultRecoveryPercent { get; set; } = 100;

        public int? GenericTaxAuthorityId { get; set; }
        public string? AuthorityName { get; set; }
        public int? GenericTaxRegistrationId { get; set; }
        public string? RegistrationNumber { get; set; }

        [StringLength(60)]
        public string? TaxClassification { get; set; }

        public bool IsActive { get; set; } = true;

        [StringLength(1000)]
        public string? Notes { get; set; }

        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }

        public List<GenericTaxProfileComponentModel> Components { get; set; } = new();
    }

    // =========================================================================
    // Tax Profile Version (effective-dated)
    // =========================================================================
    public class GenericTaxProfileVersionModel
    {
        public int GenericTaxProfileVersionId { get; set; }
        public int GenericTaxProfileId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public DateTime EffectiveFrom { get; set; }
        public DateTime? EffectiveTo { get; set; }
        public string RateSnapshot { get; set; } = "[]";
        public string? ChangedBy { get; set; }
        public string? ChangeReason { get; set; }
        public DateTime CreatedAt { get; set; }
    }

    // =========================================================================
    // Company Tax Settings
    // =========================================================================
    public class GenericCompanyTaxSettingsModel
    {
        public int GenericCompanyTaxSettingsId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public bool TaxEnabled { get; set; }
        public string TaxRegime { get; set; } = GenericTaxRegimes.None;
        public bool TaxRegistered { get; set; }

        public int? DefaultSalesTaxProfileId { get; set; }
        public string? SalesProfileName { get; set; }
        public int? DefaultPurchaseTaxProfileId { get; set; }
        public string? PurchaseProfileName { get; set; }
        public int? DefaultExpenseTaxProfileId { get; set; }
        public string? ExpenseProfileName { get; set; }

        public string DefaultPricingMethod { get; set; } = "TaxExclusive";
        public string DefaultRecoverability { get; set; } = GenericTaxRecoverability.FullyRecoverable;
        public decimal DefaultRecoveryPercent { get; set; } = 100;
        public string TaxReportingBasis { get; set; } = "Invoice";
        public string ReportingFrequency { get; set; } = "Monthly";
        public int FilingDeadlineDays { get; set; } = 30;
        public int PaymentDeadlineDays { get; set; } = 30;
        public string TaxRoundingRule { get; set; } = "HalfUp";
        public string TaxRoundingLevel { get; set; } = "PerLine";

        [StringLength(1000)]
        public string? Notes { get; set; }

        public string? ChangedBy { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
    }

    public class GenericCompanyTaxSettingsSaveRequest
    {
        public bool TaxEnabled { get; set; }
        public string TaxRegime { get; set; } = GenericTaxRegimes.None;
        public bool TaxRegistered { get; set; }
        public int? DefaultSalesTaxProfileId { get; set; }
        public int? DefaultPurchaseTaxProfileId { get; set; }
        public int? DefaultExpenseTaxProfileId { get; set; }
        public string DefaultPricingMethod { get; set; } = "TaxExclusive";
        public string DefaultRecoverability { get; set; } = GenericTaxRecoverability.FullyRecoverable;
        public decimal DefaultRecoveryPercent { get; set; } = 100;
        public string TaxReportingBasis { get; set; } = "Invoice";
        public string ReportingFrequency { get; set; } = "Monthly";
        public int FilingDeadlineDays { get; set; } = 30;
        public int PaymentDeadlineDays { get; set; } = 30;
        public string TaxRoundingRule { get; set; } = "HalfUp";
        public string TaxRoundingLevel { get; set; } = "PerLine";
        public string? Notes { get; set; }
    }

    // =========================================================================
    // Product / Service Tax Config
    // =========================================================================
    public class GenericProductTaxConfigModel
    {
        public int GenericProductTaxConfigId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public int GenericProductId { get; set; }
        public string? ProductName { get; set; }

        public string SalesTaxMode { get; set; } = GenericTaxModes.CompanyDefault;
        public int? SalesTaxProfileId { get; set; }
        public string? SalesProfileName { get; set; }
        public decimal? SalesCustomRate { get; set; }
        public string? SalesTaxClassification { get; set; }

        public string PurchaseTaxMode { get; set; } = GenericTaxModes.CompanyDefault;
        public int? PurchaseTaxProfileId { get; set; }
        public string? PurchaseProfileName { get; set; }
        public decimal? PurchaseCustomRate { get; set; }

        public string RecoverabilityMode { get; set; } = GenericTaxModes.CompanyDefault;
        public decimal? RecoveryPercent { get; set; }

        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
    }

    public class GenericProductTaxConfigSaveRequest
    {
        [Required]
        public int GenericProductId { get; set; }
        public string SalesTaxMode { get; set; } = GenericTaxModes.CompanyDefault;
        public int? SalesTaxProfileId { get; set; }
        public decimal? SalesCustomRate { get; set; }
        public string? SalesTaxClassification { get; set; }
        public string PurchaseTaxMode { get; set; } = GenericTaxModes.CompanyDefault;
        public int? PurchaseTaxProfileId { get; set; }
        public decimal? PurchaseCustomRate { get; set; }
        public string RecoverabilityMode { get; set; } = GenericTaxModes.CompanyDefault;
        public decimal? RecoveryPercent { get; set; }
    }

    public class GenericServiceTaxConfigSaveRequest
    {
        [Required]
        public int GenericServiceId { get; set; }
        public string SalesTaxMode { get; set; } = GenericTaxModes.CompanyDefault;
        public int? SalesTaxProfileId { get; set; }
        public decimal? SalesCustomRate { get; set; }
        public string? SalesTaxClassification { get; set; }
        public string PurchaseTaxMode { get; set; } = GenericTaxModes.CompanyDefault;
        public int? PurchaseTaxProfileId { get; set; }
        public decimal? PurchaseCustomRate { get; set; }
        public string RecoverabilityMode { get; set; } = GenericTaxModes.CompanyDefault;
        public decimal? RecoveryPercent { get; set; }
    }

    // =========================================================================
    // Resolved tax (from fngeneric_resolvetax)
    // =========================================================================
    public class GenericResolvedTaxModel
    {
        public string ResolvedMode { get; set; } = GenericTaxModes.NotConfigured;
        public int? ResolvedProfileId { get; set; }
        public decimal ResolvedRate { get; set; }
        public bool TaxInclusive { get; set; }
        public string Recoverability { get; set; } = GenericTaxRecoverability.FullyRecoverable;
        public decimal RecoveryPercent { get; set; } = 100;
        public string? ProfileName { get; set; }
        public string? ProfileType { get; set; }
        public string Components { get; set; } = "[]";
    }

    // =========================================================================
    // Tax Payment Request (631)
    // =========================================================================
    public class GenericTaxPaymentRequest
    {
        public string PaymentType { get; set; } = "Payment"; // Payment or Refund
        public int? TaxAuthorityId { get; set; }
        public int? TaxRegistrationId { get; set; }
        public DateTime? ReportingPeriodStart { get; set; }
        public DateTime? ReportingPeriodEnd { get; set; }
        [Required] [Range(0.01, double.MaxValue)]
        public decimal PaymentAmount { get; set; }
        [Required]
        public DateTime PaymentDate { get; set; }
        public string? PaymentMethod { get; set; }
        public int? GenericCashAccountId { get; set; }
        public string? GovernmentReference { get; set; }
        public string? Notes { get; set; }
        // 692: Per-obligation allocations (optional — if null, uses legacy unallocated mode)
        public List<TaxPaymentAllocationItem>? Allocations { get; set; }
        // 692: Credit amount applied (non-cash) in this settlement
        public decimal CreditAmount { get; set; }
    }

    // 692: Individual allocation in a tax payment
    public class TaxPaymentAllocationItem
    {
        [Required] public long LedgerId { get; set; }
        [Required] [Range(0.01, double.MaxValue)]
        public decimal Amount { get; set; }
    }

    // 692: Payment reversal request
    public class TaxPaymentReversalRequest
    {
        public string? Reason { get; set; }
    }

    // =========================================================================
    // Opening Balance Request (634)
    // =========================================================================
    public class GenericTaxOpeningBalanceRequest
    {
        public int Id { get; set; }
        public string BalanceType { get; set; } = "Liability"; // Liability or Credit
        [Required] [Range(0.01, double.MaxValue)]
        public decimal Amount { get; set; }
        [Required] public DateTime EffectiveDate { get; set; }
        public string? Description { get; set; }
        public string? SupportingDocument { get; set; }
        public string? ReconciliationNotes { get; set; }
        public int? TaxAuthorityId { get; set; }
        public int? TaxRegistrationId { get; set; }
    }

    public class GenericTaxClassifyRequest
    {
        [Required] public string SourceType { get; set; } = "Purchase";
        [Required] public int SourceId { get; set; }
        [Required] public string Recoverability { get; set; } = "RequiresReview";
        public decimal RecoveryPercent { get; set; }
    }

    // =========================================================================
    // Tax Return Request (632)
    // =========================================================================
    public class GenericTaxReturnRequest
    {
        public int GenericTaxReturnId { get; set; }
        public int? TaxAuthorityId { get; set; }
        public int? TaxRegistrationId { get; set; }
        public string? TaxType { get; set; }
        [Required] public DateTime PeriodStart { get; set; }
        [Required] public DateTime PeriodEnd { get; set; }
        public DateTime? FilingDeadline { get; set; }
        public DateTime? PaymentDeadline { get; set; }
        public decimal Adjustments { get; set; }
        public decimal OpeningCredits { get; set; }
        public string? Notes { get; set; }
    }

    public class GenericTaxReturnFileRequest
    {
        public string? FilingReference { get; set; }
    }

    public class GenericTaxReturnStatusRequest
    {
        [Required] public string FilingStatus { get; set; } = "Draft";
    }

    // =========================================================================
    // Tax Summary (630)
    // =========================================================================
    public class GenericTaxSummaryModel
    {
        public decimal OutputTaxCharged { get; set; }
        public decimal OutputTaxCollected { get; set; }
        public decimal PurchaseTaxIncurred { get; set; }
        public decimal PurchaseTaxPaid { get; set; }
        public decimal RecoverableTax { get; set; }
        public decimal NonRecoverableTax { get; set; }
        public decimal TaxPaymentsMade { get; set; }
        public decimal OutstandingPayable { get; set; }
        public decimal AvailableCredits { get; set; }
    }
}
