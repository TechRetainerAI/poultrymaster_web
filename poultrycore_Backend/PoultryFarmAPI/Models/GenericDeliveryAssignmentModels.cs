using System.ComponentModel.DataAnnotations;

namespace PoultryFarmAPIWeb.Models
{
    public class GenericDeliveryAssignmentModel
    {
        public int GenericDeliveryAssignmentId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public int GenericVehicleLoadingId { get; set; }
        public int GenericCustomerOrderId { get; set; }
        public int DeliverySequence { get; set; }
        public string? DeliveryAddress { get; set; }
        public string? ContactPerson { get; set; }
        public string? ContactPhone { get; set; }
        public string? DeliveryInstructions { get; set; }
        public string AssignmentStatus { get; set; } = "Assigned";
        public string? DeliveryOutcome { get; set; }
        public string? FailureReason { get; set; }
        public decimal PlannedOrderValue { get; set; }
        public decimal ActualDeliveredValue { get; set; }
        public decimal CustomerPaymentAmount { get; set; }
        public string? PaymentMethod { get; set; }
        public int? GeneratedSaleId { get; set; }
        public string? CustomerName { get; set; }
        public string? OrderReference { get; set; }
        public string? AssignedBy { get; set; }
        public DateTime? AssignedAt { get; set; }
        public long ItemCount { get; set; }
        public decimal TotalAssignedQuantity { get; set; }
        // 694
        public int? GenericCustomerId { get; set; }
        public decimal CashPaid { get; set; }
        public decimal MoMoPaid { get; set; }
        public decimal BankPaid { get; set; }
        public string? RecipientName { get; set; }
        public string? RecipientContact { get; set; }
        public string? DriverNotes { get; set; }
        public DateTime? ActualDeliveryDate { get; set; }
        public DateTime? OutcomeRecordedAt { get; set; }
        public string? OutcomeRecordedBy { get; set; }
        public DateTime? PostedAt { get; set; }
        public int? GenericDriverReturnId { get; set; }
        public decimal DepositAvailable { get; set; }
        public string? SpecialInstructions { get; set; }
        public DateTime? RequestedDeliveryDate { get; set; }
        // 699: accounts chosen for what the customer paid (null = default for the method)
        public int? CashAccountId { get; set; }
        public int? MoMoAccountId { get; set; }
        public int? BankAccountId { get; set; }
    }

    public class GenericDeliveryAssignmentItemModel
    {
        public int GenericDeliveryAssignmentItemId { get; set; }
        public int GenericDeliveryAssignmentId { get; set; }
        public int? GenericProductId { get; set; }
        public int? GenericServiceId { get; set; }
        public string? ProductName { get; set; }
        public decimal AssignedQuantity { get; set; }
        public decimal LoadedQuantity { get; set; }
        public decimal DeliveredQuantity { get; set; }
        public decimal ReturnedQuantity { get; set; }
        public decimal DamagedQuantity { get; set; }
        public decimal UnitPrice { get; set; }
        public int? GenericProjectId { get; set; }
        public string? Notes { get; set; }
        // 694
        public int? GenericCustomerOrderItemId { get; set; }
        public decimal UnitFactor { get; set; } = 1;
        public string? SalesUnit { get; set; }
        public decimal RefusedQuantity { get; set; }
        public decimal OrderedQuantity { get; set; }
        public decimal TaxRate { get; set; }
        public string? ProjectName { get; set; }
        public decimal DeliveredGross { get; set; }
        public decimal AssignedGross { get; set; }
    }

    public class GenericAggregatedStockModel
    {
        public int GenericProductId { get; set; }
        public string? ProductName { get; set; }
        public decimal TotalAssigned { get; set; }
        public long CustomerCount { get; set; }
        public decimal UnitPrice { get; set; }
    }

