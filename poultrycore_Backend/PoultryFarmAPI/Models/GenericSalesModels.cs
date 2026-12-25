using System.ComponentModel.DataAnnotations;

namespace PoultryFarmAPIWeb.Models
{
    // =========================================================================
    // String constants for the workflow state machines and the open enum
    // columns. Same approach as Phase 2 — strings everywhere, validated at
    // the boundary.
    // =========================================================================
    public static class GenericCustomerLedgerTransactionTypes
    {
        public const string OpeningBalance   = "OpeningBalance";
        public const string SaleDebit        = "SaleDebit";
        public const string PaymentCredit    = "PaymentCredit";
        public const string RefundDebit      = "RefundDebit";
        public const string AdjustmentDebit  = "AdjustmentDebit";
        public const string AdjustmentCredit = "AdjustmentCredit";
        public const string BadDebtWriteOff  = "BadDebtWriteOff";
    }

    public static class GenericCustomerPaymentStatus
    {
        public const string Draft     = "Draft";
        public const string Approved  = "Approved";
        public const string Cancelled = "Cancelled";
    }

    public static class GenericSaleStatus
    {
        public const string Draft     = "Draft";
        public const string Approved  = "Approved";
        public const string Cancelled = "Cancelled";
        public const string Refunded  = "Refunded";
    }

    public static class GenericSalePaymentStatus
    {
        public const string Paid      = "Paid";
        public const string Partial   = "Partial";
        public const string Unpaid    = "Unpaid";
        public const string Refunded  = "Refunded";
        public const string Cancelled = "Cancelled";
    }

    public static class GenericSaleItemTypes
    {
        public const string Product = "Product";
        public const string Service = "Service";
    }

    public static class GenericCashTransactionTypes
    {
        public const string CashIn       = "CashIn";
        public const string CashOut      = "CashOut";
        public const string TransferIn   = "TransferIn";
        public const string TransferOut  = "TransferOut";
        public const string Adjustment   = "Adjustment";
    }

    // =========================================================================
    // Customers
    // =========================================================================
    public class GenericCustomerModel
    {
        [Key]
        public int GenericCustomerId { get; set; }

        [Required]
        public string FarmId { get; set; } = string.Empty;

        [Required]
        [StringLength(200)]
        public string CustomerName { get; set; } = string.Empty;

        [Required]
        [StringLength(40)]
        public string CustomerType { get; set; } = "Individual";

        [StringLength(50)]
        public string? PhoneNumber { get; set; }

        [EmailAddress]
        [StringLength(150)]
        public string? Email { get; set; }

        [StringLength(255)]
        public string? Location { get; set; }

        [StringLength(500)]
        public string? Address { get; set; }

        [Range(0, double.MaxValue)]
        public decimal CreditLimit { get; set; }

        [Range(0, int.MaxValue)]
        public int PaymentTermsDays { get; set; }

        public decimal OpeningBalance { get; set; }
        public decimal CurrentBalance { get; set; }

        public int? AssignedStaffId { get; set; }

        public bool IsActive { get; set; } = true;
        public bool IsDeleted { get; set; }

        [StringLength(1000)]
        public string? Notes { get; set; }

        // Student extension fields (migration 365). Nullable — only for schools.
        public DateTime? DateOfBirth { get; set; }
        [StringLength(50)]
        public string? AdmissionNumber { get; set; }
        [StringLength(100)]
        public string? ClassOrGrade { get; set; }
        [StringLength(200)]
        public string? GuardianName { get; set; }
        [StringLength(50)]
        public string? GuardianPhone { get; set; }
        [StringLength(150)]
        public string? GuardianEmail { get; set; }
        public DateTime? EnrollmentDate { get; set; }
        [StringLength(20)]
        public string? Gender { get; set; }

        // Filled by the controller from auth context. Not validated.
        public string? CreatedBy { get; set; }

        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
    }

    public class GenericCustomerLedgerEntryModel
    {
        public long GenericCustomerLedgerId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public int GenericCustomerId { get; set; }
        public DateTime TransactionDate { get; set; }
        public string TransactionType { get; set; } = string.Empty;
        public int? SaleId { get; set; }
        public int? PaymentId { get; set; }
        public decimal DebitAmount { get; set; }
        public decimal CreditAmount { get; set; }
        public decimal BalanceAfterTransaction { get; set; }
        public string? Description { get; set; }
        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
    }

