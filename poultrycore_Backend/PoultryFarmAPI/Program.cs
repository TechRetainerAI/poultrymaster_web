using Microsoft.AspNetCore.Identity;
using System.Configuration;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;
using PoultryFarmAPIWeb.Middleware;
using QuestPDF.Infrastructure;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Tokens;
using DocumentFormat.OpenXml.Office2016.Drawing.ChartDrawing;
using System.Text;
using System.Collections.Generic;


// PostgreSQL: table columns are `timestamp without time zone`. Without this
// switch Npgsql 6+ refuses DateTime values whose Kind is Utc for those columns.
AppContext.SetSwitch("Npgsql.EnableLegacyTimestampBehavior", true);

var builder = WebApplication.CreateBuilder(args);

builder.WebHost.ConfigureKestrel(options =>
{
    options.Limits.MaxRequestBodySize = 10 * 1024 * 1024;
});

// Set license mode
QuestPDF.Settings.License = LicenseType.Community;

// Add services to the container.
//1) Add services to the container.
string connectionString = builder.Configuration.GetConnectionString("PoultryConn")
                          ?? throw new InvalidOperationException("Connection string 'PoultryConn' not found.");
if (string.IsNullOrWhiteSpace(connectionString))
{
    throw new InvalidOperationException(
        "Connection string 'PoultryConn' is empty. Set ConnectionStrings__PoultryConn on Cloud Run (or User Secrets locally).");
}
// Main address first; if it doesn't answer, the fallback (a local Cloud SQL
// proxy on 127.0.0.1:5433 in Development). See Helpers/DbConnectionFallback.cs.
connectionString = PoultryCore.Db.DbConnectionFallback.Resolve(builder.Configuration, "PoultryConn", builder.Environment.IsDevelopment());

// Cloud Run: set JWT__Secret (same value as Login API). Empty → IDX10703 / "key length is zero" at runtime.
var jwtSecret = builder.Configuration["JWT:Secret"]?.Trim();
if (string.IsNullOrWhiteSpace(jwtSecret))
{
    throw new InvalidOperationException(
        "JWT:Secret is not configured. In Cloud Run → Farm service → Variables: set JWT__Secret to the same signing key as the Login API.");
}

var jwtKeyBytes = Encoding.UTF8.GetBytes(jwtSecret);
if (jwtKeyBytes.Length < 32)
{
    throw new InvalidOperationException(
        "JWT:Secret is too short: use at least 32 characters (256 bits) for HS256. Set JWT__Secret on Cloud Run.");
}

// Existing Service Registrations
builder.Services.AddScoped<IBirdFlockService>(sp => new BirdFlockService(connectionString, sp.GetRequiredService<IMainFlockBatchService>()));

builder.Services.AddScoped<IEggProductionService>(sp => 
    new EggProductionService(connectionString, sp.GetRequiredService<ILogger<EggProductionService>>()));

builder.Services.AddScoped<IFeedUsageService>(sp => new FeedUsageService(connectionString));

builder.Services.AddScoped<IInventoryService>(sp => new InventoryService(connectionString));

// Register ExpenseService
builder.Services.AddScoped<IExpenseService>(sp => new ExpenseService(connectionString));

// Register SaleService with DI
builder.Services.AddScoped<ISaleService>(sp => new SaleService(connectionString));
// 522: poultry sales waiting for approval.
builder.Services.AddScoped<IPoultrySaleApprovalService>(sp => new PoultrySaleApprovalService(
    connectionString, sp.GetRequiredService<IIamService>(), sp.GetRequiredService<ISaleService>(),
    sp.GetRequiredService<IWaterSaleService>(), sp.GetRequiredService<IWaterPaymentService>(),
    sp.GetRequiredService<ILivestockDb>()));

// Register CashAdjustmentService
builder.Services.AddScoped<ICashAdjustmentService>(sp => new CashAdjustmentService(connectionString));

// register ICustomerService
builder.Services.AddScoped<ICustomerService>(sp => new CustomerService(connectionString));

builder.Services.AddScoped<ISupplierService>(sp => new SupplierService(connectionString));

builder.Services.AddScoped<IEggInventoryAdjustmentService>(sp => new EggInventoryAdjustmentService(connectionString));

builder.Services.AddScoped<IFarmProductionSettingsService>(sp => new FarmProductionSettingsService(connectionString));

builder.Services.AddScoped<IFeedInventoryAdjustmentService>(sp => new FeedInventoryAdjustmentService(connectionString));

builder.Services.AddScoped<IDashboardService>(sp => new DashboardService(connectionString));

builder.Services.AddScoped<IProductionRecordService>(sp => new ProductionRecordService(connectionString));
builder.Services.AddScoped<IProductionBatchRecordService>(sp => new ProductionBatchRecordService(connectionString));
builder.Services.AddScoped<IPoultryPaymentService>(sp => new PoultryPaymentService(connectionString));
// Customer Balances / Supplier Balances — the payment allocation control pages
// (migrations 222–224).
builder.Services.AddScoped<IPoultryBalanceService>(sp => new PoultryBalanceService(connectionString));
// Cash Flow: one service, both rails. Reads the transaction-sourced cash-flow
// functions (migrations 235/236), never the cash-account ledger.
builder.Services.AddScoped<ICashFlowService>(sp => new CashFlowService(connectionString));
// Financial Activity (290) -- the bridge report between Cash Flow and P&L.
builder.Services.AddScoped<IPoultryFinancialActivityService>(sp => new PoultryFinancialActivityService(connectionString));
builder.Services.AddScoped<IWaterBalanceService>(sp => new WaterBalanceService(connectionString));

builder.Services.AddScoped<IHouseService>(sp => new HouseService(connectionString));
// Batch Bird Reconciliation (413): every bird a batch bought, accounted for.
builder.Services.AddScoped<IBirdReconciliationService>(sp => new BirdReconciliationService(connectionString));
// Initial Farm Setup orchestrates the three services above inside one
// transaction; it deliberately owns no insert of its own (migration 319).
builder.Services.AddScoped<IFarmSetupService>(sp => new FarmSetupService(
    connectionString,
    sp.GetRequiredService<IMainFlockBatchService>(),
    sp.GetRequiredService<IHouseService>(),
    sp.GetRequiredService<IBirdFlockService>()));
builder.Services.AddScoped<IHealthRecordService>(sp => new HealthRecordService(connectionString));
// End-of-flock closeout (migration 338). Sales and payments go through the
// ordinary services -- it owns no sale SQL of its own.
builder.Services.AddScoped<IFlockCloseoutService>(sp => new FlockCloseoutService(
    connectionString,
    sp.GetRequiredService<IBirdFlockService>(),
    sp.GetRequiredService<IHouseService>(),
    sp.GetRequiredService<ISaleService>(),
    sp.GetRequiredService<IPoultryPaymentService>()));

// Audit logs service
builder.Services.AddScoped<IAuditLogService>(sp => new AuditLogService(connectionString));
builder.Services.AddScoped<ILoginAlertsService>(sp => new LoginAlertsService(connectionString));

// Platform activity analytics foundation (migration 346) — normalized
// cross-company usage events + the aggregation service behind the
// platform-admin analytics API. Thresholds come from the PlatformActivity
// appsettings section (centralized; the UI never hardcodes them).
var platformActivityOptions =
    builder.Configuration.GetSection(PlatformActivityOptions.Section).Get<PlatformActivityOptions>()
    ?? new PlatformActivityOptions();
builder.Services.AddSingleton(platformActivityOptions);
// Customer Health Engine thresholds (Prompt 3) — centralized, configurable.
var platformHealthOptions =
    builder.Configuration.GetSection(PlatformHealthOptions.Section).Get<PlatformHealthOptions>()
    ?? new PlatformHealthOptions();
builder.Services.AddSingleton(platformHealthOptions);
builder.Services.AddScoped<IPlatformActivityService>(sp => new PlatformActivityService(
    connectionString, platformActivityOptions,
    sp.GetRequiredService<ILogger<PlatformActivityService>>(), platformHealthOptions));
// Needs Attention workflow (migration 348).
builder.Services.AddScoped<IPlatformHealthService>(sp => new CustomerHealthService(
    connectionString, sp.GetRequiredService<IPlatformActivityService>(), platformHealthOptions,
    sp.GetRequiredService<ILogger<CustomerHealthService>>()));
