using System.ComponentModel.DataAnnotations;

namespace PoultryFarmAPIWeb.Models
{
    public class GenericDriverReturnModel
    {
        public int GenericDriverReturnId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public int GenericVehicleLoadingId { get; set; }
        public DateTime ReturnDate { get; set; }
        public decimal TotalQuantitySold { get; set; }
        public decimal TotalQuantityReturned { get; set; }
        public decimal TotalQuantityDamaged { get; set; }
        public decimal TotalQuantityShort { get; set; }
        public decimal CashCollected { get; set; }
        public decimal MoMoCollected { get; set; }
        public decimal BankCollected { get; set; }
        public decimal CreditSalesAmount { get; set; }
        public decimal CashReturnedByDriver { get; set; }
        public decimal ApprovedDeliveryExpenses { get; set; }
        public decimal TotalExpectedCash { get; set; }
        public decimal TotalAccountedFor { get; set; }
        public decimal ShortageAmount { get; set; }
        public decimal OverageAmount { get; set; }
        public string SalesPostingMode { get; set; } = "Detailed";
        public string Status { get; set; } = "Draft";
        public string? Notes { get; set; }
        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
        public string? ApprovedBy { get; set; }
        public DateTime? ApprovedAt { get; set; }
        // From loading join
        public string? DriverName { get; set; }
        public string? VehicleName { get; set; }
        public string? RouteName { get; set; }
        public DateTime? LoadDate { get; set; }
        // 693
        public int? PrimaryCustomerId { get; set; }
        public int? GenericDriverId { get; set; }
        public int? GenericVehicleId { get; set; }
        public int? GenericRouteId { get; set; }
    }

    public class GenericDriverReturnItemModel
    {
        public int GenericDriverReturnItemId { get; set; }
        public int GenericDriverReturnId { get; set; }
        public int GenericProductId { get; set; }
        public string? ProductName { get; set; }
        public decimal QuantityLoaded { get; set; }
        public decimal QuantitySold { get; set; }
        public decimal QuantityReturned { get; set; }
        public decimal QuantityDamaged { get; set; }
        public decimal UnitPrice { get; set; }
        public decimal ExpectedSales { get; set; }
        public string? Notes { get; set; }
        // 694: per project; the customer-order part of the load is counted on the orders
        public int? GenericProjectId { get; set; }
        public string? ProjectName { get; set; }
        public decimal OrderDelivered { get; set; }
        public decimal OrderReturned { get; set; }
        public decimal OrderDamaged { get; set; }
        /// <summary>Loaded minus the customer-order part: what sold + returned + damaged must add up to.</summary>
        public decimal DirectLoaded { get; set; }
    }

    public class GenericDriverReturnCustomerSaleModel
    {
        public int GenericDriverReturnCustomerSaleId { get; set; }
        public int GenericDriverReturnId { get; set; }
        public int? GenericCustomerId { get; set; }
        public string? CustomerLabel { get; set; }
        public decimal TotalAmount { get; set; }
        public decimal CashPaid { get; set; }
        public decimal MoMoPaid { get; set; }
        public decimal BankPaid { get; set; }
        public decimal CreditAmount { get; set; }
        public string? Notes { get; set; }
        public int? GeneratedSaleId { get; set; }
        public string? Items { get; set; } // JSON
    }

    public class GenericDeliveryExpenseModel
    {
        public int GenericDeliveryExpenseId { get; set; }
        public int? GenericDriverReturnId { get; set; }
        public int? GenericVehicleLoadingId { get; set; }
        public string ExpenseCategory { get; set; } = "Other";
        public decimal Amount { get; set; }
        public string? Description { get; set; }
        public bool IsApproved { get; set; } = true;
        public string? Notes { get; set; }
        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? ReturnDate { get; set; }
        public string? ReturnStatus { get; set; }
        public string? DriverName { get; set; }
        public string? VehicleName { get; set; }
    }