    public class GenericCustomerOwingRowModel
    {
        public int GenericCustomerId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public string CustomerName { get; set; } = string.Empty;
        public string? CustomerType { get; set; }
        public string? PhoneNumber { get; set; }
        public decimal CreditLimit { get; set; }
        public decimal CurrentBalance { get; set; }
        public bool IsOverLimit { get; set; }
    }

    // =========================================================================
    // Customer payments
    // =========================================================================
    public class GenericCustomerPaymentModel
    {
        [Key]
        public int GenericCustomerPaymentId { get; set; }

        [Required]
        public string FarmId { get; set; } = string.Empty;

        [Required]
        public int GenericCustomerId { get; set; }

        public string? CustomerName { get; set; }   // populated by SP

        public DateTime PaymentDate { get; set; }

        [Range(0.01, double.MaxValue)]
        public decimal Amount { get; set; }

        [Required]
        [StringLength(40)]
        public string PaymentMethod { get; set; } = "Cash";

        public int? GenericCashAccountId { get; set; }
        public int? ReceivedByStaffId { get; set; }
        public int? LinkedSaleId { get; set; }

        [StringLength(20)]
        public string Status { get; set; } = GenericCustomerPaymentStatus.Draft;

        [StringLength(1000)]
        public string? Notes { get; set; }

        public string? CreatedBy { get; set; }
        public string? ApprovedBy { get; set; }
        public DateTime? ApprovedAt { get; set; }

        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
    }

    // =========================================================================
    // Cash transactions
    // =========================================================================
    public class GenericCashTransactionModel
    {
        public long GenericCashTransactionId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public int GenericCashAccountId { get; set; }
        public string? AccountName { get; set; }
        public DateTime TransactionDate { get; set; }
        public string TransactionType { get; set; } = string.Empty;
        public string? SourceType { get; set; }
        public int? SourceId { get; set; }
        public decimal Amount { get; set; }   // signed
        public decimal BalanceAfterTransaction { get; set; }
        public string? Description { get; set; }
        public string? CreatedBy { get; set; }
        public string? ApprovedBy { get; set; }
        public DateTime? ApprovedAt { get; set; }
        public DateTime CreatedAt { get; set; }

        // Slice 1 (foundation): status + reversal linkage.
        public string Status { get; set; } = "Approved";   // Pending | Approved | Reversed | Cancelled
        public long? ReversalOfTransactionId { get; set; }
        public string? ReversedBy { get; set; }
        public DateTime? ReversedAt { get; set; }
        public string? Notes { get; set; }
    }

    public class GenericCashAdjustmentRequest
    {
        [Required]
        public int GenericCashAccountId { get; set; }

        // Signed: + cash in, - cash out
        [Required]
        public decimal Amount { get; set; }

        [Required]
        [StringLength(500)]
        public string Reason { get; set; } = string.Empty;

        public DateTime? TransactionDate { get; set; }
    }

    // Typed money-in / money-out movement (owner contribution/withdrawal, loan
    // received/repayment, supplier/customer refund, other income/cash-out).
    // Direction is implied by the endpoint; Amount is always a positive magnitude.
    public class GenericCashMovementRequest
    {
        [Required]
        public int GenericCashAccountId { get; set; }

        // CashIn:  OwnerContribution | LoanReceived | SupplierRefund | OtherIncome
        // CashOut: OwnerWithdrawal   | LoanRepayment | CustomerRefund | OtherCashOut
        [Required]
        [StringLength(40)]
        public string MovementType { get; set; } = string.Empty;

        [Required]
        [Range(0.01, double.MaxValue)]
        public decimal Amount { get; set; }

        [StringLength(500)]
        public string? Description { get; set; }

        [StringLength(200)]
        public string? Reference { get; set; }

        public DateTime? TransactionDate { get; set; }

        // Optional link to a source record (enables duplicate-post protection).
        public int? SourceId { get; set; }
    }

    public static class GenericCashMovementTypes
    {
        public static readonly string[] CashIn  = { "OwnerContribution", "LoanReceived", "SupplierRefund", "OtherIncome" };
        public static readonly string[] CashOut = { "OwnerWithdrawal", "LoanRepayment", "CustomerRefund", "OtherCashOut" };
    }