// Onboarding / activation / adoption / retention analytics (migration 349).
builder.Services.AddScoped<IPlatformAnalyticsService>(sp => new PlatformAnalyticsService(
    connectionString, sp.GetRequiredService<IPlatformActivityService>()));
// Customer Success CRM: 360 timelines, notes, feedback, cancellations (migration 350).
builder.Services.AddScoped<ICustomerCrmService>(sp => new CustomerCrmService(connectionString));
// Platform operations: errors/security/flags/releases/health + briefs (migration 352).
builder.Services.AddScoped<IPlatformOpsService>(sp => new PlatformOpsService(
    connectionString, sp.GetRequiredService<IPlatformActivityService>(),
    sp.GetRequiredService<ILogger<PlatformOpsService>>()));
builder.Services.AddScoped<IPlatformBriefService>(sp => new PlatformBriefService(
    connectionString, sp.GetRequiredService<IPlatformActivityService>(),
    sp.GetRequiredService<IPlatformHealthService>(), sp.GetRequiredService<IPlatformAnalyticsService>(),
    sp.GetRequiredService<IPlatformRevenueService>(), sp.GetRequiredService<IPlatformOpsService>()));

// Revenue intelligence over the authoritative billing engine (migration 351).
builder.Services.AddScoped<IPlatformRevenueService>(sp => new PlatformRevenueService(
    connectionString, sp.GetRequiredService<IPlatformBillingService>(),
    sp.GetRequiredService<IPlatformActivityService>(), platformHealthOptions,
    sp.GetRequiredService<ILogger<PlatformRevenueService>>()));

// Identity & Access Management — migration 199. Read-only in phase 0; also the
// service RequirePermissionAttribute resolves once enforcement lands (phase 3).
builder.Services.AddScoped<IIamService>(sp => new IamService(connectionString));
builder.Services.AddScoped<IIamDataGuard, IamDataGuard>();
// Sessions + employee termination / suspension / rehire (migrations 636-638).
builder.Services.AddScoped<IEmployeeAccessService>(sp => new EmployeeAccessService(connectionString));
builder.Services.AddScoped<IReadOnlyAccessService>(sp => new ReadOnlyAccessService(connectionString));   // 734_Enock read-only employees
builder.Services.AddHostedService<EmploymentScheduleWorker>();

// Weekly observations (notes per farm + week) — migration 018
builder.Services.AddScoped<IFarmObservationService>(sp => new FarmObservationService(connectionString));

// Chat service
builder.Services.AddScoped<IChatService>(sp => new ChatService(connectionString));

// =================================================================
// NEW SERVICE REGISTRATION FOR MainFlockBatch
// =================================================================
builder.Services.AddScoped<IMainFlockBatchService>(sp => new MainFlockBatchService(connectionString));
// =================================================================

// =================================================================
// Water company module (multi-company support, separate from poultry)
// =================================================================
builder.Services.AddScoped<IWaterProductService>(sp => new WaterProductService(connectionString));
builder.Services.AddScoped<IWaterCustomerService>(sp => new WaterCustomerService(connectionString));
builder.Services.AddScoped<IWaterStockService>(sp => new WaterStockService(connectionString));
builder.Services.AddScoped<IWaterSaleService>(sp => new WaterSaleService(connectionString));
builder.Services.AddScoped<IWaterPaymentService>(sp => new WaterPaymentService(connectionString));
builder.Services.AddScoped<IWaterDashboardService>(sp => new WaterDashboardService(connectionString));

// Phase W1: Water Production (Boreholes, Machines, Production Batches, Quality Tests, Daily Pumping Logs)
builder.Services.AddScoped<IWaterBoreholeService>(sp => new WaterBoreholeService(connectionString));
builder.Services.AddScoped<IWaterMachineService>(sp => new WaterMachineService(connectionString));
builder.Services.AddScoped<IWaterProductionBatchService>(sp => new WaterProductionBatchService(connectionString));
// Migration 193: Daily Production — day totals allocated across machines, posting
// into real production batches (the water mirror of poultry Batch Production)
builder.Services.AddScoped<IWaterDailyProductionService>(sp => new WaterDailyProductionService(connectionString));
// Migration 063: Production Recipes + Raw Material Usage history
builder.Services.AddScoped<IWaterProductionRecipeService>(sp => new WaterProductionRecipeService(connectionString));
// Migration 067: Production Loss page
builder.Services.AddScoped<IWaterProductionLossService>(sp => new WaterProductionLossService(connectionString));
// Migration 068: Farm-level settings (currency)
builder.Services.AddScoped<IWaterFarmSettingsService>(sp => new WaterFarmSettingsService(connectionString));
builder.Services.AddScoped<IWaterQualityTestService>(sp => new WaterQualityTestService(connectionString));
builder.Services.AddScoped<IWaterDailyPumpingLogService>(sp => new WaterDailyPumpingLogService(connectionString));

// Phase W2: Water Distribution (Drivers, Vehicles, Routes, Vehicle Loadings, Driver Returns + reconciliation, Shortages)
builder.Services.AddScoped<IWaterDriverService>(sp => new WaterDriverService(connectionString));
builder.Services.AddScoped<IWaterVehicleService>(sp => new WaterVehicleService(connectionString));
builder.Services.AddScoped<IWaterRouteService>(sp => new WaterRouteService(connectionString));
builder.Services.AddScoped<IWaterVehicleLoadingService>(sp => new WaterVehicleLoadingService(connectionString));
builder.Services.AddScoped<IWaterDriverReturnService>(sp => new WaterDriverReturnService(connectionString));
builder.Services.AddScoped<IWaterDriverShortageService>(sp => new WaterDriverShortageService(connectionString));

// Phase W3: Water Raw Materials + Daily Closing + Loss Records + Reports
builder.Services.AddScoped<IWaterRawMaterialItemService>(sp => new WaterRawMaterialItemService(connectionString));
builder.Services.AddScoped<IWaterRawMaterialPurchaseService>(sp => new WaterRawMaterialPurchaseService(connectionString));
builder.Services.AddScoped<IWaterRawMaterialUsageService>(sp => new WaterRawMaterialUsageService(connectionString));
builder.Services.AddScoped<IWaterLossRecordService>(sp => new WaterLossRecordService(connectionString));
builder.Services.AddScoped<IWaterInternalUsageService>(sp => new WaterInternalUsageService(connectionString));
builder.Services.AddScoped<IPoultryInternalUsageService>(sp => new PoultryInternalUsageService(connectionString));
builder.Services.AddScoped<IGenericInternalUsageService>(sp => new GenericInternalUsageService(connectionString));
builder.Services.AddScoped<IWaterDailyClosingService>(sp => new WaterDailyClosingService(connectionString));
builder.Services.AddScoped<IWaterReportService>(sp => new WaterReportService(connectionString));

// Poultry Inventory + Raw Materials (additive; mirrors the Water raw-material services)
builder.Services.AddScoped<IPoultryRawMaterialItemService>(sp => new PoultryRawMaterialItemService(connectionString));
builder.Services.AddScoped<IPoultryRawMaterialPurchaseService>(sp => new PoultryRawMaterialPurchaseService(connectionString));
// 345. Receive Purchase: supplier invoice -> stock + payable + payment in one call.
builder.Services.AddScoped<IPoultryPurchaseReceiptService>(sp => new PoultryPurchaseReceiptService(connectionString));
builder.Services.AddScoped<IWaterPurchaseReceiptService>(sp => new WaterPurchaseReceiptService(connectionString));   // 462
// 347. Flock Lifecycle Assistant: farm-defined plans and the reminders they raise per flock.
builder.Services.AddScoped<IPoultryLifecycleService>(sp => new PoultryLifecycleService(connectionString));
// 348. Recurring Expense Engine -- shared by every company type. One poster per
// expense module, each calling that module's existing expense service.
builder.Services.AddScoped<IRecurringExpensePoster, PoultryRecurringExpensePoster>();
builder.Services.AddScoped<IRecurringExpensePoster, WaterRecurringExpensePoster>();
builder.Services.AddScoped<IRecurringExpensePoster, GenericRecurringExpensePoster>();
builder.Services.AddScoped<IRecurringExpensePoster>(sp => new HotelRecurringExpensePoster(connectionString));
builder.Services.AddScoped<IRecurringExpensePoster, RestaurantRecurringExpensePoster>();
builder.Services.AddScoped<IRecurringExpenseService>(sp => new RecurringExpenseService(connectionString, sp.GetServices<IRecurringExpensePoster>()));
builder.Services.AddHostedService<RecurringExpenseWorker>();
builder.Services.AddScoped<IPoultryRawMaterialUsageService>(sp => new PoultryRawMaterialUsageService(connectionString));
builder.Services.AddScoped<IPoultryProductService>(sp => new PoultryProductService(connectionString));
builder.Services.AddScoped<IPoultryStockService>(sp => new PoultryStockService(connectionString));
builder.Services.AddScoped<IPoultryProductionRecipeService>(sp => new PoultryProductionRecipeService(connectionString));
builder.Services.AddScoped<IPoultryProductionBatchService>(sp => new PoultryProductionBatchService(connectionString));
builder.Services.AddScoped<IPoultryFeedFormulaService>(sp => new PoultryFeedFormulaService(connectionString));
builder.Services.AddScoped<IPoultryFeedProductionBatchService>(sp => new PoultryFeedProductionBatchService(connectionString));
builder.Services.AddScoped<IPoultryLossRecordService>(sp => new PoultryLossRecordService(connectionString));
builder.Services.AddScoped<IPoultryDailyClosingService>(sp => new PoultryDailyClosingService(connectionString));
builder.Services.AddScoped<IPoultryReportService>(sp => new PoultryReportService(connectionString));
builder.Services.AddScoped<IPoultryDeliveryService>(sp => new PoultryDeliveryService(connectionString));
// Poultry Driver Distribution (Drivers, Vehicles, Routes, Vehicle Loadings, Driver
// Returns + reconciliation, Shortages, Delivery Expenses, Reports). Migrations 138-140.
builder.Services.AddScoped<IPoultryDriverDistributionService>(sp => new PoultryDriverDistributionService(connectionString));

