using System.ComponentModel.DataAnnotations;

namespace PoultryFarmAPIWeb.Models
{
    // =========================================================================
    // Status / type constants for Phase 4
    // =========================================================================
    public static class GenericSupplierLedgerTransactionTypes
    {
        public const string OpeningBalance   = "OpeningBalance";
        public const string PurchaseCredit   = "PurchaseCredit";
        public const string ExpenseCredit    = "ExpenseCredit";
        public const string PaymentDebit     = "PaymentDebit";
        public const string AdjustmentDebit  = "AdjustmentDebit";
        public const string AdjustmentCredit = "AdjustmentCredit";
    }

    public static class GenericSupplierPaymentStatus
    {
        public const string Draft     = "Draft";
        public const string Approved  = "Approved";
        public const string Cancelled = "Cancelled";
    }

    public static class GenericPurchaseStatus
    {
        public const string Draft     = "Draft";
        public const string Approved  = "Approved";
        public const string Cancelled = "Cancelled";
    }

    public static class GenericPurchasePaymentStatus
    {
        public const string Paid    = "Paid";
        public const string Partial = "Partial";
        public const string Unpaid  = "Unpaid";
    }

    public static class GenericExpenseStatus
    {
        public const string Draft     = "Draft";
        public const string Submitted = "Submitted";
        public const string Approved  = "Approved";
        public const string Rejected  = "Rejected";
        public const string Cancelled = "Cancelled";
    }

    public static class GenericExpensePaymentMethods
    {
        public const string Cash   = "Cash";
        public const string MoMo   = "MoMo";
        public const string Bank   = "Bank";
        public const string Card   = "Card";
        public const string Credit = "Credit";
    }

    public static class GenericCashTransferStatus
    {
        public const string Draft     = "Draft";
        public const string Approved  = "Approved";
        public const string Cancelled = "Cancelled";
    }

    // =========================================================================
    // Suppliers
    // =========================================================================
    public class GenericSupplierModel
    {
        [Key]
        public int GenericSupplierId { get; set; }

        [Required]
        public string FarmId { get; set; } = string.Empty;

        [Required]
        [StringLength(200)]
        public string SupplierName { get; set; } = string.Empty;

        [Required]
        [StringLength(40)]
        public string SupplierType { get; set; } = "ProductSupplier";

        [StringLength(50)]
        public string? PhoneNumber { get; set; }

        [EmailAddress]
        [StringLength(150)]
        public string? Email { get; set; }

        [StringLength(255)]
        public string? Location { get; set; }

        [StringLength(500)]
        public string? Address { get; set; }

        [Range(0, int.MaxValue)]
        public int PaymentTermsDays { get; set; }

        public decimal OpeningBalance { get; set; }
        public decimal CurrentBalance { get; set; }

        public bool IsActive { get; set; } = true;
        public bool IsDeleted { get; set; }

        [StringLength(1000)]
        public string? Notes { get; set; }

        public string? CreatedBy { get; set; }

        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
    }

    public class GenericSupplierLedgerEntryModel
    {
        public long GenericSupplierLedgerId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public int GenericSupplierId { get; set; }
        public DateTime TransactionDate { get; set; }
        public string TransactionType { get; set; } = string.Empty;
        public int? PurchaseId { get; set; }
        public int? ExpenseId { get; set; }
        public int? PaymentId { get; set; }
        public decimal DebitAmount { get; set; }
        public decimal CreditAmount { get; set; }
        public decimal BalanceAfterTransaction { get; set; }
        public string? Description { get; set; }
        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
    }

    public class GenericSupplierOwedRowModel
    {
        public int GenericSupplierId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public string SupplierName { get; set; } = string.Empty;
        public string? SupplierType { get; set; }
        public string? PhoneNumber { get; set; }
        public int PaymentTermsDays { get; set; }
        public decimal CurrentBalance { get; set; }
    }

    public class GenericSupplierPaymentModel
    {
        [Key]
        public int GenericSupplierPaymentId { get; set; }

        [Required]
        public string FarmId { get; set; } = string.Empty;

        [Required]
        public int GenericSupplierId { get; set; }

        public string? SupplierName { get; set; }

        public DateTime PaymentDate { get; set; }

        [Range(0.01, double.MaxValue)]
        public decimal Amount { get; set; }

        [Required]
        [StringLength(40)]
        public string PaymentMethod { get; set; } = "Cash";

        public int? GenericCashAccountId { get; set; }
        public int? PaidByStaffId { get; set; }
        public int? LinkedPurchaseId { get; set; }
        public int? LinkedExpenseId { get; set; }

