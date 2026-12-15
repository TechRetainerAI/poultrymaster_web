using System.ComponentModel.DataAnnotations;

namespace PoultryFarmAPIWeb.Models
{
    public class GenericCustomerOrderModel
    {
        public int GenericCustomerOrderId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public DateTime OrderDate { get; set; }
        public int? GenericCustomerId { get; set; }
        public string? CustomerName { get; set; }
        public string? OrderReference { get; set; }
        public string? CustomerPOReference { get; set; }
        public string? BillingAddress { get; set; }
        public string? DeliveryAddress { get; set; }
        public string? ContactPerson { get; set; }
        public string? ContactPhone { get; set; }
        public DateTime? RequestedDeliveryDate { get; set; }
        public string? FulfillmentMethod { get; set; }
        public string? DeliveryInstructions { get; set; }
        public decimal SubtotalAmount { get; set; }
        public decimal DiscountAmount { get; set; }
        public decimal TaxAmount { get; set; }
        public decimal TotalAmount { get; set; }
        public decimal AdvancePaymentAmount { get; set; }
        public string? PaymentTerms { get; set; }
        public string OrderStatus { get; set; } = "Draft";
        public string FulfillmentStatus { get; set; } = "Unfulfilled";
        public string PaymentStatus { get; set; } = "Unpaid";
        public int? GenericVehicleLoadingId { get; set; }
        public int? GenericDriverId { get; set; }
        public int? GenericRouteId { get; set; }
        public int? GenericProjectId { get; set; }
        public string? SpecialInstructions { get; set; }
        public string? InternalNotes { get; set; }
        public string? CancelledReason { get; set; }
        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
        public string? ConfirmedBy { get; set; }
        public DateTime? ConfirmedAt { get; set; }
        // Derived
        public long ItemCount { get; set; }
        public decimal TotalOrderedQuantity { get; set; }
        // Delivery tracking (653)
        public string? DriverName { get; set; }
        public DateTime? DeliveryDate { get; set; }
        public DateTime? DeliveryRunDate { get; set; }
    }

    public class GenericCustomerOrderItemModel
    {
        public int GenericCustomerOrderItemId { get; set; }
        public int GenericCustomerOrderId { get; set; }
        public string? ItemType { get; set; }
        public int? GenericProductId { get; set; }
        public int? GenericServiceId { get; set; }
        public string? Description { get; set; }
        public string? ProductName { get; set; }
        public decimal OrderedQuantity { get; set; }
        public string? SalesUnit { get; set; }
        public decimal UnitFactor { get; set; }
        public decimal AgreedUnitPrice { get; set; }
        public decimal DiscountAmount { get; set; }
        public decimal TaxRate { get; set; }
        public decimal TaxAmount { get; set; }
        public decimal LineTotal { get; set; }
        public decimal ReservedQuantity { get; set; }
        public decimal AssignedQuantity { get; set; }
        public decimal LoadedQuantity { get; set; }
        public decimal FulfilledQuantity { get; set; }
        public decimal CancelledQuantity { get; set; }
        public decimal RemainingQuantity { get; set; }
        public int? GenericProjectId { get; set; }
        public string? Notes { get; set; }
    }

    public class GenericCustomerOrderSummary
    {
        public long PendingOrders { get; set; }
        public long ConfirmedOrders { get; set; }
        public long ReadyToLoad { get; set; }
        public long OutForDelivery { get; set; }
        public long PartiallyFulfilled { get; set; }
        public long FulfilledOrders { get; set; }
        public long CancelledOrders { get; set; }
        public decimal OutstandingOrderValue { get; set; }
    }

    public class GenericCustomerOrderCreateRequest
    {
        public DateTime? OrderDate { get; set; }
        public int? GenericCustomerId { get; set; }
        public string? OrderReference { get; set; }
        public string? CustomerPOReference { get; set; }
        public string? BillingAddress { get; set; }
        public string? DeliveryAddress { get; set; }
        public string? ContactPerson { get; set; }
        public string? ContactPhone { get; set; }
        public DateTime? RequestedDeliveryDate { get; set; }
        public string? FulfillmentMethod { get; set; }
        public string? DeliveryInstructions { get; set; }
        public string? PaymentTerms { get; set; }
        public decimal AdvancePaymentAmount { get; set; }
        public int? GenericProjectId { get; set; }
        public string? SpecialInstructions { get; set; }
        public string? InternalNotes { get; set; }
        [MinLength(1)] public List<GenericCustomerOrderItemInput> Items { get; set; } = new();
    }

    public class GenericCustomerOrderItemInput
    {
        public string ItemType { get; set; } = "Product";
        public int? GenericProductId { get; set; }
        public int? GenericServiceId { get; set; }
        public string? Description { get; set; }
        [Required] public decimal OrderedQuantity { get; set; }
        public string? SalesUnit { get; set; }
        public decimal UnitFactor { get; set; } = 1;
        [Required] public decimal AgreedUnitPrice { get; set; }
        public decimal DiscountAmount { get; set; }
        public decimal TaxRate { get; set; }
        public decimal TaxAmount { get; set; }
        public int? GenericProjectId { get; set; }
        public string? Notes { get; set; }
    }

    public class GenericCustomerOrderCancelRequest
    {
        public string? Reason { get; set; }
    }

    public class GenericCustomerOrderAdvanceRequest
    {
        [Required] public decimal Amount { get; set; }
        public string? PaymentMethod { get; set; }
        public string? Reference { get; set; }
    }

    public class GenericOrderAlertModel
    {
        public string AlertType { get; set; } = string.Empty;
        public string AlertMessage { get; set; } = string.Empty;
        public long Count { get; set; }
        public string Severity { get; set; } = "info";
    }

    public class GenericOrderNoteRequest
    {
        [Required] public string Text { get; set; } = string.Empty;
    }

    public class GenericCustomerOrderAssignRequest
    {
        [Required] public int GenericVehicleLoadingId { get; set; }
    }
}