// Phase W4: Finance — expense categories + expenses (approval workflow + cash
// side-effects), multi-account cash accounts + ledger, cash transfers (paired
// TransferOut/TransferIn), customer ledger. Schema: migration 047. SPs: 048.
builder.Services.AddScoped<IWaterExpenseCategoryService>(sp => new WaterExpenseCategoryService(connectionString));
builder.Services.AddScoped<IWaterExpenseService>(sp => new WaterExpenseService(connectionString));
// Migration 076: Suppliers master list (Paid To). Used by Expenses, RM purchases.
builder.Services.AddScoped<IWaterSupplierService>(sp => new WaterSupplierService(connectionString));
builder.Services.AddScoped<IWaterCashAccountService>(sp => new WaterCashAccountService(connectionString));
builder.Services.AddScoped<IWaterCashTransferService>(sp => new WaterCashTransferService(connectionString));
builder.Services.AddScoped<IWaterCashReconciliationService>(sp => new WaterCashReconciliationService(connectionString));
builder.Services.AddScoped<IWaterCustomerLedgerService>(sp => new WaterCustomerLedgerService(connectionString));
// Owner money (258): contributions and draws, kept out of revenue and expense.
// This is the capital record migration 236 recorded as a KNOWN GAP -- before it,
// an owner injection could only be typed as a raw cash-account adjustment,
// which the water cash flow does not read.
builder.Services.AddScoped<IWaterOwnerMoneyService>(sp => new WaterOwnerMoneyService(connectionString));
// Loans (259): borrowed money, repayments split into principal, interest and
// fees, and exactly one cash movement per repayment.
builder.Services.AddScoped<IWaterLoanService>(sp => new WaterLoanService(connectionString));
// Employee Loans & Advances (313/314) -- money lent TO staff, the mirror
// of the line above. Also serves the water structured payroll deductions.
builder.Services.AddScoped<IWaterEmployeeLoanService>(sp => new WaterEmployeeLoanService(connectionString));
// Financial settings (274): when inventory costs reach the P&L. Two independent
// choices, packaging and treatment, resolved against item overrides by the SPs.
// Also carries the per-item override read/write, which on the water side is its
// own pair of SPs rather than columns on the item list -- see the service.
builder.Services.AddScoped<IWaterFinancialSettingsService>(sp => new WaterFinancialSettingsService(connectionString));
// Asset register + depreciation (283, 284): boreholes, machines, tanks and
// vehicles the company owns, charged to the P&L over their useful life without
// ever moving money.
builder.Services.AddScoped<IWaterCapitalAssetService>(sp => new WaterCapitalAssetService(connectionString));
// Deferred inventory costs (281): reads only -- which purchase lots still hold
// cost that has not reached Profit & Loss, what drew it down, and why a lot can
// sit still while stock is consumed. No writer; recognition happens on the
// consumption rail.
builder.Services.AddScoped<IWaterDeferredInventoryCostService>(sp => new WaterDeferredInventoryCostService(connectionString));

// Poultry Cash Accounts (port of the Water cash module). Multi-account cash
// management + signed ledger + paired transfers. Migrations 128 (schema) + 129 (SPs).
builder.Services.AddScoped<IPoultryCashAccountService>(sp => new PoultryCashAccountService(connectionString));
builder.Services.AddScoped<IPoultryCashReconciliationService>(sp => new PoultryCashReconciliationService(connectionString));
builder.Services.AddScoped<IPoultryCashTransferService>(sp => new PoultryCashTransferService(connectionString));
// Owner money (253): contributions and draws, kept out of revenue and expense.
builder.Services.AddScoped<IPoultryOwnerMoneyService>(sp => new PoultryOwnerMoneyService(connectionString));
// Loans (254): borrowed money, repayments split into principal, interest and
// fees, and exactly one cash movement per repayment.
builder.Services.AddScoped<IPoultryLoanService>(sp => new PoultryLoanService(connectionString));
// Employee Loans & Advances (305/306) -- money lent TO staff, the mirror
// of the line above. Also serves the structured payroll deductions, because
// a loan repayment deduction is the reason that table exists.
builder.Services.AddScoped<IPoultryEmployeeLoanService>(sp => new PoultryEmployeeLoanService(connectionString));
builder.Services.AddScoped<IPoultryEmployeeCreditService>(sp => new PoultryEmployeeCreditService(connectionString));
builder.Services.AddScoped<IGenericEmployeeCreditService>(sp => new GenericEmployeeCreditService(connectionString));   // 450
builder.Services.AddScoped<IWaterEmployeeCreditService>(sp => new WaterEmployeeCreditService(connectionString));   // 460
builder.Services.AddScoped<IGenericDeferredInventoryCostService>(sp => new GenericDeferredInventoryCostService(connectionString));   // 452
builder.Services.AddScoped<IGenericCostingService>(sp => new GenericCostingService(connectionString));   // 555 inventory costing
builder.Services.AddScoped<IGenericStockMovementService>(sp => new GenericStockMovementService(connectionString));   // 574 stock movements
builder.Services.AddScoped<IGenericInventoryTrackingService>(sp => new GenericInventoryTrackingService(connectionString));   // 701 batch / serial tracking
builder.Services.AddScoped<IGenericProjectSalesService>(sp => new GenericProjectSalesService(connectionString));   // 608-611 project sales, returns, payment splits
builder.Services.AddScoped<IGenericInventoryVisibilityService>(sp => new GenericInventoryVisibilityService(connectionString));   // 613 inventory details, purchase project change
builder.Services.AddScoped<IGenericCapitalAssetService>(sp => new GenericCapitalAssetService(connectionString));   // 453
builder.Services.AddScoped<IGenericPayRunService>(sp => new GenericPayRunService(connectionString));                     // 451
builder.Services.AddScoped<IGenericPayrollTemplateService>(sp => new GenericPayrollTemplateService(connectionString));   // 451
builder.Services.AddScoped<IGenericPayrollDeductionService>(sp => new GenericPayrollDeductionService(connectionString)); // 451
// 318. Per-user, per-company Quick Links. A preference store, not an access one.
builder.Services.AddScoped<IUserQuickLinkService>(sp => new UserQuickLinkService(connectionString));
// 329/330. Platform billing: the Business Office's consolidated subscription.
// Paystack sits behind IPlatformPaymentProvider; the key comes from env
// (PAYSTACK_SECRET_KEY) and when absent every checkout answers "not
// configured" instead of failing. The worker is the single billing scheduler.
builder.Services.AddHttpClient();
// Consolidated billing now settles through Stripe (the GH market's provider is
// 'stripe'). The invoice stays in its own currency (GHS); StripePlatformProvider
// converts the total to USD for the card charge at PLATFORM_GHS_PER_USD and
// reports the original GHS amount back to settlement, so the invoice is credited
// in full. The Paystack provider class is kept for when a Paystack market reopens.
builder.Services.AddSingleton<PoultryFarmAPIWeb.Business.ICurrencyConverter, PoultryFarmAPIWeb.Business.CurrencyConverter>();
builder.Services.AddSingleton<IPlatformPaymentProvider>(sp => new StripePlatformProvider(
    builder.Configuration["STRIPE_SECRET_KEY"] ?? builder.Configuration["StripeSettings:PrivateKey"] ?? "",
    builder.Configuration["STRIPE_PLATFORM_WEBHOOK_SECRET"] ?? builder.Configuration["StripeSettings:PlatformWHSecret"] ?? "",
    decimal.TryParse(builder.Configuration["PLATFORM_GHS_PER_USD"], out var platformGhsPerUsd) ? platformGhsPerUsd : 12m,
    fx: sp.GetRequiredService<PoultryFarmAPIWeb.Business.ICurrencyConverter>()));