    // Reconcile a cash account against a physical/bank count. The difference is
    // posted as a ReconciliationAdjustment cash transaction.
    public class GenericCashReconciliationRequest
    {
        [Required]
        public int GenericCashAccountId { get; set; }

        [Required]
        public decimal ActualBalance { get; set; }

        public DateTime? ReconciliationDate { get; set; }

        [StringLength(500)]
        public string? Reason { get; set; }

        [StringLength(1000)]
        public string? Notes { get; set; }
    }

    public class GenericCashReconciliationModel
    {
        public int GenericCashReconciliationId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public int GenericCashAccountId { get; set; }
        public string? AccountName { get; set; }
        public DateTime ReconciliationDate { get; set; }
        public decimal SystemBalance { get; set; }
        // Null while a draft has no figure yet; 0 is a real count (migration 456).
        public decimal? ActualBalance { get; set; }
        public decimal Difference { get; set; }
        public long? AdjustmentTransactionId { get; set; }
        public string? Reason { get; set; }
        public string? Notes { get; set; }
        // Draft | Posted | Reversed (migration 456; older 'Approved' rows became Posted).
        public string Status { get; set; } = "Draft";
        public string? RequestedBy { get; set; }
        public string? ApprovedBy { get; set; }
        public DateTime CreatedAt { get; set; }

        public string? AccountType { get; set; }
        public string? ReferenceNo { get; set; }
        public decimal? SystemBalanceCached { get; set; }
        public long? ReversalTransactionId { get; set; }
        public string? CreatedBy { get; set; }
        public DateTime? UpdatedAt { get; set; }
        public string? PostedBy { get; set; }
        public DateTime? PostedAt { get; set; }
        public string? ReversedBy { get; set; }
        public DateTime? ReversedAt { get; set; }
        public string? ReversalReason { get; set; }
    }

    // Draft cash count (create / edit). Saving moves no money; posting does.
    public class GenericCashCountInput
    {
        public int GenericCashAccountId { get; set; }
        public DateTime? ReconciliationDate { get; set; }
        public decimal? ActualBalance { get; set; }
        [StringLength(500)]
        public string? Reason { get; set; }
        [StringLength(1000)]
        public string? Notes { get; set; }
    }

    public class GenericCashCountReverseRequest
    {
        [Required, StringLength(500, MinimumLength = 3)]
        public string Reason { get; set; } = string.Empty;
    }

    // Per-account status for the Reconciliation page (spgenericcashreconciliation_getaccountstatus).
    public class GenericCashAccountCountStatusModel
    {
        public int GenericCashAccountId { get; set; }
        public string AccountName { get; set; } = string.Empty;
        public string? AccountType { get; set; }
        public bool IsActive { get; set; }
        public decimal CurrentBalance { get; set; }
        public decimal LedgerBalance { get; set; }
        public decimal CacheDrift { get; set; }
        public DateTime? LastReconciledAt { get; set; }
        public decimal? LastReconciledBalance { get; set; }
        public int? DaysSinceReconciled { get; set; }
        public int UnclearedCount { get; set; }
        public decimal UnclearedAmount { get; set; }
        public int? OpenDraftId { get; set; }
    }

    // Company default cash-account mappings (key -> account).
    public class GenericCashAccountDefaultRequest
    {
        [Required]
        [StringLength(40)]
        public string DefaultKey { get; set; } = string.Empty;

        [Required]
        public int GenericCashAccountId { get; set; }
    }

    public class GenericCashAccountDefaultModel
    {
        public string FarmId { get; set; } = string.Empty;
        public string DefaultKey { get; set; } = string.Empty;
        public int GenericCashAccountId { get; set; }
        public string? AccountName { get; set; }
        public string? AccountType { get; set; }
        public DateTime UpdatedAt { get; set; }
    }

    // Multi-method payment allocation for a single source (sale/purchase/expense...).
    public class GenericCashAllocationItem
    {
        [Required]
        [StringLength(20)]
        public string PaymentMethod { get; set; } = string.Empty;

        [Required]
        [Range(0.01, double.MaxValue)]
        public decimal Amount { get; set; }

        [Required]
        public int GenericCashAccountId { get; set; }

        [StringLength(200)]
        public string? Reference { get; set; }

