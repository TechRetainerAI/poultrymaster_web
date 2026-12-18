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
    }

    public class GenericAssignOrdersRequest
    {
        [Required] public int GenericVehicleLoadingId { get; set; }
        [Required][MinLength(1)] public List<int> OrderIds { get; set; } = new();
    }

    public class GenericFulfillAssignmentRequest
    {
        [Required] public string Outcome { get; set; } = "Full";
        public string? RecipientName { get; set; }
        public string? RecipientContact { get; set; }
        public string? DriverNotes { get; set; }
        public List<GenericFulfillmentItemInput> Items { get; set; } = new();
    }

    public class GenericFulfillmentItemInput
    {
        [Required] public int GenericDeliveryAssignmentItemId { get; set; }
        public decimal DeliveredQuantity { get; set; }
        public decimal ReturnedQuantity { get; set; }
        public decimal DamagedQuantity { get; set; }
    }
}