builder.Services.AddScoped<PlatformBillingService>(sp => new PlatformBillingService(
    connectionString,
    sp.GetRequiredService<IPlatformPaymentProvider>(),
    sp.GetRequiredService<ILogger<PlatformBillingService>>(),
    sp.GetRequiredService<PoultryFarmAPIWeb.Business.IEmailService>(),
    sp.GetRequiredService<IConfiguration>(),
    sp.GetRequiredService<PoultryFarmAPIWeb.Business.ICurrencyConverter>()));
builder.Services.AddScoped<IPlatformBillingService>(sp => sp.GetRequiredService<PlatformBillingService>());
// The ADMIN APP surface shares the same instance: one config loader, one
// evaluation path, one discount/credit pipeline (admin-app spec).
builder.Services.AddScoped<IPlatformBillingAdminService>(sp => sp.GetRequiredService<PlatformBillingService>());
builder.Services.AddHostedService<PlatformBillingWorker>();
// Financial settings (261): when inventory costs reach the P&L. Two independent
// choices, feed and medication, resolved against item overrides by the SPs.
builder.Services.AddScoped<IPoultryFinancialSettingsService>(sp => new PoultryFinancialSettingsService(connectionString));
// Company time (298). Cross-vertical on purpose: one company, one business day.
builder.Services.AddScoped<ICompanyTimeService>(sp => new CompanyTimeService(connectionString));
// Company logo (743): printed on every company type's receipts and invoices.
builder.Services.AddScoped<ICompanyLogoService>(sp => new CompanyLogoService(connectionString));
builder.Services.AddScoped<IGenericRegionalSettingsService>(sp => new GenericRegionalSettingsService(connectionString));
builder.Services.AddScoped<IGenericTaxConfigService>(sp => new GenericTaxConfigService(connectionString));
builder.Services.AddScoped<IGenericVehicleService>(sp => new GenericVehicleService(connectionString));
builder.Services.AddScoped<IGenericVehicleLoadingService>(sp => new GenericVehicleLoadingService(connectionString));
builder.Services.AddScoped<IGenericDriverReturnService>(sp => new GenericDriverReturnService(connectionString));
builder.Services.AddScoped<IGenericCustomerOrderService>(sp => new GenericCustomerOrderService(connectionString));
builder.Services.AddScoped<IGenericDeliveryAssignmentService>(sp => new GenericDeliveryAssignmentService(connectionString));
builder.Services.AddScoped<IHospitalityRegionalSettingsService>(sp => new HospitalityRegionalSettingsService(connectionString));
// Missing Activity Detector (332). Each IActivityCheck is one deterministic
// "expected but not done" question; ActivityCheckService runs the ones that
// apply to the company's type. A new check is one class + one line here.
builder.Services.AddScoped<IActivityCheck>(sp => new PoultryProductionCompletenessCheck(connectionString));
// Egg sorting (344): earlier days' eggs still unsorted. Silent unless the farm sorts.
builder.Services.AddScoped<IActivityCheck>(sp => new PoultryUnsortedEggsCheck(connectionString));
builder.Services.AddScoped<IActivityCheckService, ActivityCheckService>();
builder.Services.AddScoped<IPoultryProductionGapService>(sp => new PoultryProductionGapService(connectionString));
// Daily Farm Closing / management control (333): the workspace, close, reopen
// history and policy. The status provider is what a module-neutral Business
// Office "Today: Closed / Not Closed" view reads; other modules add their own.
builder.Services.AddScoped<IPoultryDailyClosingControlService>(sp => new PoultryDailyClosingControlService(connectionString));
builder.Services.AddScoped<IDailyClosingStatusProvider, PoultryDailyClosingStatusProvider>();
// Distribute Feed (335): posts feed lines through spproductionrecord_update.
builder.Services.AddScoped<IPoultryFeedDistributionService>(sp => new PoultryFeedDistributionService(connectionString));
// 389: Feed Usage draws feed from stock as production-record feed lines.
builder.Services.AddScoped<IPoultryFeedUsageEntryService>(sp => new PoultryFeedUsageEntryService(connectionString));
// Days of supply (337): how long each raw material lasts at its actual usage.
builder.Services.AddScoped<IPoultryStockSupplyService>(sp => new PoultryStockSupplyService(connectionString));
builder.Services.AddScoped<IWaterStockSupplyService>(sp => new WaterStockSupplyService(connectionString));   // 464
// Flock anomaly detection (338): deterministic signals, one alert per flock per
// day, append-only history. Rules live in SQL; this only maps rows.
builder.Services.AddScoped<IPoultryFlockAnomalyService>(sp => new PoultryFlockAnomalyService(connectionString));
// Treatment campaigns (339): medication for many flocks over one or more days,
// posted as medication lines through spproductionrecord_update.
builder.Services.AddScoped<IPoultryTreatmentCampaignService>(sp => new PoultryTreatmentCampaignService(connectionString));
// 538/539. Medications & Vaccinations.
builder.Services.AddScoped<IPoultryMedicationService>(sp => new PoultryMedicationService(connectionString));
// Livestock (458+): one gateway to the splivestock* functions, which return
// JSON shaped for the web app. See Business/LivestockDb.cs.
builder.Services.AddScoped<ILivestockDb>(sp => new LivestockDb(connectionString));
// 400: flock weigh-ins (broilers phase 2).
builder.Services.AddScoped<IFlockWeighInService>(sp => new FlockWeighInService(connectionString));
// Egg Sorting Workspace (341-343): egg classes in the one stock ledger and the
// Unsorted -> size transformation. Rules live in SQL; this only maps rows.
builder.Services.AddScoped<IPoultryEggSortingService>(sp => new PoultryEggSortingService(connectionString));
builder.Services.AddScoped<IPoultryInventoryValuationService>(sp => new PoultryInventoryValuationService(connectionString));
builder.Services.AddScoped<IPoultryDeferredInventoryCostService>(sp => new PoultryDeferredInventoryCostService(connectionString));
builder.Services.AddScoped<IPoultryCapitalAssetService>(sp => new PoultryCapitalAssetService(connectionString));
builder.Services.AddScoped<IPoultryProfitLossService>(sp => new PoultryProfitLossService(connectionString));
builder.Services.AddScoped<IHotelProfitLossService>(sp => new HotelProfitLossService(connectionString));
// 316. The water P&L's analytical layer. Reads spwaterreport_periodpnl through
// spwaterreport_plsummary and never recomputes what it reports.
builder.Services.AddScoped<IWaterProfitLossService>(sp => new WaterProfitLossService(connectionString));

// Poultry Staff + Attendance + Payroll (port of the Water W6 module). Payroll
// approve upserts a linked dbo.Expense (Category 'Payroll'); mark-paid posts a
// CashOut against the run's PoultryCashAccountId. Migrations 126/127 (staff),
// 130/131 (payroll), 125 (expense linkage).
builder.Services.AddScoped<IPoultryStaffService>(sp => new PoultryStaffService(connectionString));
builder.Services.AddScoped<IPoultryStaffAttendanceService>(sp => new PoultryStaffAttendanceService(connectionString));
builder.Services.AddScoped<IPoultryPayrollService>(sp => new PoultryPayrollService(connectionString));
builder.Services.AddScoped<IPoultryPayrollTemplateService>(sp => new PoultryPayrollTemplateService(connectionString));   // 419

// Phase W5: Water Company profile (setup metadata: brand, business type,
// water source, default currency/bag-sachet count, owner contact). Setup SP
// is idempotent and also runs the finance defaults seed. Migration 049.
builder.Services.AddScoped<IWaterCompanyService>(sp => new WaterCompanyService(connectionString));