        [StringLength(20)]
        public string Status { get; set; } = GenericSupplierPaymentStatus.Draft;

        [StringLength(1000)]
        public string? Notes { get; set; }

        public string? CreatedBy { get; set; }
        public string? ApprovedBy { get; set; }
        public DateTime? ApprovedAt { get; set; }

        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
    }

    // Combined supplier payment: unions standalone payments + purchase initial payments (474)
    public class GenericSupplierPaymentCombinedModel
    {
        public int PaymentId { get; set; }
        public string Source { get; set; } = string.Empty;  // "SupplierPayment" or "PurchasePayment"
        public string FarmId { get; set; } = string.Empty;
        public int GenericSupplierId { get; set; }
        public string? SupplierName { get; set; }
        public DateTime PaymentDate { get; set; }
        public decimal Amount { get; set; }
        public string? PaymentMethod { get; set; }
        public int? GenericCashAccountId { get; set; }
        public int? LinkedPurchaseId { get; set; }
        public int? LinkedExpenseId { get; set; }
        public string? InvoiceNumber { get; set; }
        public string Status { get; set; } = string.Empty;
        public string? Notes { get; set; }
        public string? CreatedBy { get; set; }
        public string? ApprovedBy { get; set; }
        public DateTime? ApprovedAt { get; set; }
        public DateTime CreatedAt { get; set; }
    }

    // =========================================================================
    // Purchases
    // =========================================================================
    public class GenericPurchaseItemModel
    {
        [Key]
        public int GenericPurchaseItemId { get; set; }
        public int GenericPurchaseId { get; set; }
        public string FarmId { get; set; } = string.Empty;

        [Required]
        public int GenericProductId { get; set; }

        [StringLength(500)]
        public string? Description { get; set; }

        [Range(0.0001, double.MaxValue)]
        public decimal Quantity { get; set; }

        [Range(0, double.MaxValue)]
        public decimal UnitCost { get; set; }

        [Range(0, double.MaxValue)]
        public decimal DiscountAmount { get; set; }

        public decimal LineTotal { get; set; }   // computed by DB

        [StringLength(500)]
        public string? Notes { get; set; }

        /// <summary>Unit the line was bought in, e.g. "bag" (migration 472). Null = the product's base unit.</summary>
        [StringLength(50)]
        public string? PurchaseUnit { get; set; }

        /// <summary>Base units in one PurchaseUnit (1 bag = 50 kg -> 50). Stock rises by Quantity x UnitFactor.</summary>
        [Range(0.0001, double.MaxValue)]
        public decimal UnitFactor { get; set; } = 1;

        // Line-level tax (629)
        [StringLength(30)]
        public string? TaxMode { get; set; }
        public int? TaxProfileId { get; set; }
        public decimal TaxRate { get; set; }
        public decimal TaxAmount { get; set; }
        public bool TaxInclusive { get; set; }
        [StringLength(30)]
        public string? Recoverability { get; set; }
        public decimal RecoveryPercent { get; set; } = 100;
        public decimal RecoverableAmount { get; set; }
        public decimal NonRecoverableAmount { get; set; }

        /// <summary>704: a Batch / Serial line's breakdown while it is a draft
        /// (batches with quantities, or one entry per item). Passed through as JSON.</summary>
        public System.Text.Json.JsonElement? Tracking { get; set; }
        /// <summary>704: the item's tracking method (read only).</summary>
        public string? TrackingMethod { get; set; }
    }

    public class GenericPurchaseModel
    {
        [Key]
        public int GenericPurchaseId { get; set; }

        [Required]
        public string FarmId { get; set; } = string.Empty;

        public int? GenericSupplierId { get; set; }
        public string? SupplierName { get; set; }

        public DateTime PurchaseDate { get; set; }
        public int? BranchId { get; set; }

        public decimal SubtotalAmount { get; set; }
        public decimal DiscountAmount { get; set; }
        public decimal TaxAmount { get; set; }
        public decimal TotalAmount { get; set; }
        public decimal AmountPaid { get; set; }
        public decimal Balance { get; set; }

        [StringLength(20)]
        public string PaymentStatus { get; set; } = GenericPurchasePaymentStatus.Unpaid;

        [StringLength(20)]
        public string? PaymentMethod { get; set; }

        public int? GenericCashAccountId { get; set; }

        [StringLength(60)]
        public string? InvoiceNumber { get; set; }

        [StringLength(500)]
        public string? ReceiptUrl { get; set; }

        public int? ReceivedByStaffId { get; set; }