    public class GenericEligibleOrderModel
    {
        public int GenericCustomerOrderId { get; set; }
        public string? CustomerName { get; set; }
        public string? OrderReference { get; set; }
        public string? DeliveryAddress { get; set; }
        public string? ContactPerson { get; set; }
        public string? ContactPhone { get; set; }
        public DateTime? RequestedDeliveryDate { get; set; }
        public decimal TotalAmount { get; set; }
        public decimal AdvancePaymentAmount { get; set; }
        public string? OrderStatus { get; set; }
        public string? FulfillmentStatus { get; set; }
        public long ItemCount { get; set; }
        public decimal RemainingQuantity { get; set; }
        public int? ExistingLoadingId { get; set; }
        // 694
        public int? GenericCustomerId { get; set; }
        public decimal DepositAvailable { get; set; }
        public decimal ReservedQuantity { get; set; }
        public string? FulfillmentMethod { get; set; }
    }

    public class GenericAssignOrdersRequest
    {
        [Required] public int GenericVehicleLoadingId { get; set; }
        [Required][MinLength(1)] public List<int> OrderIds { get; set; } = new();
    }

    /// <summary>Part of an order put on a draft run (694). Items null = everything not yet on a run.</summary>
    public class GenericAssignPartialRequest
    {
        [Required] public int GenericVehicleLoadingId { get; set; }
        [Required] public int GenericCustomerOrderId { get; set; }
        public List<GenericAssignLineInput>? Items { get; set; }
    }

    /// <summary>696: add an order to a run that is already out.</summary>
    public class GenericAddToLoadedRequest : GenericAssignPartialRequest
    {
        /// <summary>Warehouse (stock leaves now) or Vehicle (from the direct-sale stock on the vehicle).</summary>
        public string? Source { get; set; }
    }

    /// <summary>696: take an order off a run that is out.</summary>
    public class GenericUnloadRequest
    {
        /// <summary>Return (back to the warehouse) or KeepForDirect (stays on the vehicle for direct sales).</summary>
        [Required] public string Mode { get; set; } = "Return";
    }

    /// <summary>696: move one stop's stock to another order on the same run.</summary>
    public class GenericReassignRequest
    {
        [Required] public int ToOrderId { get; set; }
        public List<GenericAssignLineInput>? Items { get; set; }
    }

    /// <summary>696: the order the driver visits the stops in.</summary>
    public class GenericSetSequenceRequest
    {
        [Required] public int GenericVehicleLoadingId { get; set; }
        [Required] public List<int> AssignmentIds { get; set; } = new();
    }

    public class GenericAssignLineInput
    {
        [Required] public int GenericCustomerOrderItemId { get; set; }
        public decimal Quantity { get; set; }
    }

    /// <summary>What happened at one customer's stop (694). No money is posted until the run is reconciled.</summary>
    public class GenericFulfillAssignmentRequest
    {
        public string? Outcome { get; set; }
        public string? FailureReason { get; set; }
        public string? RecipientName { get; set; }
        public string? RecipientContact { get; set; }
        public string? DriverNotes { get; set; }
        public DateTime? DeliveryDate { get; set; }
        public decimal CashPaid { get; set; }
        public decimal MoMoPaid { get; set; }
        public decimal BankPaid { get; set; }
        // 699: which account each payment goes into (null = default for the method)
        public int? CashAccountId { get; set; }
        public int? MoMoAccountId { get; set; }
        public int? BankAccountId { get; set; }
        public List<GenericFulfillmentItemInput> Items { get; set; } = new();
    }

    public class GenericFulfillmentItemInput
    {
        [Required] public int GenericDeliveryAssignmentItemId { get; set; }
        public decimal DeliveredQuantity { get; set; }
        public decimal RefusedQuantity { get; set; }
        public decimal DamagedQuantity { get; set; }
        /// <summary>Ignored: what came back is worked out as sent - delivered - damaged.</summary>
        public decimal ReturnedQuantity { get; set; }
    }
}
