using System.ComponentModel.DataAnnotations;

namespace PoultryFarmAPIWeb.Models
{
    // =========================================================================
    // Vehicle (636)
    // =========================================================================
    public class GenericVehicleModel
    {
        public int GenericVehicleId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        [Required] [StringLength(200)]
        public string VehicleName { get; set; } = string.Empty;
        [StringLength(50)]
        public string VehicleType { get; set; } = "Truck";
        [StringLength(60)]
        public string? RegistrationNumber { get; set; }
        public decimal? CapacityUnits { get; set; }
        [StringLength(100)]
        public string? CapacityDescription { get; set; }
        [StringLength(30)]
        public string? FuelType { get; set; }
        public int? DefaultDriverId { get; set; }
        public string? DefaultDriverName { get; set; }
        [StringLength(30)]
        public string Status { get; set; } = "Active";
        [StringLength(1000)]
        public string? Notes { get; set; }
        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
    }

    public class GenericVehicleInput
    {
        [Required] [StringLength(200)]
        public string VehicleName { get; set; } = string.Empty;
        public string VehicleType { get; set; } = "Truck";
        public string? RegistrationNumber { get; set; }
        public decimal? CapacityUnits { get; set; }
        public string? CapacityDescription { get; set; }
        public string? FuelType { get; set; }
        public int? DefaultDriverId { get; set; }
        public string Status { get; set; } = "Active";
        public string? Notes { get; set; }
    }

    // =========================================================================
    // Vehicle Loading (636)
    // =========================================================================
    public class GenericVehicleLoadingModel
    {
        public int GenericVehicleLoadingId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public DateTime LoadDate { get; set; }
        public int? GenericVehicleId { get; set; }
        public int? GenericDriverId { get; set; }
        public int? GenericRouteId { get; set; }
        public string? DriverAssistantName { get; set; }
        public decimal OpeningCashWithDriver { get; set; }
        public decimal TotalExpectedSales { get; set; }
        public string Status { get; set; } = "Draft";
        public string? Notes { get; set; }
        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
        public string? ApprovedBy { get; set; }
        public DateTime? ApprovedAt { get; set; }
        public string? DriverName { get; set; }
        public string? VehicleName { get; set; }
        public string? RouteName { get; set; }
        public string? VehicleRegistration { get; set; }
        public long ItemCount { get; set; }
        public decimal TotalQuantityLoaded { get; set; }
        public List<GenericVehicleLoadingItemModel> Items { get; set; } = new();
    }

    public class GenericVehicleLoadingItemModel
    {
        public int GenericVehicleLoadingItemId { get; set; }
        public int GenericVehicleLoadingId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public int GenericProductId { get; set; }
        public string? ProductName { get; set; }
        public decimal QuantityLoaded { get; set; }
        public string? Unit { get; set; }
        public decimal UnitPrice { get; set; }
        public decimal ExpectedAmount { get; set; }
        public string? Notes { get; set; }
        // 694
        public int? GenericProjectId { get; set; }
        public string? ProjectName { get; set; }
        /// <summary>Direct (stock for direct sales) or Order (a customer order's stock).</summary>
        public string LoadPurpose { get; set; } = "Direct";
        public int? GenericDeliveryAssignmentItemId { get; set; }
    }

    public class GenericVehicleLoadingCreateRequest
    {
        public DateTime? LoadDate { get; set; }
        public int? GenericVehicleId { get; set; }
        public int? GenericDriverId { get; set; }
        public int? GenericRouteId { get; set; }
        public string? DriverAssistantName { get; set; }
        public decimal OpeningCashWithDriver { get; set; }
        public string? Notes { get; set; }
        [MinLength(1)]
        public List<GenericVehicleLoadingItemInput> Items { get; set; } = new();
    }

    public class GenericVehicleLoadingItemInput
    {
        [Required]
        public int GenericProductId { get; set; }
        public string? ProductName { get; set; }
        public decimal QuantityLoaded { get; set; }
        public string? Unit { get; set; }
        public decimal UnitPrice { get; set; }
        public string? Notes { get; set; }
        public int? GenericProjectId { get; set; }
    }

    /// <summary>694: a run with direct stock and/or customer orders, saved (and loaded) in one transaction.</summary>
    public class GenericVehicleLoadingCreateWithOrdersRequest
    {
        public DateTime? LoadDate { get; set; }
        public int? GenericVehicleId { get; set; }
        public int? GenericDriverId { get; set; }
        public int? GenericRouteId { get; set; }
        public string? DriverAssistantName { get; set; }
        public decimal OpeningCashWithDriver { get; set; }
        public string? Notes { get; set; }
        /// <summary>DirectSales, CustomerOrder or Mixed.</summary>
        public string DeliveryType { get; set; } = "DirectSales";
        public List<GenericVehicleLoadingItemInput> Items { get; set; } = new();
        public List<GenericLoadOrderInput> Orders { get; set; } = new();
        /// <summary>true = load the vehicle now (stock leaves the warehouse); false = keep it as a draft.</summary>
        public bool Approve { get; set; } = true;
    }

    public class GenericLoadOrderInput
    {
        [Required] public int GenericCustomerOrderId { get; set; }
        /// <summary>Null = everything of the order not yet on a run.</summary>
        public List<GenericAssignLineInput>? Items { get; set; }
    }

    public class GenericVehicleLoadingReloadRequest
    {
        public decimal? OpeningCashWithDriver { get; set; }
        public string? Notes { get; set; }
        /// <summary>Empty or null keeps the current lines (header-only edit).</summary>
        public List<GenericVehicleLoadingItemInput>? Items { get; set; }
        // 693: the run's header can be changed too
        public int? GenericDriverId { get; set; }
        public int? GenericVehicleId { get; set; }
        public int? GenericRouteId { get; set; }
        public string? DriverAssistantName { get; set; }
        public DateTime? LoadDate { get; set; }
    }
}