        [StringLength(20)]
        public string Status { get; set; } = GenericPurchaseStatus.Draft;

        [StringLength(1000)]
        public string? Notes { get; set; }

        public string? CreatedBy { get; set; }
        public string? ApprovedBy { get; set; }
        public DateTime? ApprovedAt { get; set; }
        public string? CancelledBy { get; set; }
        public DateTime? CancelledAt { get; set; }
        public string? CancellationReason { get; set; }

        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }

        /// <summary>500: set when the purchase was reversed (status is then Cancelled). List only.</summary>
        public int? PurchaseReversalId { get; set; }
        public string? ReversalNumber { get; set; }
        /// <summary>520: Edit &amp; repost -- the reversed purchase this one replaces. List only.</summary>
        public int? CorrectsPurchaseId { get; set; }
        /// <summary>520: on a reversed purchase, the live purchase that reposts it (null = it can still be reposted). List only.</summary>
        public int? CorrectedByPurchaseId { get; set; }

        /// <summary>572: comma-joined product names from purchase items. List only.</summary>
        public string? ProductNames { get; set; }
        /// <summary>572: cost recognition policy from purchase items. List only.</summary>
        public string? RecognitionPolicy { get; set; }
        /// <summary>573: the purchase's product ids, aligned with ProductNameList. List only.</summary>
        public int[]? ProductIds { get; set; }
        public string[]? ProductNameList { get; set; }