        [StringLength(500)]
        public string? Notes { get; set; }
    }

    public class GenericCashAllocationsRequest
    {
        [Required]
        [StringLength(40)]
        public string SourceType { get; set; } = string.Empty;

        [Required]
        public int SourceId { get; set; }

        // CashIn | CashOut
        [Required]
        [StringLength(10)]
        public string Direction { get; set; } = "CashIn";

        public DateTime? TransactionDate { get; set; }

        [Required]
        [MinLength(1)]
        public List<GenericCashAllocationItem> Allocations { get; set; } = new();
    }

    // Account header totals for the account-details page (running balance comes
    // from each transaction's BalanceAfterTransaction).
    public class GenericCashAccountDetailsModel
    {
        public int GenericCashAccountId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public string AccountName { get; set; } = string.Empty;
        public string AccountType { get; set; } = string.Empty;
        public decimal OpeningBalance { get; set; }
        public decimal CurrentBalance { get; set; }
        public string NegativeBalancePolicy { get; set; } = "DoNotAllow";
        public decimal NegativeBalanceLimit { get; set; }
        public bool IsActive { get; set; }
        public DateTime? LastReconciledAt { get; set; }
        public decimal? LastReconciledBalance { get; set; }
        public decimal TotalMoneyIn { get; set; }
        public decimal TotalMoneyOut { get; set; }
        public decimal TransferIn { get; set; }
        public decimal TransferOut { get; set; }
        public decimal TotalAdjustments { get; set; }
        public decimal LedgerBalance { get; set; }
        public int UnreconciledCount { get; set; }
    }

    // One row per account: stored balance vs ledger sum, with any drift.
    public class GenericCashLedgerReportRow
    {
        public int GenericCashAccountId { get; set; }
        public string AccountName { get; set; } = string.Empty;
        public string AccountType { get; set; } = string.Empty;
        public decimal CurrentBalance { get; set; }
        public decimal LedgerBalance { get; set; }
        public decimal Discrepancy { get; set; }
        public DateTime? LastReconciledAt { get; set; }
        public bool IsActive { get; set; }
    }

    // =========================================================================
    // Sales
    // =========================================================================
    public class GenericSaleItemModel
    {
        [Key]
        public int GenericSaleItemId { get; set; }
        public int GenericSaleId { get; set; }
        public string FarmId { get; set; } = string.Empty;

        [Required]
        [StringLength(10)]
        public string ItemType { get; set; } = GenericSaleItemTypes.Product;

        public int? GenericProductId { get; set; }
        public int? GenericServiceId { get; set; }

        [StringLength(500)]
        public string? Description { get; set; }

        [Range(0.0001, double.MaxValue)]
        public decimal Quantity { get; set; }

        [Range(0, double.MaxValue)]
        public decimal UnitPrice { get; set; }

        [Range(0, double.MaxValue)]
        public decimal DiscountAmount { get; set; }

        public decimal LineTotal { get; set; }   // computed by DB

        public decimal? CostAmount { get; set; }

        [StringLength(500)]
        public string? Notes { get; set; }

        // Sale unit (476): e.g. "pack", "carton" — stock deducts quantity * unitfactor
        [StringLength(50)]
        public string? SaleUnit { get; set; }
        public decimal UnitFactor { get; set; } = 1;

        // Line-level tax (629)
        [StringLength(30)]
        public string? TaxMode { get; set; }
        public int? TaxProfileId { get; set; }
        public decimal TaxRate { get; set; }
        public decimal TaxAmount { get; set; }
        public bool TaxInclusive { get; set; }

        /// <summary>705: which batches ([{batchId, quantity}]) or items ([{unitId}]) the line sells. Passed through as JSON.</summary>
        public System.Text.Json.JsonElement? Tracking { get; set; }
        /// <summary>705: the item's tracking method (read only).</summary>
        public string? TrackingMethod { get; set; }
        /// <summary>713: batch/expiry or identifiers that left on this line (never cost)</summary>
        public System.Text.Json.JsonElement? TrackingLabels { get; set; }
    }

    public class GenericSaleModel
    {
        [Key]
        public int GenericSaleId { get; set; }

        [Required]
        public string FarmId { get; set; } = string.Empty;

        public DateTime SaleDate { get; set; }

