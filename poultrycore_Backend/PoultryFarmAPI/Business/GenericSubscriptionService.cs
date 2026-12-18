using Npgsql;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Business
{
    /// <summary>
    /// Shared plumbing for the three Generic subscription services. Same shape
    /// as the other Business/ classes: a thin wrapper around NpgsqlCommand with
    /// named arguments and explicit casts, no repository and no EF.
    /// </summary>
    public abstract class GenericSubscriptionServiceBase
    {
        protected readonly string ConnectionString;

        protected GenericSubscriptionServiceBase(string connectionString) => ConnectionString = connectionString;

        protected static object Db(object? v) => v ?? DBNull.Value;
        protected static object DbDate(DateTime? v) => v.HasValue ? v.Value.Date : DBNull.Value;

        protected static string? Str(NpgsqlDataReader r, string col)
        {
            var i = r.GetOrdinal(col);
            return r.IsDBNull(i) ? null : r.GetString(i);
        }

        protected static decimal Dec(NpgsqlDataReader r, string col)
        {
            var i = r.GetOrdinal(col);
            return r.IsDBNull(i) ? 0m : r.GetDecimal(i);
        }

        protected static int Int(NpgsqlDataReader r, string col)
        {
            var i = r.GetOrdinal(col);
            return r.IsDBNull(i) ? 0 : Convert.ToInt32(r.GetValue(i));
        }

        protected static int? IntN(NpgsqlDataReader r, string col)
        {
            var i = r.GetOrdinal(col);
            return r.IsDBNull(i) ? null : Convert.ToInt32(r.GetValue(i));
        }

        /// <summary>
        /// A nullable money column. Distinct from Dec, which reads NULL as 0:
        /// on a threshold setting, "no threshold" and "a threshold of zero" are
        /// opposite instructions.
        /// </summary>
        protected static decimal? DecN(NpgsqlDataReader r, string col)
        {
            var i = r.GetOrdinal(col);
            return r.IsDBNull(i) ? null : r.GetDecimal(i);
        }

        protected static DateTime Date(NpgsqlDataReader r, string col)
        {
            var i = r.GetOrdinal(col);
            return r.IsDBNull(i) ? default : r.GetDateTime(i);
        }

        protected static DateTime? DateN(NpgsqlDataReader r, string col)
        {
            var i = r.GetOrdinal(col);
            return r.IsDBNull(i) ? null : r.GetDateTime(i);
        }

        protected static bool Bool(NpgsqlDataReader r, string col)
        {
            var i = r.GetOrdinal(col);
            return !r.IsDBNull(i) && r.GetBoolean(i);
        }

        protected async Task<List<T>> Query<T>(string sql, Action<NpgsqlCommand> bind, Func<NpgsqlDataReader, T> map)
        {
            var list = new List<T>();
            using var conn = new NpgsqlConnection(ConnectionString);
            using var cmd = new NpgsqlCommand(sql, conn);
            bind(cmd);
            await conn.OpenAsync();
            using var reader = await cmd.ExecuteReaderAsync();
            while (await reader.ReadAsync()) list.Add(map(reader));
            return list;
        }

        protected async Task<int> Scalar(string sql, Action<NpgsqlCommand> bind)
        {
            using var conn = new NpgsqlConnection(ConnectionString);
            using var cmd = new NpgsqlCommand(sql, conn);
            bind(cmd);
            await conn.OpenAsync();
            var result = await cmd.ExecuteScalarAsync();
            return result is null || result is DBNull ? 0 : Convert.ToInt32(result);
        }
    }

    // =========================================================================
    // Templates and module visibility (migration 242).
    // =========================================================================
    public class GenericBusinessTemplateService : GenericSubscriptionServiceBase, IGenericBusinessTemplateService
    {
        public GenericBusinessTemplateService(string connectionString) : base(connectionString) { }

        private static GenericModuleSettings Read(NpgsqlDataReader r) => new()
        {
            FarmId = Str(r, "farmid") ?? string.Empty,
            EnableProducts = Bool(r, "enableproducts"),
            EnableInventory = Bool(r, "enableinventory"),
            EnableStockAdjustments = Bool(r, "enablestockadjustments"),
            EnableInternalUse = Bool(r, "enableinternaluse"),
            EnablePurchases = Bool(r, "enablepurchases"),
            EnableSubscriptions = Bool(r, "enablesubscriptions"),
            EnableInvoices = Bool(r, "enableinvoices"),
            EnableCustomerBalances = Bool(r, "enablecustomerbalances"),
            EnableStaffPayments = Bool(r, "enablestaffpayments"),
            EnableCashAccounts = Bool(r, "enablecashaccounts"),
            EnableRecurringExpenses = Bool(r, "enablerecurringexpenses"),
            EnableSupplierBalances = Bool(r, "enablesupplierbalances"),
            EnableProjects = Bool(r, "enableprojects"),
            EnablePartnerships = Bool(r, "enablepartnerships"),
            EnableTax = Bool(r, "enabletax"),
            EnableCropProduction = Bool(r, "enablecropproduction"),
        };

        private static GenericBusinessSettings ReadSettings(NpgsqlDataReader r) => new()
        {
            FarmId = Str(r, "farmid") ?? string.Empty,
            DefaultBillingFrequency = Str(r, "defaultbillingfrequency") ?? "Monthly",
            DefaultPaymentDueDays = Int(r, "defaultpaymentduedays"),
            DefaultGracePeriodDays = Int(r, "defaultgraceperioddays"),
            AutoGenerateInvoices = Bool(r, "autogenerateinvoices"),
            AutoPostInvoices = Bool(r, "autopostinvoices"),
            AutoMarkOverdueInvoices = Bool(r, "automarkoverdueinvoices"),
            AllowOverpayments = Bool(r, "allowoverpayments"),
            AllowCustomerCredits = Bool(r, "allowcustomercredits"),
            DefaultRevenueCategoryId = IntN(r, "defaultrevenuecategoryid"),
            DefaultCashAccountForPayments = IntN(r, "defaultcashaccountforpayments"),
            DefaultExpenseCashAccountId = IntN(r, "defaultexpensecashaccountid"),
            RequireReceiptAboveAmount = DecN(r, "requirereceiptaboveamount"),
            RequireApprovalAboveAmount = DecN(r, "requireapprovalaboveamount"),
            AllowUnpaidExpenses = Bool(r, "allowunpaidexpenses"),
            AllowPartialExpensePayments = Bool(r, "allowpartialexpensepayments"),
            RequireCashAccountForEveryPayment = Bool(r, "requirecashaccountforeverypayment"),
            AllowNegativeCashAccounts = Bool(r, "allownegativecashaccounts"),
            RequireReconciliationWarning = Bool(r, "requirereconciliationwarning"),
            ReconciliationReminderFrequency = Str(r, "reconciliationreminderfrequency") ?? "Monthly",
            ShowMrr = Bool(r, "showmrr"),
            ShowBurnRate = Bool(r, "showburnrate"),
            ShowBreakEvenCustomers = Bool(r, "showbreakevencustomers"),
            ShowCustomerBalances = Bool(r, "showcustomerbalances"),
            ShowSupplierBalances = Bool(r, "showsupplierbalances"),
            ShowCalculatedCashAtHand = Bool(r, "showcalculatedcashathand"),
            ShowInventoryCards = Bool(r, "showinventorycards"),
        };

        /// <summary>
        /// Which template this company is on. Null fields mean "no template",
        /// not "not found" -- an existing Generic company legitimately has none.
        /// </summary>
        public async Task<GenericBusinessTemplateInfo> GetTemplate(string farmId)
        {
            var rows = await Query(
                "SELECT * FROM spgenericbusinesstemplate_get(p_farmid => @FarmId::text)",
                cmd => cmd.Parameters.AddWithValue("@FarmId", farmId),
                r => new GenericBusinessTemplateInfo
                {
                    FarmId = Str(r, "farmid") ?? farmId,
                    GenericBusinessTemplate = Str(r, "genericbusinesstemplate"),
                    GenericIndustryTemplate = Str(r, "genericindustrytemplate"),
                });
            return rows.FirstOrDefault() ?? new GenericBusinessTemplateInfo { FarmId = farmId };
        }

        /// <summary>
        /// Never returns null. The SP synthesises a default row for a company
        /// that has none, so an existing Generic company that predates templates
        /// sees every module it sees today.
        /// </summary>
        public async Task<GenericModuleSettings> GetModuleSettings(string farmId)
        {
            var rows = await Query(
                // 545: the partnership switch has its own reader (the settings
                // function was rewritten in place by 487 and is left alone).
                "SELECT s.*, fngenericpartner_enabled(@FarmId::text) AS enablepartnerships, COALESCE((SELECT m.enabletax FROM genericmodulesettings m WHERE lower(m.farmid) = lower(@FarmId)), FALSE) AS enabletax, COALESCE((SELECT m.enablecropproduction FROM genericmodulesettings m WHERE lower(m.farmid) = lower(@FarmId)), FALSE) AS enablecropproduction FROM spgenericmodulesettings_get(p_farmid => @FarmId::text) s",
                cmd => cmd.Parameters.AddWithValue("@FarmId", farmId),
                Read);
            return rows.FirstOrDefault() ?? new GenericModuleSettings { FarmId = farmId };
        }

        /// <summary>
        /// Writes the toggles, then RE-READS them.
        ///
        /// The upsert returns void, so "SELECT * FROM ...upsert(...)" yields one
        /// row holding a single null column named after the function. Mapping
        /// that as a settings row threw, which is why saving module settings
        /// used to fail with a 500 AFTER having successfully written. Reading
        /// the row back is also the only way the caller learns the defaults for
        /// anything it did not send.
        /// </summary>
        public async Task<GenericModuleSettings> SaveModuleSettings(GenericModuleSettings s)
        {
            using (var conn = new NpgsqlConnection(ConnectionString))
            using (var cmd = new NpgsqlCommand(
                "SELECT spgenericmodulesettings_upsert(p_farmid => @FarmId::text, p_enableproducts => @Products::boolean, p_enableinventory => @Inventory::boolean, p_enablestockadjustments => @StockAdj::boolean, p_enableinternaluse => @InternalUse::boolean, p_enablepurchases => @Purchases::boolean, p_enablesubscriptions => @Subscriptions::boolean, p_enableinvoices => @Invoices::boolean, p_enablecustomerbalances => @CustomerBalances::boolean, p_enablestaffpayments => @StaffPayments::boolean, p_enablecashaccounts => @CashAccounts::boolean, p_enablerecurringexpenses => @RecurringExpenses::boolean, p_enablesupplierbalances => @SupplierBalances::boolean, p_enableprojects => @Projects::boolean)", conn))
            {
                cmd.Parameters.AddWithValue("@FarmId", s.FarmId);
                cmd.Parameters.AddWithValue("@Products", s.EnableProducts);
                cmd.Parameters.AddWithValue("@Inventory", s.EnableInventory);
                cmd.Parameters.AddWithValue("@StockAdj", s.EnableStockAdjustments);
                cmd.Parameters.AddWithValue("@InternalUse", s.EnableInternalUse);
                cmd.Parameters.AddWithValue("@Purchases", s.EnablePurchases);
                cmd.Parameters.AddWithValue("@Subscriptions", s.EnableSubscriptions);
                cmd.Parameters.AddWithValue("@Invoices", s.EnableInvoices);
                cmd.Parameters.AddWithValue("@CustomerBalances", s.EnableCustomerBalances);
                cmd.Parameters.AddWithValue("@StaffPayments", s.EnableStaffPayments);
                cmd.Parameters.AddWithValue("@CashAccounts", s.EnableCashAccounts);
                cmd.Parameters.AddWithValue("@RecurringExpenses", s.EnableRecurringExpenses);
                cmd.Parameters.AddWithValue("@SupplierBalances", s.EnableSupplierBalances);
                cmd.Parameters.Add(new NpgsqlParameter("@Projects", NpgsqlTypes.NpgsqlDbType.Boolean) { Value = (object?)s.EnableProjects ?? DBNull.Value });
                await conn.OpenAsync();
                await cmd.ExecuteNonQueryAsync();
                if (s.EnablePartnerships.HasValue)
                {
                    using var p = new NpgsqlCommand(
                        "SELECT spgenericpartnership_setenabled(@FarmId::text, @On::boolean, @By::text, NULL)", conn);
                    p.Parameters.AddWithValue("@FarmId", s.FarmId);
                    p.Parameters.AddWithValue("@On", s.EnablePartnerships.Value);
                    p.Parameters.AddWithValue("@By", "Business Features");
                    await p.ExecuteNonQueryAsync();
                }
                if (s.EnableTax.HasValue)
                {
                    using var t = new NpgsqlCommand(
                        "UPDATE GenericModuleSettings SET EnableTax = @On WHERE lower(FarmId) = lower(@FarmId)", conn);
                    t.Parameters.AddWithValue("@FarmId", s.FarmId);
                    t.Parameters.AddWithValue("@On", s.EnableTax.Value);
                    await t.ExecuteNonQueryAsync();
                }
                if (s.EnableCropProduction.HasValue)
                {
                    using var c = new NpgsqlCommand(
                        "UPDATE GenericModuleSettings SET EnableCropProduction = @On WHERE lower(FarmId) = lower(@FarmId)", conn);
                    c.Parameters.AddWithValue("@FarmId", s.FarmId);
                    c.Parameters.AddWithValue("@On", s.EnableCropProduction.Value);
                    await c.ExecuteNonQueryAsync();
                }
            }
            return await GetModuleSettings(s.FarmId);
        }

        /// <summary>
        /// Never returns null: the SP synthesises the declared defaults for a
        /// company with no row, and reading does not create one.
        /// </summary>
        public async Task<GenericBusinessSettings> GetBusinessSettings(string farmId)
        {
            var rows = await Query(
                "SELECT * FROM spgenericbusinesssettings_get(p_farmid => @FarmId::text)",
                cmd => cmd.Parameters.AddWithValue("@FarmId", farmId),
                ReadSettings);
            return rows.FirstOrDefault() ?? new GenericBusinessSettings { FarmId = farmId };
        }

        /// <summary>
        /// Saves the WHOLE settings object.
        ///
        /// The SP reads a NULL argument as "leave this one alone", so a partial
        /// save is possible from SQL; the API deliberately does not offer that.
        /// A PUT carries the settings a person just looked at, and half a screen
        /// silently not saving is worse than one extra round trip. The three
        /// set* flags go TRUE for the same reason: on a whole-object save, a
        /// null id means the person cleared it.
        /// </summary>
        public async Task<GenericBusinessSettings> SaveBusinessSettings(GenericBusinessSettings s)
        {
            using (var conn = new NpgsqlConnection(ConnectionString))
            using (var cmd = new NpgsqlCommand(
                "SELECT spgenericbusinesssettings_upsert("
                + "p_farmid => @FarmId::text,"
                + "p_defaultbillingfrequency => @Freq::text,"
                + "p_defaultpaymentduedays => @DueDays::integer,"
                + "p_defaultgraceperioddays => @Grace::integer,"
                + "p_autogenerateinvoices => @AutoGen::boolean,"
                + "p_autopostinvoices => @AutoPost::boolean,"
                + "p_automarkoverdueinvoices => @AutoOverdue::boolean,"
                + "p_allowoverpayments => @Overpay::boolean,"
                + "p_allowcustomercredits => @Credits::boolean,"
                + "p_defaultrevenuecategoryid => @RevCat::integer,"
                + "p_defaultcashaccountforpayments => @PayAcct::integer,"
                + "p_defaultexpensecashaccountid => @ExpAcct::integer,"
                + "p_requirereceiptaboveamount => @Receipt::numeric,"
                + "p_requireapprovalaboveamount => @Approval::numeric,"
                + "p_allowunpaidexpenses => @Unpaid::boolean,"
                + "p_allowpartialexpensepayments => @Partial::boolean,"
                + "p_requirecashaccountforeverypayment => @NeedAcct::boolean,"
                + "p_allownegativecashaccounts => @NegCash::boolean,"
                + "p_requirereconciliationwarning => @RecWarn::boolean,"
                + "p_reconciliationreminderfrequency => @RecFreq::text,"
                + "p_showmrr => @ShowMrr::boolean,"
                + "p_showburnrate => @ShowBurn::boolean,"
                + "p_showbreakevencustomers => @ShowBreakEven::boolean,"
                + "p_showcustomerbalances => @ShowCustBal::boolean,"
                + "p_showsupplierbalances => @ShowSuppBal::boolean,"
                + "p_showcalculatedcashathand => @ShowCash::boolean,"
                + "p_showinventorycards => @ShowStock::boolean,"
                + "p_setrevenuecategory => TRUE,"
                + "p_setpaymentcashaccount => TRUE,"
                + "p_setexpensecashaccount => TRUE)", conn))
            {
                cmd.Parameters.AddWithValue("@FarmId", s.FarmId);
                cmd.Parameters.AddWithValue("@Freq", Db(s.DefaultBillingFrequency));
                cmd.Parameters.AddWithValue("@DueDays", s.DefaultPaymentDueDays);
                cmd.Parameters.AddWithValue("@Grace", s.DefaultGracePeriodDays);
                cmd.Parameters.AddWithValue("@AutoGen", s.AutoGenerateInvoices);
                cmd.Parameters.AddWithValue("@AutoPost", s.AutoPostInvoices);
                cmd.Parameters.AddWithValue("@AutoOverdue", s.AutoMarkOverdueInvoices);
                cmd.Parameters.AddWithValue("@Overpay", s.AllowOverpayments);
                cmd.Parameters.AddWithValue("@Credits", s.AllowCustomerCredits);
                cmd.Parameters.AddWithValue("@RevCat", Db(s.DefaultRevenueCategoryId));
                cmd.Parameters.AddWithValue("@PayAcct", Db(s.DefaultCashAccountForPayments));
                cmd.Parameters.AddWithValue("@ExpAcct", Db(s.DefaultExpenseCashAccountId));
                cmd.Parameters.AddWithValue("@Receipt", Db(s.RequireReceiptAboveAmount));
                cmd.Parameters.AddWithValue("@Approval", Db(s.RequireApprovalAboveAmount));
                cmd.Parameters.AddWithValue("@Unpaid", s.AllowUnpaidExpenses);
                cmd.Parameters.AddWithValue("@Partial", s.AllowPartialExpensePayments);
                cmd.Parameters.AddWithValue("@NeedAcct", s.RequireCashAccountForEveryPayment);
                cmd.Parameters.AddWithValue("@NegCash", s.AllowNegativeCashAccounts);
                cmd.Parameters.AddWithValue("@RecWarn", s.RequireReconciliationWarning);
                cmd.Parameters.AddWithValue("@RecFreq", Db(s.ReconciliationReminderFrequency));
                cmd.Parameters.AddWithValue("@ShowMrr", s.ShowMrr);
                cmd.Parameters.AddWithValue("@ShowBurn", s.ShowBurnRate);
                cmd.Parameters.AddWithValue("@ShowBreakEven", s.ShowBreakEvenCustomers);
                cmd.Parameters.AddWithValue("@ShowCustBal", s.ShowCustomerBalances);
                cmd.Parameters.AddWithValue("@ShowSuppBal", s.ShowSupplierBalances);
                cmd.Parameters.AddWithValue("@ShowCash", s.ShowCalculatedCashAtHand);
                cmd.Parameters.AddWithValue("@ShowStock", s.ShowInventoryCards);
                await conn.OpenAsync();
                await cmd.ExecuteNonQueryAsync();
            }
            return await GetBusinessSettings(s.FarmId);
        }

        /// <summary>
        /// Stamps the template on the profile and seeds this industry's income
        /// categories, expense categories, cash accounts and starter plans.
        /// Every seed is ON CONFLICT DO NOTHING, so re-applying is safe and
        /// never duplicates or overwrites what the owner has since edited.
        /// </summary>
        public async Task ApplyTemplate(ApplyBusinessTemplateRequest r)
        {
            using var conn = new NpgsqlConnection(ConnectionString);
            using var cmd = new NpgsqlCommand(
                // 362: Use the extended SP that maps new industry templates (ProduceSeller,
                // Grocery, Barbershop, etc.) to their base templates and adds
                // industry-specific seeding. Falls through to the original SP for
                // all previously known templates, so this is backward-compatible.
                "SELECT spgenericbusinesstemplate_apply_extended(@FarmId, @Business, @Industry, @CreatedBy)", conn);
            cmd.Parameters.AddWithValue("@FarmId", r.FarmId);
            cmd.Parameters.AddWithValue("@Business", r.BusinessTemplate);
            cmd.Parameters.AddWithValue("@Industry", r.IndustryTemplate);
            cmd.Parameters.AddWithValue("@CreatedBy", Db(r.CreatedBy));
            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }
    }

    // =========================================================================
    // Subscriptions (migration 243).
    // =========================================================================
    public class GenericSubscriptionService : GenericSubscriptionServiceBase, IGenericSubscriptionService
    {
        public GenericSubscriptionService(string connectionString) : base(connectionString) { }

        // ------------------------------------------------------------- plans

        public Task<List<GenericServicePlanRow>> GetPlans(string farmId, bool activeOnly) => Query(
            "SELECT * FROM spgenericserviceplan_getall(p_farmid => @FarmId::text, p_activeonly => @ActiveOnly::boolean)",
            cmd =>
            {
                cmd.Parameters.AddWithValue("@FarmId", farmId);
                cmd.Parameters.AddWithValue("@ActiveOnly", activeOnly);
            },
            r => new GenericServicePlanRow
            {
                GenericServiceId = Int(r, "genericserviceid"),
                FarmId = Str(r, "farmid") ?? string.Empty,
                ServiceName = Str(r, "servicename") ?? string.Empty,
                GenericServiceCategoryId = IntN(r, "genericservicecategoryid"),
                CategoryName = Str(r, "categoryname"),
                DefaultPrice = Dec(r, "defaultprice"),
                PlanType = Str(r, "plantype"),
                BillingFrequency = Str(r, "billingfrequency"),
                Notes = Str(r, "notes"),
                IsActive = Bool(r, "isactive"),
                ActiveSubscriptions = Int(r, "activesubscriptions"),
                MonthlyValue = Dec(r, "monthlyvalue"),
            });

        /// <summary>
        /// Sets only the two plan columns. Creating and editing the service
        /// itself still goes through the existing service-catalogue endpoints.
        /// </summary>
        public Task<int> SetPlan(int serviceId, SetServicePlanRequest r) => Scalar(
            "SELECT spgenericserviceplan_setplan(p_genericserviceid => @Id::int, p_farmid => @FarmId::text, p_plantype => @PlanType::text, p_billingfrequency => @Frequency::text)",
            cmd =>
            {
                cmd.Parameters.AddWithValue("@Id", serviceId);
                cmd.Parameters.AddWithValue("@FarmId", r.FarmId);
                cmd.Parameters.AddWithValue("@PlanType", Db(r.PlanType));
                cmd.Parameters.AddWithValue("@Frequency", Db(r.BillingFrequency));
            });

        // ----------------------------------------------------- subscriptions

        public Task<List<GenericSubscriptionRow>> GetAll(string farmId, string? status) => Query(
            "SELECT * FROM spgenericsubscription_getall(p_farmid => @FarmId::text, p_status => @Status::text)",
            cmd =>
            {
                cmd.Parameters.AddWithValue("@FarmId", farmId);
                cmd.Parameters.AddWithValue("@Status", Db(status));
            },
            r => new GenericSubscriptionRow
            {
                GenericSubscriptionId = Int(r, "genericsubscriptionid"),
                FarmId = Str(r, "farmid") ?? string.Empty,
                GenericCustomerId = Int(r, "genericcustomerid"),
                CustomerName = Str(r, "customername"),
                GenericServiceId = Int(r, "genericserviceid"),
                ServiceName = Str(r, "servicename"),
                SubscriptionNumber = Str(r, "subscriptionnumber"),
                StartDate = Date(r, "startdate"),
                EndDate = DateN(r, "enddate"),
                BillingFrequency = Str(r, "billingfrequency") ?? string.Empty,
                BillingAmount = Dec(r, "billingamount"),
                DiscountAmount = Dec(r, "discountamount"),
                TaxAmount = Dec(r, "taxamount"),
                TotalBillingAmount = Dec(r, "totalbillingamount"),
                NextBillingDate = DateN(r, "nextbillingdate"),
                LastBillingDate = DateN(r, "lastbillingdate"),
                PaymentDueDays = Int(r, "paymentduedays"),
                AutoGenerateInvoice = Bool(r, "autogenerateinvoice"),
                DefaultPaymentMethod = Str(r, "defaultpaymentmethod"),
                DefaultCashAccountId = IntN(r, "defaultcashaccountid"),
                Status = Str(r, "status") ?? string.Empty,
                Notes = Str(r, "notes"),
                OpenInvoiceCount = Int(r, "openinvoicecount"),
                OpenBalance = Dec(r, "openbalance"),
                CreatedBy = Str(r, "createdby"),
                CreatedAt = DateN(r, "createdat"),
            });

        public Task<int> Create(CreateSubscriptionRequest r) => Scalar(
            "SELECT spgenericsubscription_insert(p_farmid => @FarmId::text, p_genericcustomerid => @CustomerId::int, p_genericserviceid => @ServiceId::int, p_startdate => @StartDate::date, p_billingfrequency => @Frequency::text, p_billingamount => @Amount::numeric, p_discountamount => @Discount::numeric, p_taxamount => @Tax::numeric, p_paymentduedays => @DueDays::int, p_autogenerateinvoice => @AutoGenerate::boolean, p_enddate => @EndDate::date, p_defaultpaymentmethod => @Method::text, p_defaultcashaccountid => @CashAccountId::int, p_notes => @Notes::text, p_createdby => @CreatedBy::text)",
            cmd =>
            {
                cmd.Parameters.AddWithValue("@FarmId", r.FarmId);
                cmd.Parameters.AddWithValue("@CustomerId", r.GenericCustomerId);
                cmd.Parameters.AddWithValue("@ServiceId", r.GenericServiceId);
                cmd.Parameters.AddWithValue("@StartDate", r.StartDate.Date);
                cmd.Parameters.AddWithValue("@Frequency", r.BillingFrequency);
                cmd.Parameters.AddWithValue("@Amount", r.BillingAmount);
                cmd.Parameters.AddWithValue("@Discount", r.DiscountAmount);
                cmd.Parameters.AddWithValue("@Tax", r.TaxAmount);
                cmd.Parameters.AddWithValue("@DueDays", r.PaymentDueDays);
                cmd.Parameters.AddWithValue("@AutoGenerate", r.AutoGenerateInvoice);
                cmd.Parameters.AddWithValue("@EndDate", DbDate(r.EndDate));
                cmd.Parameters.AddWithValue("@Method", Db(r.DefaultPaymentMethod));
                cmd.Parameters.AddWithValue("@CashAccountId", Db(r.DefaultCashAccountId));
                cmd.Parameters.AddWithValue("@Notes", Db(r.Notes));
                cmd.Parameters.AddWithValue("@CreatedBy", Db(r.CreatedBy));
            });

        /// <summary>
        /// Pause, resume, suspend, cancel or expire. Cancelling requires a
        /// reason -- the SP enforces that, not this layer.
        /// </summary>
        public Task<int> SetStatus(int subscriptionId, SetSubscriptionStatusRequest r) => Scalar(
            "SELECT spgenericsubscription_setstatus(p_genericsubscriptionid => @Id::int, p_farmid => @FarmId::text, p_status => @Status::text, p_by => @By::text, p_reason => @Reason::text)",
            cmd =>
            {
                cmd.Parameters.AddWithValue("@Id", subscriptionId);
                cmd.Parameters.AddWithValue("@FarmId", r.FarmId);
                cmd.Parameters.AddWithValue("@Status", r.Status);
                cmd.Parameters.AddWithValue("@By", Db(r.By));
                cmd.Parameters.AddWithValue("@Reason", Db(r.Reason));
            });

        // 499: upgrade/downgrade
        public Task<int> ChangePlan(int subscriptionId, ChangePlanRequest r) => Scalar(
            "SELECT spgenericsubscription_changeplan(p_farmid => @FarmId::text, p_subscriptionid => @SubId::int, p_newserviceid => @NewServiceId::int, p_newbillingamount => @NewAmount::numeric, p_effectivedate => @EffDate::date, p_reason => @Reason::text, p_changedby => @ChangedBy::text)",
            cmd =>
            {
                cmd.Parameters.AddWithValue("@FarmId", r.FarmId);
                cmd.Parameters.AddWithValue("@SubId", subscriptionId);
                cmd.Parameters.AddWithValue("@NewServiceId", r.NewServiceId);
                cmd.Parameters.AddWithValue("@NewAmount", r.NewBillingAmount);
                cmd.Parameters.AddWithValue("@EffDate", DbDate(r.EffectiveDate));
                cmd.Parameters.AddWithValue("@Reason", Db(r.Reason));
                cmd.Parameters.AddWithValue("@ChangedBy", Db(r.ChangedBy));
            });

        public Task<List<PlanChangeRow>> GetPlanChanges(string farmId, int subscriptionId) => Query(
            "SELECT * FROM genericsubscriptionplanchanges WHERE farmid = @FarmId AND genericsubscriptionid = @SubId ORDER BY changedat DESC",
            cmd =>
            {
                cmd.Parameters.AddWithValue("@FarmId", farmId);
                cmd.Parameters.AddWithValue("@SubId", subscriptionId);
            },
            r => new PlanChangeRow
            {
                GenericSubscriptionPlanChangeId = Int(r, "genericsubscriptionplanchangeid"),
                OldServiceId = Int(r, "oldserviceid"),
                OldServiceName = Str(r, "oldservicename"),
                OldBillingAmount = Dec(r, "oldbillingamount"),
                NewServiceId = Int(r, "newserviceid"),
                NewServiceName = Str(r, "newservicename"),
                NewBillingAmount = Dec(r, "newbillingamount"),
                ChangeType = Str(r, "changetype"),
                ProratedCredit = Dec(r, "proratedcredit"),
                ProratedCharge = Dec(r, "proratedcharge"),
                EffectiveDate = Date(r, "effectivedate"),
                Reason = Str(r, "reason"),
                ChangedBy = Str(r, "changedby"),
                ChangedAt = Date(r, "changedat"),
            });

        // 499: coupons
        public Task<List<CouponRow>> GetCoupons(string farmId, bool activeOnly) => Query(
            "SELECT * FROM spgenericcoupon_getall(p_farmid => @FarmId::text, p_activeonly => @ActiveOnly::boolean)",
            cmd =>
            {
                cmd.Parameters.AddWithValue("@FarmId", farmId);
                cmd.Parameters.AddWithValue("@ActiveOnly", activeOnly);
            },
            r => new CouponRow
            {
                GenericCouponId = Int(r, "genericcouponid"),
                Code = Str(r, "code") ?? string.Empty,
                Description = Str(r, "description"),
                DiscountType = Str(r, "discounttype") ?? "Flat",
                DiscountValue = Dec(r, "discountvalue"),
                MaxUses = IntN(r, "maxuses"),
                UsedCount = Int(r, "usedcount"),
                MaxUsesPerCustomer = IntN(r, "maxusespercustomer"),
                ValidFrom = DateN(r, "validfrom"),
                ValidUntil = DateN(r, "validuntil"),
                ApplicableServiceId = IntN(r, "applicableserviceid"),
                ServiceName = Str(r, "servicename"),
                IsActive = Bool(r, "isactive"),
                CreatedAt = Date(r, "createdat"),
            });

        public Task<int> CreateCoupon(CreateCouponRequest r) => Scalar(
            "SELECT spgenericcoupon_create(p_farmid => @FarmId::text, p_code => @Code::text, p_description => @Desc::text, p_discounttype => @DType::text, p_discountvalue => @DValue::numeric, p_maxuses => @MaxUses::int, p_maxusespercustomer => @MaxPC::int, p_validfrom => @VFrom::date, p_validuntil => @VUntil::date, p_applicableserviceid => @ServiceId::int, p_createdby => @CreatedBy::text)",
            cmd =>
            {
                cmd.Parameters.AddWithValue("@FarmId", r.FarmId);
                cmd.Parameters.AddWithValue("@Code", r.Code);
                cmd.Parameters.AddWithValue("@Desc", Db(r.Description));
                cmd.Parameters.AddWithValue("@DType", r.DiscountType);
                cmd.Parameters.AddWithValue("@DValue", r.DiscountValue);
                cmd.Parameters.AddWithValue("@MaxUses", Db(r.MaxUses));
                cmd.Parameters.AddWithValue("@MaxPC", Db(r.MaxUsesPerCustomer));
                cmd.Parameters.AddWithValue("@VFrom", Db(r.ValidFrom));
                cmd.Parameters.AddWithValue("@VUntil", Db(r.ValidUntil));
                cmd.Parameters.AddWithValue("@ServiceId", Db(r.ApplicableServiceId));
                cmd.Parameters.AddWithValue("@CreatedBy", Db(r.CreatedBy));
            });

        public async Task DeactivateCoupon(string farmId, int couponId)
        {
            using var conn = new NpgsqlConnection(ConnectionString);
            using var cmd = new NpgsqlCommand("SELECT spgenericcoupon_deactivate(p_farmid => @FarmId::text, p_couponid => @Id::int)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Id", couponId);
            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task<CouponValidationResult> ValidateCoupon(ValidateCouponRequest r)
        {
            var rows = await Query(
                "SELECT * FROM spgenericcoupon_validate(p_farmid => @FarmId::text, p_code => @Code::text, p_customerid => @CustId::int, p_serviceid => @ServiceId::int, p_billingamount => @Amount::numeric)",
                cmd =>
                {
                    cmd.Parameters.AddWithValue("@FarmId", r.FarmId);
                    cmd.Parameters.AddWithValue("@Code", r.Code);
                    cmd.Parameters.AddWithValue("@CustId", Db(r.CustomerId));
                    cmd.Parameters.AddWithValue("@ServiceId", Db(r.ServiceId));
                    cmd.Parameters.AddWithValue("@Amount", Db(r.BillingAmount));
                },
                reader => new CouponValidationResult
                {
                    GenericCouponId = IntN(reader, "genericcouponid"),
                    Code = Str(reader, "code"),
                    DiscountType = Str(reader, "discounttype"),
                    DiscountValue = reader.IsDBNull(reader.GetOrdinal("discountvalue")) ? null : Dec(reader, "discountvalue"),
                    CalculatedDiscount = reader.IsDBNull(reader.GetOrdinal("calculatediscount")) ? null : Dec(reader, "calculatediscount"),
                    Description = Str(reader, "description"),
                    Valid = Bool(reader, "valid"),
                    Reason = Str(reader, "reason"),
                });
            return rows.FirstOrDefault() ?? new CouponValidationResult { Valid = false, Reason = "Coupon not found." };
        }

        // 499: late fees
        public Task<List<AppliedLateFeeRow>> ApplyLateFees(string farmId) => Query(
            "SELECT * FROM spgenericlatefee_apply(p_farmid => @FarmId::text)",
            cmd => cmd.Parameters.AddWithValue("@FarmId", farmId),
            r => new AppliedLateFeeRow
            {
                GenericSaleId = Int(r, "genericsaleid"),
                FeeAmount = Dec(r, "feeamount"),
                DaysOverdue = Int(r, "daysoverdue"),
            });

        public async Task WaiveLateFee(string farmId, int feeId, string reason, string? waivedBy)
        {
            using var conn = new NpgsqlConnection(ConnectionString);
            using var cmd = new NpgsqlCommand("SELECT spgenericlatefee_waive(p_farmid => @FarmId::text, p_feeid => @FeeId::int, p_reason => @Reason::text, p_waivedby => @WaivedBy::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@FeeId", feeId);
            cmd.Parameters.AddWithValue("@Reason", reason);
            cmd.Parameters.AddWithValue("@WaivedBy", Db(waivedBy));
            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        public Task<List<LateFeeRow>> GetLateFeesBySale(string farmId, int saleId) => Query(
            "SELECT * FROM spgenericlatefee_getbysale(p_farmid => @FarmId::text, p_saleid => @SaleId::int)",
            cmd =>
            {
                cmd.Parameters.AddWithValue("@FarmId", farmId);
                cmd.Parameters.AddWithValue("@SaleId", saleId);
            },
            r => new LateFeeRow
            {
                GenericLateFeeId = Int(r, "genericlatefeeid"),
                FeeAmount = Dec(r, "feeamount"),
                FeeType = Str(r, "feetype") ?? "Flat",
                AppliedDate = Date(r, "applieddate"),
                DaysOverdue = Int(r, "daysoverdue"),
                Status = Str(r, "status") ?? "Applied",
                WaivedBy = Str(r, "waivedby"),
                WaiveReason = Str(r, "waivereason"),
                Notes = Str(r, "notes"),
            });
    }

    // =========================================================================
    // Billing runs (migration 243).
    // =========================================================================
    public class GenericBillingService : GenericSubscriptionServiceBase, IGenericBillingService
    {
        public GenericBillingService(string connectionString) : base(connectionString) { }

        /// <summary>
        /// What generating right now would raise. Preview and generate share the
        /// same selection in SQL, so the owner cannot be shown one set and
        /// charged another.
        /// </summary>
        public Task<List<BillingPreviewRow>> Preview(string farmId, DateTime? asOf) => Query(
            "SELECT * FROM spgenericbillingrun_preview(p_farmid => @FarmId::text, p_asof => @AsOf::date)",
            cmd =>
            {
                cmd.Parameters.AddWithValue("@FarmId", farmId);
                cmd.Parameters.AddWithValue("@AsOf", DbDate(asOf));
            },
            r => new BillingPreviewRow
            {
                GenericSubscriptionId = Int(r, "genericsubscriptionid"),
                SubscriptionNumber = Str(r, "subscriptionnumber"),
                GenericCustomerId = Int(r, "genericcustomerid"),
                CustomerName = Str(r, "customername"),
                ServiceName = Str(r, "servicename"),
                BillingFrequency = Str(r, "billingfrequency") ?? string.Empty,
                BillingPeriodStart = Date(r, "billingperiodstart"),
                BillingPeriodEnd = Date(r, "billingperiodend"),
                DueDate = Date(r, "duedate"),
                InvoiceAmount = Dec(r, "invoiceamount"),
                AlreadyBilled = Bool(r, "alreadybilled"),
            });

        /// <summary>
        /// Raises one Draft invoice per unbilled period, catching up any
        /// subscription that is behind. Returns the billing run id. Running it
        /// twice for the same period adds nothing -- a partial unique index on
        /// the subscription and period makes double-billing impossible even if
        /// two people press the button at once.
        /// </summary>
        public Task<int> Generate(GenerateBillingRequest r) => Scalar(
            "SELECT spgenericbillingrun_generate(p_farmid => @FarmId::text, p_asof => @AsOf::date, p_createdby => @CreatedBy::text)",
            cmd =>
            {
                cmd.Parameters.AddWithValue("@FarmId", r.FarmId);
                cmd.Parameters.AddWithValue("@AsOf", DbDate(r.AsOf));
                cmd.Parameters.AddWithValue("@CreatedBy", Db(r.CreatedBy));
            });

        /// <summary>
        /// The Invoices page. Same rows the Sales page shows, read through an
        /// invoice-shaped lens -- so an invoice raised by a billing run and a
        /// counter sale that is still owed appear side by side.
        /// </summary>
        public Task<List<GenericInvoiceRow>> GetInvoices(
            string farmId, string? status, bool subscriptionOnly, DateTime? from, DateTime? to) => Query(
            "SELECT * FROM spgenericinvoice_getall(p_farmid => @FarmId::text, p_status => @Status::text, p_subscriptiononly => @SubsOnly::boolean, p_from => @From::date, p_to => @To::date)",
            cmd =>
            {
                cmd.Parameters.AddWithValue("@FarmId", farmId);
                cmd.Parameters.AddWithValue("@Status", Db(status));
                cmd.Parameters.AddWithValue("@SubsOnly", subscriptionOnly);
                cmd.Parameters.AddWithValue("@From", DbDate(from));
                cmd.Parameters.AddWithValue("@To", DbDate(to));
            },
            r => new GenericInvoiceRow
            {
                GenericSaleId = Int(r, "genericsaleid"),
                ReceiptNumber = Str(r, "receiptnumber"),
                SaleDate = Date(r, "saledate"),
                DueDate = DateN(r, "duedate"),
                GenericCustomerId = IntN(r, "genericcustomerid"),
                CustomerName = Str(r, "customername"),
                GenericSubscriptionId = IntN(r, "genericsubscriptionid"),
                SubscriptionNumber = Str(r, "subscriptionnumber"),
                BillingPeriodStart = DateN(r, "billingperiodstart"),
                BillingPeriodEnd = DateN(r, "billingperiodend"),
                TotalAmount = Dec(r, "totalamount"),
                AmountPaid = Dec(r, "amountpaid"),
                Balance = Dec(r, "balance"),
                PaymentStatus = Str(r, "paymentstatus") ?? string.Empty,
                Status = Str(r, "status") ?? string.Empty,
                IsOverdue = Bool(r, "isoverdue"),
                AgeDays = Int(r, "agedays"),
                Notes = Str(r, "notes"),
                CreatedAt = DateN(r, "createdat"),
            });

        public Task<List<BillingRunRow>> GetRuns(string farmId) => Query(
            "SELECT * FROM spgenericbillingrun_getall(p_farmid => @FarmId::text)",
            cmd => cmd.Parameters.AddWithValue("@FarmId", farmId),
            r => new BillingRunRow
            {
                GenericBillingRunId = Int(r, "genericbillingrunid"),
                BillingRunDate = Date(r, "billingrundate"),
                AsOfDate = Date(r, "asofdate"),
                TotalSubscriptionsChecked = Int(r, "totalsubscriptionschecked"),
                TotalInvoicesGenerated = Int(r, "totalinvoicesgenerated"),
                TotalSkipped = Int(r, "totalskipped"),
                Status = Str(r, "status") ?? string.Empty,
                Notes = Str(r, "notes"),
                CreatedBy = Str(r, "createdby"),
                // 301: the time tables show beside the business date.
                CreatedAt = r.OptionalDateTime("CreatedAt"),
            });
    }
}