        public List<GenericPurchaseItemModel> Items { get; set; } = new();
    }

    public class GenericPurchaseCreateRequest
    {
        /// <summary>
        /// 483: optional project split, saved in the same statement as the purchase.
        /// {"projectId": n|null} for the whole purchase, or {"lines": [[{projectId, quantity|amount|share}], ...]} per line.
        /// </summary>
        public System.Text.Json.JsonElement? Projects { get; set; }
        /// <summary>Set by the controller; who changed the project split on an edit.</summary>
        [System.Text.Json.Serialization.JsonIgnore]
        public string? UpdatedByForProjects { get; set; }

        public DateTime? PurchaseDate { get; set; }
        public int? GenericSupplierId { get; set; }
        public int? BranchId { get; set; }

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
        public string? InvoiceNumber { get; set; }

        [StringLength(500)]
        public string? ReceiptUrl { get; set; }

        public int? ReceivedByStaffId { get; set; }

        [StringLength(1000)]
        public string? Notes { get; set; }

        [MinLength(1, ErrorMessage = "Purchase must have at least one item.")]
        public List<GenericPurchaseItemModel> Items { get; set; } = new();

        /// <summary>520: Edit &amp; repost -- the reversed purchase this new one replaces (linked in the same transaction).</summary>
        public int? CorrectsPurchaseId { get; set; }

        /// <summary>672: Per-purchase tax-inclusive override. When set, overrides the company default.</summary>
        public bool? TaxInclusive { get; set; }
    }

    public class GenericPurchaseCancelRequest
    {
        [StringLength(500)]
        public string? Reason { get; set; }
    }

    /// <summary>689: the ordered receipts of one Generic expense (PUT .../expenses/{id}/receipts).</summary>
    public class GenericExpenseReceiptsRequest
    {
        public List<GenericExpenseReceiptItem>? Receipts { get; set; }
    }

    public class GenericExpenseReceiptItem
    {
        public string? Url { get; set; }
        public string? FileName { get; set; }
    }

    /// <summary>500: reverse an approved purchase (the shared Reverse Purchase dialog).</summary>
    public class GenericPurchaseReverseRequest
    {
        public string? FarmId { get; set; }
        public string? UserId { get; set; }
        public string? ReasonCode { get; set; }
        [StringLength(500)]
        public string? Reason { get; set; }
        /// <summary>Per money line ("entry" | "sp:{paymentId}"): KeepAsCredit | Refund.</summary>
        public Dictionary<string, string>? PaymentHandling { get; set; }
        /// <summary>The preview's fingerprint; refused (409, stale) if the purchase changed since.</summary>
        public string? ExpectedFingerprint { get; set; }
        /// <summary>A retried request returns the reversal it already made.</summary>
        public string? IdempotencyKey { get; set; }
    }

    // =========================================================================
    // Expenses
    // =========================================================================
    public class GenericExpenseModel
    {
        /// <summary>483: optional project split, saved with the expense. {"projectId": n|null, "costClass"?} or {"splits": [{projectId, amount|share, costClass}]}.</summary>
        public System.Text.Json.JsonElement? Projects { get; set; }

        [Key]
        public int GenericExpenseId { get; set; }

        [Required]
        public string FarmId { get; set; } = string.Empty;

        public DateTime ExpenseDate { get; set; }

        [Required]
        public int GenericExpenseCategoryId { get; set; }
        public string? CategoryName { get; set; }

        public int? GenericSupplierId { get; set; }
        public string? SupplierName { get; set; }

        [StringLength(500)]
        public string? Description { get; set; }

        [Range(0.01, double.MaxValue)]
        public decimal Amount { get; set; }

        [StringLength(200)]
        public string? PaidTo { get; set; }

        [Required]
        [StringLength(20)]
        public string PaymentMethod { get; set; } = GenericExpensePaymentMethods.Cash;

        public int? GenericCashAccountId { get; set; }

        [StringLength(500)]
        public string? ReceiptUrl { get; set; }

        public int? BranchId { get; set; }
        public int? StaffId { get; set; }

        [StringLength(20)]
        public string Status { get; set; } = GenericExpenseStatus.Draft;

        // No length limit: genericexpenses.notes is text since 691_Enock.
        public string? Notes { get; set; }

        public string? CreatedBy { get; set; }
        public string? ApprovedBy { get; set; }
        public DateTime? ApprovedAt { get; set; }

        [StringLength(500)]
        public string? RejectionReason { get; set; }

        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }

        // 448: payment status, as on the Poultry Expenses page. On write,
        // AmountPaid NULL (or >= Amount) means paid in full, 0 means not paid
        // (owed to the supplier), anything between is partly paid. On read it
        // is resolved: what has been paid so far.
        public decimal? AmountPaid { get; set; }
        public DateTime? DueDate { get; set; }
        public string? PaymentStatus { get; set; }     // read only (Paid / PartiallyPaid / Unpaid / NonCash)
        public string? SourceType { get; set; }        // read only: set when another page made it
        public string? CashAccountName { get; set; }   // read only
        public decimal PaymentsApplied { get; set; }   // read only: applied by supplier payments
        /// <summary>505: set when the expense was reversed (504; status is then Cancelled). List only.</summary>
        public int? ExpenseReversalId { get; set; }
        public string? ReversalNumber { get; set; }
        /// <summary>520: Edit &amp; repost -- the reversed expense this one replaces. Write: linked in the same transaction.</summary>
        public int? CorrectsExpenseId { get; set; }
        /// <summary>520: on a reversed expense, the live expense that reposts it (null = it can still be reposted). Read only.</summary>
        public int? CorrectedByExpenseId { get; set; }
        /// <summary>657: Tax amount on the expense.</summary>
        public decimal? TaxAmount { get; set; }
        /// <summary>657: Tax rate (%) applied to the expense.</summary>
        public decimal? TaxRate { get; set; }
        /// <summary>668: Link to a crop production cycle.</summary>
        public int? GenericProductionCycleId { get; set; }
    }

    public class GenericExpenseDeleteRequest
    {
        [StringLength(500)]
        public string? Reason { get; set; }
    }

    public class GenericExpenseRejectRequest
    {
        [Required]
        [StringLength(500)]
        public string RejectionReason { get; set; } = string.Empty;
    }

    // =========================================================================
    // Cash transfers
    // =========================================================================
    public class GenericCashTransferModel
    {
        [Key]
        public int GenericCashTransferId { get; set; }

        [Required]
        public string FarmId { get; set; } = string.Empty;

        [Required]
        public int FromGenericCashAccountId { get; set; }
        public string? FromAccountName { get; set; }

        [Required]
        public int ToGenericCashAccountId { get; set; }
        public string? ToAccountName { get; set; }

        public DateTime TransferDate { get; set; }

        [Range(0.01, double.MaxValue)]
        public decimal Amount { get; set; }

        [StringLength(20)]
        public string Status { get; set; } = GenericCashTransferStatus.Draft;

        [StringLength(500)]
        public string? Notes { get; set; }

        public string? CreatedBy { get; set; }
        public string? ApprovedBy { get; set; }
        public DateTime? ApprovedAt { get; set; }

        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }

        // Migration 456 (Poultry parity): TRF-YYYY-NNNN, bank/MoMo reference, reversal audit.
        public string? TransferNumber { get; set; }
        [StringLength(100)]
        public string? ReferenceNumber { get; set; }
        public string? ReversedBy { get; set; }
        public DateTime? ReversedAt { get; set; }
        public string? ReversalReason { get; set; }
    }

    public class GenericCashTransferReverseRequest
    {
        [Required, StringLength(500, MinimumLength = 3)]
        public string Reason { get; set; } = string.Empty;
    }
}