    public class GenericDriverReturnCreateRequest
    {
        [Required] public int GenericVehicleLoadingId { get; set; }
        public DateTime? ReturnDate { get; set; }
        public decimal CashCollected { get; set; }
        public decimal MoMoCollected { get; set; }
        public decimal BankCollected { get; set; }
        public decimal CreditSalesAmount { get; set; }
        public decimal CashReturnedByDriver { get; set; }
        public string SalesPostingMode { get; set; } = "Detailed";
        public int? PrimaryCustomerId { get; set; }
        public string? Notes { get; set; }
        /// <summary>Direct-sale stock per product (and project). May be empty for a customer-orders-only run.</summary>
        public List<GenericDriverReturnItemInput> Items { get; set; } = new();
        /// <summary>694: what happened at each customer-order stop (optional if already recorded on the run).</summary>
        public List<GenericReturnOrderOutcomeInput>? Orders { get; set; }
        public List<GenericDriverReturnCustomerSaleInput>? CustomerSales { get; set; }
        public List<GenericDeliveryExpenseInput>? Expenses { get; set; }
        /// <summary>Editing a Draft return: the return this one replaces (693).</summary>
        public int? ReplaceReturnId { get; set; }
    }

    public class GenericDriverReturnReverseRequest
    {
        public string? Reason { get; set; }
    }

    public class GenericDriverReturnItemInput
    {
        [Required] public int GenericProductId { get; set; }
        public string? ProductName { get; set; }
        public decimal QuantityLoaded { get; set; }
        public decimal QuantitySold { get; set; }
        public decimal QuantityReturned { get; set; }
        public decimal QuantityDamaged { get; set; }
        public decimal UnitPrice { get; set; }
        public string? Notes { get; set; }
        public int? GenericProjectId { get; set; }
    }

    public class GenericReturnOrderOutcomeInput : GenericFulfillAssignmentRequest
    {
        [Required] public int GenericDeliveryAssignmentId { get; set; }
    }

    public class GenericDriverReturnCustomerSaleInput
    {
        public int? GenericCustomerId { get; set; }
        public string? CustomerLabel { get; set; }
        public decimal TotalAmount { get; set; }
        public decimal CashPaid { get; set; }
        public decimal MoMoPaid { get; set; }
        public decimal BankPaid { get; set; }
        public decimal CreditAmount { get; set; }
        public string? Notes { get; set; }
        public string? Items { get; set; } // JSON
    }

    public class GenericDeliveryExpenseInput
    {
        public string ExpenseCategory { get; set; } = "Other";
        public decimal Amount { get; set; }
        public string? Description { get; set; }
        public bool IsApproved { get; set; } = true;
        public string? Notes { get; set; }
    }

    // =========================================================================
    // Driver Shortages (638)
    // =========================================================================
    public class GenericDriverShortageModel
    {
        public int GenericDriverShortageId { get; set; }
        public string FarmId { get; set; } = string.Empty;
        public int? GenericDriverId { get; set; }
        public string? DriverName { get; set; }
        public int? GenericVehicleLoadingId { get; set; }
        public int? GenericDriverReturnId { get; set; }
        public DateTime ShortageDate { get; set; }
        public decimal ExpectedAmount { get; set; }
        public decimal ActualAmount { get; set; }
        public decimal ShortageAmount { get; set; }
        public string Status { get; set; } = "Pending";
        public string? Reason { get; set; }
        public string? ResolvedBy { get; set; }
        public DateTime? ResolvedAt { get; set; }
        public string? Notes { get; set; }
        public string? CreatedBy { get; set; }
        public DateTime CreatedAt { get; set; }
    }

    public class GenericDriverShortageResolveRequest
    {
        [Required] public string Status { get; set; } = "Approved"; // Approved, Deducted, Waived
        public string? Reason { get; set; }
    }

    // =========================================================================
    // Posting mode update (643)
    // =========================================================================
    public class GenericDriverReturnPostingModeRequest
    {
        [Required] public string SalesPostingMode { get; set; } = "Detailed";
        public int? PrimaryCustomerId { get; set; }
    }

    // =========================================================================
    // Driver-Employee linking (643)
    // =========================================================================
    public class GenericDriverFromEmployeeRequest
    {
        [Required] public string FarmId { get; set; } = string.Empty;
        [Required] public string EmployeeUserId { get; set; } = string.Empty;
        public string Role { get; set; } = "Driver";
        public string? LicenseNumber { get; set; }
        public int? DefaultVehicleId { get; set; }
        public int? DefaultRouteId { get; set; }
        public decimal? BasePay { get; set; }
        public decimal? CommissionRate { get; set; }
        public string? CommissionBasis { get; set; }
        public string? Notes { get; set; }
    }

    public class GenericEmployeeJobRolesRequest
    {
        [Required] public string FarmId { get; set; } = string.Empty;
        [Required] public string EmployeeUserId { get; set; } = string.Empty;
        public string? RolesCsv { get; set; }
    }
}