        public int? GenericCustomerId { get; set; }
        public string? CustomerName { get; set; }

        public int? BranchId { get; set; }

        [Required]
        [StringLength(30)]
        public string SalesType { get; set; } = "WalkInSale";

        [StringLength(30)]
        public string? SalesChannel { get; set; }

        public int? SalespersonStaffId { get; set; }

        public decimal SubtotalAmount { get; set; }
        public decimal DiscountAmount { get; set; }
        public decimal TaxAmount { get; set; }
        public decimal TotalAmount { get; set; }
        public decimal AmountPaid { get; set; }
        public decimal Balance { get; set; }

        [StringLength(20)]
        public string PaymentStatus { get; set; } = GenericSalePaymentStatus.Unpaid;

        [StringLength(20)]
        public string? PaymentMethod { get; set; }

        public int? GenericCashAccountId { get; set; }

        [StringLength(60)]
        public string? ReceiptNumber { get; set; }
        /// <summary>530: customer credit applied on the (Draft) sale, so an edit keeps it.</summary>
        public decimal ApplyCreditAmount { get; set; }

        [StringLength(20)]
        public string Status { get; set; } = GenericSaleStatus.Draft;

        [StringLength(1000)]
        public string? Notes { get; set; }

        public string? CreatedBy { get; set; }
        public string? ApprovedBy { get; set; }
        public DateTime? ApprovedAt { get; set; }
        public string? CancelledBy { get; set; }
        public DateTime? CancelledAt { get; set; }
        [StringLength(500)]
        public string? CancellationReason { get; set; }

        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
        public bool IsDeleted { get; set; }

        /// <summary>484: set when the sale was reversed (483); its status is then 'Cancelled'.
        /// Only the list returns it; null elsewhere and on a database without 484.</summary>
        public int? SaleReversalId { get; set; }

        /// <summary>485: on a correcting sale, the reversed sale it replaces.</summary>
        public int? CorrectsSaleId { get; set; }

        /// <summary>485: on a reversed sale, the live sale that corrects it (null = can still be reposted).</summary>
        public int? CorrectedBySaleId { get; set; }
        /// <summary>740: how many receipts / pictures are attached. List only; null before 740.</summary>
        public int? ReceiptCount { get; set; }

        public List<GenericSaleItemModel> Items { get; set; } = new();
    }

    // Used by POST /sales — bundles header + items.
    public class GenericSaleCreateRequest
    {
        /// <summary>483: optional project split, saved with the sale. {"projectId": n|null} or {"lines": [[{projectId, quantity|amount|share}], ...]}.</summary>
        public System.Text.Json.JsonElement? Projects { get; set; }

        public DateTime? SaleDate { get; set; }
        public int? GenericCustomerId { get; set; }
        public int? BranchId { get; set; }

        [StringLength(30)]
        public string SalesType { get; set; } = "WalkInSale";

        [StringLength(30)]
        public string? SalesChannel { get; set; }

        public int? SalespersonStaffId { get; set; }

        [Range(0, double.MaxValue)]
        public decimal HeaderDiscountAmount { get; set; }

        [Range(0, double.MaxValue)]
        public decimal TaxAmount { get; set; }

        [Range(0, double.MaxValue)]
        public decimal AmountPaid { get; set; }

        [StringLength(20)]
        public string? PaymentMethod { get; set; }

        public int? GenericCashAccountId { get; set; }

        [StringLength(60)]
        public string? ReceiptNumber { get; set; }

        [StringLength(1000)]
        public string? Notes { get; set; }

        [Range(0, double.MaxValue)]
        public decimal ApplyCreditAmount { get; set; }

        [MinLength(1, ErrorMessage = "Sale must have at least one item.")]
        public List<GenericSaleItemModel> Items { get; set; } = new();

        /// <summary>485: Correct sale / Edit &amp; repost -- the reversed sale this one replaces.</summary>
        public int? CorrectsSaleId { get; set; }

        /// <summary>669: Per-sale tax-inclusive override. When set, overrides the company default.</summary>
        public bool? TaxInclusive { get; set; }
    }

    public class GenericSaleCancelRequest
    {
        [StringLength(500)]
        public string? Reason { get; set; }
    }

    public class GenericSaleRefundRequest
    {
        [StringLength(500)]
        public string? Reason { get; set; }
    }
}