// The Poultry counterpart (brand, Layers/Broilers/Both, housing system, default
// currency/eggs-per-crate, capacity, owner contact). Before migration 212 the
// poultry "farm profile" lived only in browser localStorage, so nothing
// persisted and nothing server-side could read it. Setup is idempotent and also
// runs sppoultryfinance_seeddefaults. Migration 212.
builder.Services.AddScoped<IPoultryCompanyService>(sp => new PoultryCompanyService(connectionString));

// Phase W6: Staff + Attendance + Payroll. Payroll items use a computed NetPay
// column; spWaterPayrollItem_Upsert rolls run totals atomically. Mark-paid
// writes one CashOut for the run total against the run's WaterCashAccountId.
// Migrations 050 (schema) + 051 (SPs).
builder.Services.AddScoped<IWaterStaffService>(sp => new WaterStaffService(connectionString));
builder.Services.AddScoped<IWaterStaffAttendanceService>(sp => new WaterStaffAttendanceService(connectionString));
builder.Services.AddScoped<IWaterPayrollService>(sp => new WaterPayrollService(connectionString));

// Phase W7: Maintenance logs for machines/vehicles/boreholes/generators.
// Complete-SP can also book a CashOut for repair cost against a cash account
// (idempotent — CashTransactionWritten guards double-booking). Migration 052.
builder.Services.AddScoped<IWaterMaintenanceLogService>(sp => new WaterMaintenanceLogService(connectionString));

// Prompt 4 — Business Office announcements / notifications (migration 121).
builder.Services.AddScoped<IAnnouncementService>(sp => new AnnouncementService(connectionString));

// Today's numbers on the Business Office company cards (migration 195).
builder.Services.AddScoped<IBusinessOfficeService>(sp => new BusinessOfficeService(connectionString));

// Water report/closing → PDF → email. Depends only on already-registered DI
// services (IWaterReportService for report data, IEmailService for delivery).
builder.Services.AddScoped<IWaterReportEmailService, WaterReportEmailService>();

// Composes + sends notification emails (report share, credentials, welcome).
// Owns the HTML templates that used to live in EmailController; delivers via
// IEmailService.
builder.Services.AddScoped<IEmailNotificationService, EmailNotificationService>();
// =================================================================

// =================================================================
// Generic Company module (multi-company support: shops, restaurants,
// hotels, salons, pharmacies, etc.). Foundation only in Phase 1:
// profile, business categories, expense categories, cash accounts,
// customer/supplier type and payment-method seeds.
// =================================================================
builder.Services.AddScoped<IGenericCompanyService>(sp => new GenericCompanyService(connectionString));

// Phase 2: Products + Services + Inventory (stock movements, stock adjustments
// with Draft → Submitted → Approved/Rejected workflow).
builder.Services.AddScoped<IGenericProductService>(sp => new GenericProductService(connectionString));
builder.Services.AddScoped<IGenericServiceCatalogService>(sp => new GenericServiceCatalogService(connectionString));
builder.Services.AddScoped<IGenericInventoryService>(sp => new GenericInventoryService(connectionString));
builder.Services.AddScoped<IGenericProductionRecordService>(sp => new GenericProductionRecordService(connectionString));
builder.Services.AddScoped<IGenericDeliveryService>(sp => new GenericDeliveryService(connectionString));
builder.Services.AddScoped<IGenericDriverService>(sp => new GenericDriverService(connectionString));
builder.Services.AddScoped<IGenericRouteService>(sp => new GenericRouteService(connectionString));
builder.Services.AddScoped<IGenericLoanService>(sp => new GenericLoanService(connectionString));
builder.Services.AddScoped<IGenericAssetService>(sp => new GenericAssetService(connectionString));
builder.Services.AddScoped<IGenericCustomerCreditService>(sp => new GenericCustomerCreditService(connectionString));
builder.Services.AddScoped<IGenericSupplierCreditService>(sp => new GenericSupplierCreditService(connectionString));
builder.Services.AddScoped<IGenericSupplierCreditsLedgerService>(sp => new GenericSupplierCreditsLedgerService(connectionString));   // 449
builder.Services.AddScoped<IGenericDeferredCostService>(sp => new GenericDeferredCostService(connectionString));
builder.Services.AddScoped<IGenericCustomerCreditApplicationService>(sp => new GenericCustomerCreditApplicationService(connectionString));  // 473 Phase A
builder.Services.AddScoped<IGenericBulkPaymentService>(sp => new GenericBulkPaymentService(connectionString));  // 473 Phase B
builder.Services.AddScoped<IGenericCustomerCreditRefundService>(sp => new GenericCustomerCreditRefundService(connectionString));  // 473 Phase C

// Phase 3: Customers + Sales + Customer Payments + Cash Transactions.
// Sale_Approve is the meaty one: writes stock movement SaleOut per product,
// CashTransaction CashIn for AmountPaid, CustomerLedger SaleDebit + balance
// update if Balance > 0 — all in one transaction.
builder.Services.AddScoped<IGenericCustomerService>(sp => new GenericCustomerService(connectionString));
builder.Services.AddScoped<IGenericSaleService>(sp => new GenericSaleService(connectionString));
builder.Services.AddScoped<IGenericCashTransactionService>(sp => new GenericCashTransactionService(connectionString));

// Phase 5: business templates, service plans, subscriptions, billing runs and
// Customer Balances (migrations 242-244). Billing is user-triggered on purpose:
// there is no scheduler anywhere in this API.
builder.Services.AddScoped<IGenericBusinessTemplateService>(sp => new GenericBusinessTemplateService(connectionString));
builder.Services.AddScoped<IGenericSubscriptionService>(sp => new GenericSubscriptionService(connectionString));
builder.Services.AddScoped<IGenericBillingService>(sp => new GenericBillingService(connectionString));
builder.Services.AddScoped<IGenericInvoiceDocumentService>(sp => new GenericInvoiceDocumentService(connectionString));
builder.Services.AddScoped<IGenericBalanceService>(sp => new GenericBalanceService(connectionString));
// Phase 6: the money-out side (migration 249) -- recurring expenses, staff
// and contractor payments, and owner contributions and draws.
builder.Services.AddScoped<IGenericMoneyOutService>(sp => new GenericMoneyOutService(connectionString));
// Phase 7: the read side (migration 250) -- the subscription dashboard and the
// reports that were not already answerable from an existing function.
builder.Services.AddScoped<IGenericSubscriptionReportService>(sp => new GenericSubscriptionReportService(connectionString));
// Phase C: school-specific classes and academic terms (migration 366).
builder.Services.AddScoped<IGenericSchoolService>(sp => new GenericSchoolService(connectionString));
builder.Services.AddScoped<IGenericPharmacyService>(sp => new GenericPharmacyService(connectionString));   // 515
builder.Services.AddScoped<IGenericClothingService>(sp => new GenericClothingService(connectionString));   // 528
builder.Services.AddScoped<IGenericCarService>(sp => new GenericCarService(connectionString));               // 553
builder.Services.AddScoped<IGenericCarDealershipService>(sp => new GenericCarDealershipService(connectionString));   // 724-727 Phase 4
builder.Services.AddScoped<IGenericGarageService>(sp => new GenericGarageService(connectionString));         // 616
builder.Services.AddScoped<IGenericCleaningService>(sp => new GenericCleaningService(connectionString));     // 678
builder.Services.AddScoped<IGenericFashionService>(sp => new GenericFashionService(connectionString));       // 693
builder.Services.AddScoped<IGenericSoftwareService>(sp => new GenericSoftwareService(connectionString));     // 735
builder.Services.AddScoped<IGenericWorkService>(sp => new GenericWorkService(connectionString));     // 757
builder.Services.AddScoped<IGenericElectronicsService>(sp => new GenericElectronicsService(connectionString)); // 553
builder.Services.AddScoped<IGenericWholesalerService>(sp => new GenericWholesalerService(connectionString));   // 555
builder.Services.AddScoped<IGenericBakeryService>(sp => new GenericBakeryService(connectionString));           // 556
builder.Services.AddScoped<IGenericGroceryService>(sp => new GenericGroceryService(connectionString));         // 557
builder.Services.AddScoped<IGenericBarbershopService>(sp => new GenericBarbershopService(connectionString)); // 561
builder.Services.AddScoped<IGenericSalonService>(sp => new GenericSalonService(connectionString));           // 561
builder.Services.AddScoped<IGenericAutoRepairService>(sp => new GenericAutoRepairService(connectionString)); // 562
builder.Services.AddScoped<IGenericTailorService>(sp => new GenericTailorService(connectionString));         // 562
builder.Services.AddScoped<IGenericLaundryService>(sp => new GenericLaundryService(connectionString));       // 563
builder.Services.AddScoped<IGenericFreelancerService>(sp => new GenericFreelancerService(connectionString)); // 563
builder.Services.AddScoped<IGenericHardwareShopService>(sp => new GenericHardwareShopService(connectionString)); // 564
builder.Services.AddScoped<IGenericProduceSellerService>(sp => new GenericProduceSellerService(connectionString)); // 564
builder.Services.AddScoped<ICropProductionService>(sp => new CropProductionService(connectionString)); // 668

// Phase 4: Suppliers + Purchases + Expenses + Cash Transfers (the money-out
// side). Purchase_Approve mirrors Sale_Approve; Expense_Approve branches on
// PaymentMethod (Credit → supplier ledger vs cash account → CashOut);
// CashTransfer_Approve writes a paired TransferOut/TransferIn.
builder.Services.AddScoped<IGenericSupplierService>(sp => new GenericSupplierService(connectionString));
builder.Services.AddScoped<IGenericPurchaseService>(sp => new GenericPurchaseService(connectionString));
builder.Services.AddScoped<IGenericExpenseRecordService>(sp => new GenericExpenseRecordService(connectionString));
// 482-486: Projects & Contracts (Generic).
builder.Services.AddScoped<IGenericProjectDb>(sp => new GenericProjectDb(connectionString));
// 545: Partnership & Capital -- body-dependent permission checks (approve-on-save, partner reversals).
builder.Services.AddScoped<IGenericPartnerAccess, GenericPartnerAccess>();
builder.Services.AddScoped<IGenericCashTransferService>(sp => new GenericCashTransferService(connectionString));

// Phase 5: Daily Closing + Reports + Dashboard. The Submit SP auto-aggregates
// from the immutable tables, so the closing is a snapshot, not re-entered data.
builder.Services.AddScoped<IGenericDailyClosingService>(sp => new GenericDailyClosingService(connectionString));
builder.Services.AddScoped<IGenericReportService>(sp => new GenericReportService(connectionString));

// Advanced Poultry Reports (20 new poultry-only reports under /api/poultry/reports/*).
builder.Services.AddScoped<IPoultryAdvancedReportService>(sp => new PoultryAdvancedReportService(connectionString));
// 481: Egg Cost & Profit Analyzer (read model + its own settings/snapshots)
builder.Services.AddScoped<IPoultryEggCostService>(sp => new PoultryEggCostService(connectionString));
// 509: Advanced Flock Costing (analytical layer: own settings, participation, allocation ledger)
builder.Services.AddScoped<IPoultryAdvancedCostingService>(sp => new PoultryAdvancedCostingService(connectionString));

// Phase 6: Staff + Attendance + Payroll (spec §13, §14). Payroll items use a
// computed NetPay column; spGenericPayrollItem_Upsert rolls run totals
// atomically. MarkPaid writes one CashOut for the run total against the run's
// GenericCashAccountId. Migrations 055 (schema) + 056 (SPs).
builder.Services.AddScoped<IGenericStaffService>(sp => new GenericStaffService(connectionString));
builder.Services.AddScoped<IGenericStaffAttendanceService>(sp => new GenericStaffAttendanceService(connectionString));
builder.Services.AddScoped<IGenericPayrollService>(sp => new GenericPayrollService(connectionString));
// Generic Employee Loans & Advances (migration 387).
builder.Services.AddScoped<IGenericEmployeeLoanService>(sp => new GenericEmployeeLoanService(connectionString));
// =================================================================

// =================================================================
// Hotel company module (multi-company support: hotels)
// Phase H1: Hotel profile, room types, floors, amenities, rooms
// Phase H2: Guests, bookings
// =================================================================
builder.Services.AddScoped<IHotelSetupService>(sp => new HotelSetupService(connectionString));
// Values operators type into an "Other" box, remembered per hotel (migration 300).
builder.Services.AddScoped<IHotelCustomOptionService>(sp => new HotelCustomOptionService(connectionString));
builder.Services.AddScoped<IHotelRoomService>(sp => new HotelRoomService(connectionString));
builder.Services.AddScoped<IHotelGuestService>(sp => new HotelGuestService(connectionString));
builder.Services.AddScoped<IHotelBookingService>(sp => new HotelBookingService(connectionString));
// Phase H3: Front desk (check-in/out) + Housekeeping
builder.Services.AddScoped<IHotelFrontDeskService>(sp => new HotelFrontDeskService(connectionString));
builder.Services.AddScoped<IHotelHousekeepingService>(sp => new HotelHousekeepingService(connectionString));
// Phase H-Email: Hotel email notifications
builder.Services.AddScoped<IHotelEmailService, HotelEmailService>();
// Phase H-Cash: the fire-and-forget HotelCashLedgerService was removed by migration 327 --
// every Hotel cash movement now posts through fnhotelcash_post inside its own transaction.
// Phase H-Cust: Customer balance management
builder.Services.AddScoped<IHotelCustomerService>(sp => new HotelCustomerService(connectionString));
// Phase H-Loan: Employee loans & advances
builder.Services.AddScoped<IHotelEmployeeLoanService>(sp => new HotelEmployeeLoanService(connectionString));
// Phase H-Supp: Supplier balance & payments
builder.Services.AddScoped<IHotelSupplierService>(sp => new HotelSupplierService(connectionString));
// Phase H-Asset: Capital assets & depreciation
builder.Services.AddScoped<IHotelCapitalAssetService>(sp => new HotelCapitalAssetService(connectionString));
// Owner Money, Loans (Financing), Cash Transfers, Reconciliation (migration 331)
builder.Services.AddScoped<IHotelMoneyService>(sp => new HotelMoneyService(connectionString));
builder.Services.AddScoped<IHotelBalanceService>(sp => new HotelBalanceService(connectionString));
builder.Services.AddScoped<IHotelSuppliesService>(sp => new HotelSuppliesService(connectionString));
builder.Services.AddScoped<IHotelFinancialActivityService>(sp => new HotelFinancialActivityService(connectionString));
builder.Services.AddScoped<IGenericFinancialActivityService>(sp => new GenericFinancialActivityService(connectionString));
builder.Services.AddScoped<IWaterFinancialActivityService>(sp => new WaterFinancialActivityService(connectionString));   // 461
builder.Services.AddScoped<ITransactionImpactService>(sp => new TransactionImpactService(connectionString,
    sp.GetRequiredService<IIamService>(), sp.GetRequiredService<IIamDataGuard>()));   // 628 Transaction Impact Explorer
builder.Services.AddScoped<IWaterClosingReportService>(sp => new WaterClosingReportService(connectionString));   // 463
builder.Services.AddScoped<IWaterAlertsService>(sp => new WaterAlertsService(connectionString));   // 465
// =================================================================

// =================================================================
// Restaurant Management System module
// Phase R1: Restaurant profile, menu management
// =================================================================
builder.Services.AddScoped<IRestaurantSetupService>(sp => new RestaurantSetupService(connectionString));
builder.Services.AddScoped<IRestaurantMenuService>(sp => new RestaurantMenuService(connectionString));
// Phase R2: Floor plan + POS / Orders
builder.Services.AddScoped<IRestaurantFloorService>(sp => new RestaurantFloorService(connectionString));
builder.Services.AddScoped<IRestaurantOrderService>(sp => new RestaurantOrderService(connectionString));
// Migration 323: cash accounts, till shifts, transfers, owner money, loans, daily closing
builder.Services.AddScoped<IRestaurantFinanceService>(sp => new RestaurantFinanceService(connectionString));
// Restaurant payroll + staff loans & advances (migration 326)
builder.Services.AddScoped<IRestaurantPayrollService>(sp => new RestaurantPayrollService(connectionString));
// Restaurant Capital Investments/Assets + depreciation (migration 328)
builder.Services.AddScoped<IRestaurantCapitalAssetService>(sp => new RestaurantCapitalAssetService(connectionString));
// Restaurant suppliers, purchases, supplier payments, deferred inventory cost (migration 329)
builder.Services.AddScoped<IRestaurantSupplierService>(sp => new RestaurantSupplierService(connectionString));
builder.Services.AddScoped<IRestaurantInternalUseService>(sp => new RestaurantInternalUseService(connectionString)); // migration 330
builder.Services.AddScoped<IRestaurantCustomerBalanceService>(sp => new RestaurantCustomerBalanceService(connectionString)); // migration 333
builder.Services.AddScoped<IRestaurantFinancialActivityService>(sp => new RestaurantFinancialActivityService(connectionString)); // migration 335
// Phase R3: Kitchen Display System
builder.Services.AddScoped<IRestaurantKdsService>(sp => new RestaurantKdsService(connectionString));
// Phase R4: Reservations & Waitlist
builder.Services.AddScoped<IRestaurantReservationService>(sp => new RestaurantReservationService(connectionString));
// Phase R5: Online Ordering
builder.Services.AddScoped<IRestaurantOnlineOrderService>(sp => new RestaurantOnlineOrderService(connectionString));
// Phase R6: Delivery Management
builder.Services.AddScoped<IRestaurantDeliveryService>(sp => new RestaurantDeliveryService(connectionString));
// Phase R7: Inventory & Recipes
builder.Services.AddScoped<IRestaurantInventoryService>(sp => new RestaurantInventoryService(connectionString));
// Phase R8: Reporting & BI Analytics
builder.Services.AddScoped<IRestaurantReportService>(sp => new RestaurantReportService(connectionString));
// Phase R9: CRM
builder.Services.AddScoped<IRestaurantCRMService>(sp => new RestaurantCRMService(connectionString));
// Phase R10: Loyalty & Rewards
builder.Services.AddScoped<IRestaurantLoyaltyService>(sp => new RestaurantLoyaltyService(connectionString));
// Phase R11: Notifications & Alerts
builder.Services.AddScoped<IRestaurantNotificationService>(sp => new RestaurantNotificationService(connectionString));
// Phase R12: Catering & Events
builder.Services.AddScoped<IRestaurantEventService>(sp => new RestaurantEventService(connectionString));
// Phase R13: Gift Cards
builder.Services.AddScoped<IRestaurantGiftCardService>(sp => new RestaurantGiftCardService(connectionString));
// Phase R14: Expenses & Accounting
builder.Services.AddScoped<IRestaurantExpenseService>(sp => new RestaurantExpenseService(connectionString));
// Phase R15: Restaurant Staff
builder.Services.AddScoped<IRestaurantStaffService>(sp => new RestaurantStaffService(connectionString));
// Migration 291: per-farm custom values for the Restaurant dropdowns that offer "Other"
builder.Services.AddScoped<IRestaurantCustomOptionService>(sp => new RestaurantCustomOptionService(connectionString));
// =================================================================
// =================================================================

// =================================================================
// Email (SMTP via MailKit) — used by EmailController for report PDFs.
// Set EmailConfiguration__From / __SmtpServer / __Port / __UserName /
// __Password on Cloud Run. Leave blank locally to disable.
// =================================================================
var emailConfig = builder.Configuration.GetSection("EmailConfiguration").Get<PoultryFarmAPIWeb.Models.EmailConfiguration>()
    ?? new PoultryFarmAPIWeb.Models.EmailConfiguration();
builder.Services.AddSingleton(emailConfig);
builder.Services.AddScoped<PoultryFarmAPIWeb.Business.IEmailService, PoultryFarmAPIWeb.Business.EmailService>();
// =================================================================

// 2) Add controllers with audit logging
builder.Services.AddControllers(options =>
{
    // IAM enforcement runs BEFORE auditing so a denied request is not recorded
    // as an attempted change. Shadow mode by default (Iam:Enforced = false):
    // it logs what it would have blocked and lets everything through. See
    // Filters/IamEnforcementFilter.cs before switching it on.
    // Sessions first (Session:Enforced, on by default, separate from IAM's
    // shadow mode): an ended sign-in or an ended company membership stops here.
    options.Filters.AddService<PoultryFarmAPIWeb.Filters.SessionEnforcementFilter>();
    options.Filters.AddService<PoultryFarmAPIWeb.Filters.IamEnforcementFilter>();
    options.Filters.AddService<PoultryFarmAPIWeb.Filters.CompanyTypeFilter>();
    options.Filters.AddService<PoultryFarmAPIWeb.Filters.GenericModuleFilter>();
    // 483: a save carrying a project split also needs generic.project-allocations.create.
    options.Filters.AddService<PoultryFarmAPIWeb.Filters.ProjectAssignmentPermissionFilter>();
    // Page access upgrade: approvedBy / reversedBy come from the token, not the request.
    options.Filters.Add<PoultryFarmAPIWeb.Filters.ActorFromTokenFilter>();
    options.Filters.AddService<AuditLogActionFilter>();
});
builder.Services.AddScoped<PoultryFarmAPIWeb.Filters.IamEnforcementFilter>();
builder.Services.AddScoped<PoultryFarmAPIWeb.Filters.SessionEnforcementFilter>();
builder.Services.AddMemoryCache();

// Page access upgrade: authenticated by default. 99 controllers carry no
// [Authorize]; with this on, every endpoint needs a signed-in user unless it is
// marked [AllowAnonymous] (guest QR ordering, the payment webhook, public
// pricing). Off until the shadow run is clean, then switched on together with
// Iam:Enforced — see Filters/IamEnforcementFilter.cs.
if (builder.Configuration.GetValue("Iam:RequireAuthentication", false))
{
    builder.Services.AddAuthorization(options =>
        options.FallbackPolicy = new Microsoft.AspNetCore.Authorization.AuthorizationPolicyBuilder()
            .RequireAuthenticatedUser()
            .Build());
}
builder.Services.AddScoped<PoultryFarmAPIWeb.Filters.ProjectAssignmentPermissionFilter>();
builder.Services.AddScoped<PoultryFarmAPIWeb.Filters.CompanyTypeFilter>();
builder.Services.AddScoped<PoultryFarmAPIWeb.Filters.GenericModuleFilter>();
builder.Services.AddScoped<AuditLogActionFilter>();
builder.Services.AddSignalR();

// 2b) Friendly auto-validation messages for Water + Generic routes only.
//     ASP.NET's default `[ApiController]` model-binding error for a missing
//     [FromQuery] farmId is "The farmId field is required." — leaks the param
//     name (which says "farm") to end users on Water and Generic Company
//     pages where the app's noun is "company", not "farm".
//
//     This factory only rewrites for /api/Water/* and /api/generic-company/*
//     paths so that poultry endpoints — which legitimately deal with farms —
//     keep the original wording. Pure string rewrite on the error MESSAGE
//     (not the key) so frontend code that inspects `errors.farmId` keeps
//     working.
builder.Services.Configure<Microsoft.AspNetCore.Mvc.ApiBehaviorOptions>(options =>
{
    options.InvalidModelStateResponseFactory = context =>
    {
        var path = context.HttpContext.Request.Path.Value ?? string.Empty;
        var rewrite = path.StartsWith("/api/Water/",          StringComparison.OrdinalIgnoreCase)
                   || path.StartsWith("/api/generic-company", StringComparison.OrdinalIgnoreCase);

        var errors = new Dictionary<string, string[]>(StringComparer.OrdinalIgnoreCase);
        foreach (var kvp in context.ModelState)
        {
            var modelErrors = kvp.Value?.Errors;
            if (modelErrors is null || modelErrors.Count == 0) continue;

            var messages = new string[modelErrors.Count];
            for (int i = 0; i < modelErrors.Count; i++)
            {
                var msg = modelErrors[i].ErrorMessage;
                if (rewrite && !string.IsNullOrEmpty(msg))
                {
                    // "The farmId field is required." → "The Company ID field is required."
                    msg = msg.Replace("farmId", "Company ID", StringComparison.Ordinal)
                             .Replace("FarmId", "Company ID", StringComparison.Ordinal);
                }
                messages[i] = msg ?? string.Empty;
            }
            errors[kvp.Key] = messages;
        }

        var problem = new Microsoft.AspNetCore.Mvc.ValidationProblemDetails(errors)
        {
            Type     = "https://tools.ietf.org/html/rfc9110#section-15.5.1",
            Title    = "One or more validation errors occurred.",
            Status   = StatusCodes.Status400BadRequest,
            Instance = context.HttpContext.Request.Path,
        };
        return new Microsoft.AspNetCore.Mvc.BadRequestObjectResult(problem)
        {
            ContentTypes = { "application/problem+json" }
        };
    };
});

// Learn more about configuring Swagger/OpenAPI at https://aka.ms/aspnetcore/swashbuckle
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    // Two controllers can each nest a request class with the same name (e.g.
    // PoultryEggCostController.ReasonBody and PoultryAdvancedCostingController.
    // ReasonBody); Swagger's default schema id is the bare class name, so they
    // collide and /swagger/v1/swagger.json returns 500. Nested types get their
    // declaring type as a prefix; everything else keeps its default id.
    var defaultSchemaId = c.SchemaGeneratorOptions.SchemaIdSelector;
    c.CustomSchemaIds(t => t.IsNested && !t.IsGenericType && t.DeclaringType is not null
        ? t.DeclaringType.Name + t.Name
        : defaultSchemaId(t));

    // Adds the "Authorize" button to Swagger UI so [Authorize] endpoints (e.g.
    // EmailController) can be tested. Paste the raw JWT from the Login API — the
    // Bearer scheme prefixes "Bearer " for you, so don't include it.
    var jwtScheme = new Microsoft.OpenApi.Models.OpenApiSecurityScheme
    {
        Name = "Authorization",
        Description = "Enter your JWT bearer token (without the \"Bearer \" prefix).",
        In = Microsoft.OpenApi.Models.ParameterLocation.Header,
        Type = Microsoft.OpenApi.Models.SecuritySchemeType.Http,
        Scheme = "bearer",
        BearerFormat = "JWT",
        Reference = new Microsoft.OpenApi.Models.OpenApiReference
        {
            Type = Microsoft.OpenApi.Models.ReferenceType.SecurityScheme,
            Id = "Bearer",
        },
    };
    c.AddSecurityDefinition("Bearer", jwtScheme);
    c.AddSecurityRequirement(new Microsoft.OpenApi.Models.OpenApiSecurityRequirement
    {
        [jwtScheme] = Array.Empty<string>(),
    });
});

// Cloud Run / reverse proxies: honor X-Forwarded-Proto so redirects and Swagger work over HTTPS
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    options.KnownNetworks.Clear();
    options.KnownProxies.Clear();
});

builder.Services.AddAuthentication(cfg =>
{
    cfg.DefaultAuthenticateScheme = JwtBearerDefaults.AuthenticationScheme;
    cfg.DefaultChallengeScheme = JwtBearerDefaults.AuthenticationScheme;
}).AddJwtBearer(options =>
{
    options.RequireHttpsMetadata = false;
    options.TokenValidationParameters = new TokenValidationParameters
    {
        ValidateIssuerSigningKey = true,
        IssuerSigningKey = new SymmetricSecurityKey(jwtKeyBytes),
        ValidIssuer = builder.Configuration["JWT:ValidIssuer"],
        ValidateIssuer = true,
        ValidateAudience = false,
        RoleClaimType = System.Security.Claims.ClaimTypes.Role,
        NameClaimType = System.Security.Claims.ClaimTypes.NameIdentifier,
    };
    // Sessions (migration 637): say WHY a token was refused, so the web app can
    // renew an expired token quietly but show "session ended" for a real end.
    options.Events = new Microsoft.AspNetCore.Authentication.JwtBearer.JwtBearerEvents
    {
        OnAuthenticationFailed = ctx =>
        {
            ctx.HttpContext.Items[PoultryFarmAPIWeb.Filters.SessionEnforcementFilter.FailureItem] =
                ctx.Exception is Microsoft.IdentityModel.Tokens.SecurityTokenExpiredException ? "token_expired" : "token_invalid";
            return Task.CompletedTask;
        },
        OnChallenge = async ctx =>
        {
            ctx.HandleResponse();
            ctx.Response.StatusCode = StatusCodes.Status401Unauthorized;
            ctx.Response.ContentType = "application/json";
            var expired = ctx.HttpContext.Items[PoultryFarmAPIWeb.Filters.SessionEnforcementFilter.FailureItem] as string == "token_expired";
            await ctx.Response.WriteAsync(expired
                ? "{\"code\":\"token_expired\",\"message\":\"Your sign-in token has expired.\"}"
                : "{\"code\":\"authentication_required\",\"message\":\"Please sign in.\"}");
        },
    };
});

// Add CORS configuration
builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowAllApps", corsBuilder =>
    {
        var allowedOrigins = new List<string>
        {
            "http://localhost:3000",
            "https://localhost:3000",
            "http://localhost:3001",
            "https://localhost:3001",
            "https://localhost:7278",
            "http://localhost:7278",  // Web app
            "https://poultrymaster.com",
            "https://www.poultrymaster.com",
            "http://poultrymaster.com",
            "http://www.poultrymaster.com"
        };

        // Get production frontend URL from configuration
        var frontendBaseUrl = builder.Configuration["FrontendApp:BaseUrl"];
        if (!string.IsNullOrEmpty(frontendBaseUrl) && !allowedOrigins.Contains(frontendBaseUrl))
        {
            allowedOrigins.Add(frontendBaseUrl);
        }

        // Get additional allowed origins from configuration
        var additionalOrigins = builder.Configuration.GetSection("AllowedOrigins").Get<string[]>();
        if (additionalOrigins != null && additionalOrigins.Length > 0)
        {
            foreach (var origin in additionalOrigins)
            {
                if (!string.IsNullOrEmpty(origin) && !allowedOrigins.Contains(origin))
                {
                    allowedOrigins.Add(origin);
                }
            }
        }

        // Use flexible origin checking to allow both configured origins and ngrok domains
        corsBuilder
            .SetIsOriginAllowed(origin =>
            {
                if (string.IsNullOrEmpty(origin))
                    return false;

                // Allow localhost in any environment
                if (origin.StartsWith("http://localhost:") || origin.StartsWith("https://localhost:"))
                    return true;

                // Allow configured origins
                if (allowedOrigins.Contains(origin))
                    return true;

                // Allow ngrok domains (useful for testing even in production)
                // This allows temporary ngrok URLs for testing without code changes
                if (origin.Contains(".ngrok-free.app") || 
                    origin.Contains(".ngrok.io") || 
                    origin.Contains(".ngrok-free.dev") ||
                    origin.Contains(".ngrok.app"))
                    return true;

                // Allow production domains
                if (origin.Contains("poultrymaster.com") || 
                    origin.Contains("techretainer.com"))
                    return true;

                // Farm registry developer portal (separate Cloud Run SPA → Farm API for /api/AuditLogs/platform)
                if (origin.Contains(".run.app", StringComparison.OrdinalIgnoreCase) &&
                    origin.Contains("farm-registry-portal", StringComparison.OrdinalIgnoreCase))
                    return true;

                return false;
            })
            .AllowAnyHeader()
            .AllowAnyMethod()
            .AllowCredentials(); // Important for cookie authentication
    });
});

var app = builder.Build();

// Configure the HTTP request pipeline.
app.UseForwardedHeaders();

// Catch unhandled exceptions FIRST so SqlException -> JSON body with the actual
// SQL error number/message instead of an HTML 500. Must come before any other
// middleware that could throw (auth, routing, controllers).
app.UseMiddleware<GlobalExceptionMiddleware>();

// Swagger was previously Development-only, which breaks /swagger on Cloud Run (Production).
var enableSwagger = app.Environment.IsDevelopment()
    || app.Configuration.GetValue("EnableSwagger", false);
if (enableSwagger)
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

// Skip HTTPS redirection in Development so the Next.js proxy can reach the
// plain-HTTP port without bouncing into the untrusted self-signed dev cert.
if (!app.Environment.IsDevelopment())
{
    app.UseHttpsRedirection();
}

// Add CORS middleware - allow both web app and React app
app.UseCors("AllowAllApps");

app.UseAuthentication();
app.UseAuthorization();

app.MapControllers();
app.MapHub<PoultryFarmAPIWeb.Hubs.ChatHub>("/hubs/chat");

// PROMPT 7: register the running release (Cloud Run revision) so release
// tracking uses real deployment identity — nothing is invented when absent.
{
    var releaseVersion = Environment.GetEnvironmentVariable("K_REVISION")
        ?? System.Reflection.Assembly.GetExecutingAssembly().GetName().Version?.ToString();
    if (!string.IsNullOrWhiteSpace(releaseVersion))
    {
        using var scope = app.Services.CreateScope();
        try
        {
            await scope.ServiceProvider.GetRequiredService<IPlatformOpsService>()
                .RegisterReleaseAsync("farm-api", releaseVersion);
        }
        catch { /* release registration must never block startup */ }
    }
}

app.Run();
