// Generic Customer Order Service (migration 642).
using Npgsql;
using NpgsqlTypes;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericCustomerOrderService
    {
        Task<List<GenericCustomerOrderModel>> GetAllAsync(string farmId, string? status, int? customerId, DateTime? from, DateTime? to);
        Task<GenericCustomerOrderModel?> GetByIdAsync(string farmId, int id);
        Task<List<GenericCustomerOrderItemModel>> GetItemsAsync(string farmId, int id);
        Task<GenericCustomerOrderSummary> GetSummaryAsync(string farmId);
        Task<int> CreateAsync(string farmId, GenericCustomerOrderCreateRequest req, string? createdBy);
        Task ConfirmAsync(string farmId, int id, string? confirmedBy);
        Task CancelAsync(string farmId, int id, string? reason, string? cancelledBy);
        Task AssignToLoadingAsync(string farmId, int id, int loadingId);
        Task<int> RecordAdvanceAsync(string farmId, int id, GenericCustomerOrderAdvanceRequest req, string? recordedBy);
        Task UpdateAsync(string farmId, int id, GenericCustomerOrderCreateRequest req, string? updatedBy);
        Task<List<GenericOrderAlertModel>> GetAlertsAsync(string farmId);
        Task<GenericOrderDeliverySettings> GetSettingsAsync(string farmId);
        Task SaveSettingsAsync(string farmId, GenericOrderDeliverySettings s);
        Task<List<Dictionary<string, object?>>> GetDeliveryTrackingAsync(string farmId, int orderId);
        Task<List<Dictionary<string, object?>>> GetActivityLogAsync(string farmId, int orderId);
        Task AddActivityAsync(string farmId, int orderId, string type, string description, string? by, string? metadata);
        Task<List<Dictionary<string, object?>>> GetNotesAsync(string farmId, int orderId);
        Task<int> AddNoteAsync(string farmId, int orderId, string text, string? by);
        Task<Dictionary<string, object?>> GetCustomerHistoryAsync(string farmId, int customerId);
        Task<List<Dictionary<string, object?>>> GetAgingReportAsync(string farmId);
    }

    public class GenericCustomerOrderService : IGenericCustomerOrderService
    {
        private readonly string _cs;
        public GenericCustomerOrderService(string cs) => _cs = cs;

        public async Task<List<GenericCustomerOrderModel>> GetAllAsync(string farmId, string? status, int? customerId, DateTime? from, DateTime? to)
        {
            var list = new List<GenericCustomerOrderModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericcustomerorder_getall(p_farmid => @F::text, p_orderstatus => @S::text, p_customerid => @C::int, p_fromdate => @From::date, p_todate => @To::date)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@S", (object?)status ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@C", (object?)customerId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@From", (object?)from ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@To", (object?)to ?? DBNull.Value);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(ReadOrder(r));
            return list;
        }

        public async Task<GenericCustomerOrderModel?> GetByIdAsync(string farmId, int id)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenericcustomerorder_getbyid(p_farmid => @F::text, p_id => @Id::int)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            await using var r = await cmd.ExecuteReaderAsync();
            return await r.ReadAsync() ? ReadOrderDetail(r) : null;
        }

        public async Task<List<GenericCustomerOrderItemModel>> GetItemsAsync(string farmId, int id)
        {
            var list = new List<GenericCustomerOrderItemModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenericcustomerorder_getitems(p_farmid => @F::text, p_id => @Id::int)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(new GenericCustomerOrderItemModel
            {
                GenericCustomerOrderItemId = r.GetInt32(r.GetOrdinal("genericcustomerorderitemid")),
                GenericCustomerOrderId = r.GetInt32(r.GetOrdinal("genericcustomerorderid")),
                ItemType = OStr(r, "itemtype"),
                GenericProductId = OInt(r, "genericproductid"),
                GenericServiceId = OInt(r, "genericserviceid"),
                Description = OStr(r, "description"),
                ProductName = OStr(r, "productname"),
                OrderedQuantity = r.GetDecimal(r.GetOrdinal("orderedquantity")),
                SalesUnit = OStr(r, "salesunit"),
                UnitFactor = r.GetDecimal(r.GetOrdinal("unitfactor")),
                AgreedUnitPrice = r.GetDecimal(r.GetOrdinal("agreedunitprice")),
                DiscountAmount = r.GetDecimal(r.GetOrdinal("discountamount")),
                TaxRate = r.GetDecimal(r.GetOrdinal("taxrate")),
                TaxAmount = r.GetDecimal(r.GetOrdinal("taxamount")),
                LineTotal = r.GetDecimal(r.GetOrdinal("linetotal")),
                ReservedQuantity = r.GetDecimal(r.GetOrdinal("reservedquantity")),
                AssignedQuantity = r.GetDecimal(r.GetOrdinal("assignedquantity")),
                LoadedQuantity = r.GetDecimal(r.GetOrdinal("loadedquantity")),
                FulfilledQuantity = r.GetDecimal(r.GetOrdinal("fulfilledquantity")),
                CancelledQuantity = r.GetDecimal(r.GetOrdinal("cancelledquantity")),
                RemainingQuantity = r.GetDecimal(r.GetOrdinal("remainingquantity")),
                GenericProjectId = OInt(r, "genericprojectid"),
                Notes = OStr(r, "notes"),
                UnassignedQuantity = ODec(r, "unassignedquantity"),
                ProjectName = OStr(r, "projectname"),
            });
            return list;
        }

        public async Task<GenericCustomerOrderSummary> GetSummaryAsync(string farmId)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM fngenericcustomerorder_summary(p_farmid => @F::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            await using var r = await cmd.ExecuteReaderAsync();
            if (await r.ReadAsync()) return new GenericCustomerOrderSummary
            {
                PendingOrders = r.GetInt64(r.GetOrdinal("pending_orders")),
                ConfirmedOrders = r.GetInt64(r.GetOrdinal("confirmed_orders")),
                ReadyToLoad = r.GetInt64(r.GetOrdinal("ready_to_load")),
                OutForDelivery = r.GetInt64(r.GetOrdinal("out_for_delivery")),
                PartiallyFulfilled = r.GetInt64(r.GetOrdinal("partially_fulfilled")),
                FulfilledOrders = r.GetInt64(r.GetOrdinal("fulfilled_orders")),
                CancelledOrders = r.GetInt64(r.GetOrdinal("cancelled_orders")),
                OutstandingOrderValue = r.GetDecimal(r.GetOrdinal("outstanding_order_value")),
            };
            return new GenericCustomerOrderSummary();
        }

        public async Task<int> CreateAsync(string farmId, GenericCustomerOrderCreateRequest req, string? createdBy)
        {
            var itemsJson = System.Text.Json.JsonSerializer.Serialize(req.Items.Select(i => new
            {
                itemType = i.ItemType, genericProductId = i.GenericProductId, genericServiceId = i.GenericServiceId,
                description = i.Description, orderedQuantity = i.OrderedQuantity,
                salesUnit = i.SalesUnit, unitFactor = i.UnitFactor,
                agreedUnitPrice = i.AgreedUnitPrice, discountAmount = i.DiscountAmount,
                taxRate = i.TaxRate, taxAmount = i.TaxAmount,
                genericProjectId = i.GenericProjectId, notes = i.Notes,
            }));

            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenericcustomerorder_create(" +
                "p_farmid => @F::text, p_orderdate => @D::timestamp, p_genericcustomerid => @Cust::int, " +
                "p_orderreference => @Ref::varchar, p_customerporeference => @PO::varchar, " +
                "p_billingaddress => @BA::varchar, p_deliveryaddress => @DA::varchar, " +
                "p_contactperson => @CP::varchar, p_contactphone => @CPhone::varchar, " +
                "p_requesteddeliverydate => @RDD::date, p_fulfillmentmethod => @FM::varchar, " +
                "p_deliveryinstructions => @DI::varchar, p_paymentterms => @PT::varchar, " +
                "p_advancepayment => @Adv::decimal, p_genericprojectid => @Proj::int, " +
                "p_specialinstructions => @SI::varchar, p_internalnotes => @Notes::varchar, " +
                "p_createdby => @By::text, p_items => @Items::jsonb, p_taxinclusive => @TI::boolean)", c);
            cmd.Parameters.AddWithValue("@TI", req.TaxInclusive ?? false);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@D", (object?)req.OrderDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Cust", (object?)req.GenericCustomerId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Ref", (object?)req.OrderReference ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@PO", (object?)req.CustomerPOReference ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@BA", (object?)req.BillingAddress ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@DA", (object?)req.DeliveryAddress ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@CP", (object?)req.ContactPerson ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@CPhone", (object?)req.ContactPhone ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@RDD", (object?)req.RequestedDeliveryDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@FM", (object?)req.FulfillmentMethod ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@DI", (object?)req.DeliveryInstructions ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@PT", (object?)req.PaymentTerms ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Adv", req.AdvancePaymentAmount);
            cmd.Parameters.AddWithValue("@Proj", (object?)req.GenericProjectId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@SI", (object?)req.SpecialInstructions ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Notes", (object?)req.InternalNotes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)createdBy ?? DBNull.Value);
            cmd.Parameters.Add(new NpgsqlParameter("@Items", NpgsqlDbType.Jsonb) { Value = itemsJson });
            try { return Convert.ToInt32(await cmd.ExecuteScalarAsync()); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        public async Task ConfirmAsync(string farmId, int id, string? confirmedBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT spgenericcustomerorder_confirm(p_farmid => @F::text, p_id => @Id::int, p_confirmedby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@By", (object?)confirmedBy ?? DBNull.Value);
            try { await cmd.ExecuteNonQueryAsync(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        public async Task CancelAsync(string farmId, int id, string? reason, string? cancelledBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT spgenericcustomerorder_cancel(p_farmid => @F::text, p_id => @Id::int, p_reason => @R::varchar, p_cancelledby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@R", (object?)reason ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)cancelledBy ?? DBNull.Value);
            try { await cmd.ExecuteNonQueryAsync(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        public async Task AssignToLoadingAsync(string farmId, int id, int loadingId)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT spgenericcustomerorder_assigntoloading(p_farmid => @F::text, p_orderid => @Id::int, p_loadingid => @L::int)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@L", loadingId);
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task<int> RecordAdvanceAsync(string farmId, int id, GenericCustomerOrderAdvanceRequest req, string? recordedBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenericcustomerorder_recordadvance(p_farmid => @F::text, p_orderid => @Id::int, p_amount => @A::numeric, " +
                "p_paymentmethod => @M::varchar, p_reference => @R::varchar, p_recordedby => @By::text, " +
                "p_cashaccountid => @Acc::int, p_paymentdate => @PD::timestamp)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@A", req.Amount);
            cmd.Parameters.AddWithValue("@M", (object?)req.PaymentMethod ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@R", (object?)req.Reference ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)recordedBy ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Acc", (object?)req.GenericCashAccountId ?? DBNull.Value);
            cmd.Parameters.Add(new NpgsqlParameter("@PD", NpgsqlDbType.Timestamp) { Value = (object?)req.PaymentDate ?? DBNull.Value });
            try { return Convert.ToInt32(await cmd.ExecuteScalarAsync()); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        public async Task UpdateAsync(string farmId, int id, GenericCustomerOrderCreateRequest req, string? updatedBy)
        {
            var itemsJson = System.Text.Json.JsonSerializer.Serialize(req.Items.Select(i => new
            {
                itemType = i.ItemType, genericProductId = i.GenericProductId, genericServiceId = i.GenericServiceId,
                description = i.Description, orderedQuantity = i.OrderedQuantity,
                salesUnit = i.SalesUnit, unitFactor = i.UnitFactor,
                agreedUnitPrice = i.AgreedUnitPrice, discountAmount = i.DiscountAmount,
                taxRate = i.TaxRate, taxAmount = i.TaxAmount,
                genericProjectId = i.GenericProjectId, notes = i.Notes,
            }));

            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenericcustomerorder_update(" +
                "p_farmid => @F::text, p_id => @Id::int, " +
                "p_genericcustomerid => @Cust::int, p_orderreference => @Ref::varchar, p_customerporeference => @PO::varchar, " +
                "p_billingaddress => @BA::varchar, p_deliveryaddress => @DA::varchar, " +
                "p_contactperson => @CP::varchar, p_contactphone => @CPhone::varchar, " +
                "p_requesteddeliverydate => @RDD::date, p_fulfillmentmethod => @FM::varchar, " +
                "p_deliveryinstructions => @DI::varchar, p_paymentterms => @PT::varchar, " +
                "p_genericprojectid => @Proj::int, p_specialinstructions => @SI::varchar, p_internalnotes => @Notes::varchar, " +
                "p_updatedby => @By::text, p_items => @Items::jsonb, p_taxinclusive => @TI::boolean)", c);
            cmd.Parameters.AddWithValue("@TI", (object?)req.TaxInclusive ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@Cust", (object?)req.GenericCustomerId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Ref", (object?)req.OrderReference ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@PO", (object?)req.CustomerPOReference ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@BA", (object?)req.BillingAddress ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@DA", (object?)req.DeliveryAddress ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@CP", (object?)req.ContactPerson ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@CPhone", (object?)req.ContactPhone ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@RDD", (object?)req.RequestedDeliveryDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@FM", (object?)req.FulfillmentMethod ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@DI", (object?)req.DeliveryInstructions ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@PT", (object?)req.PaymentTerms ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Proj", (object?)req.GenericProjectId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@SI", (object?)req.SpecialInstructions ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Notes", (object?)req.InternalNotes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)updatedBy ?? DBNull.Value);
            cmd.Parameters.Add(new NpgsqlParameter("@Items", NpgsqlDbType.Jsonb) { Value = itemsJson });
            try { await cmd.ExecuteNonQueryAsync(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        public async Task<GenericOrderDeliverySettings> GetSettingsAsync(string farmId)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenericorderdeliverysettings_get(p_farmid => @F::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            await using var r = await cmd.ExecuteReaderAsync();
            if (!await r.ReadAsync()) return new GenericOrderDeliverySettings();
            return new GenericOrderDeliverySettings
            {
                ReserveInventoryOnConfirm = r.GetBoolean(r.GetOrdinal("reserveinventoryonconfirm")),
                AllowBackorders = r.GetBoolean(r.GetOrdinal("allowbackorders")),
                AllowPartialFulfillment = r.GetBoolean(r.GetOrdinal("allowpartialfulfillment")),
                AllowMultiRunAssignment = r.GetBoolean(r.GetOrdinal("allowmultirunassignment")),
                AllowCreditSalesDuringDelivery = r.GetBoolean(r.GetOrdinal("allowcreditsalesduringdelivery")),
                DefaultDeliveryType = r.GetString(r.GetOrdinal("defaultdeliverytype")),
                DefaultFulfillmentMethod = r.GetString(r.GetOrdinal("defaultfulfillmentmethod")),
            };
        }

        public async Task SaveSettingsAsync(string farmId, GenericOrderDeliverySettings s)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenericorderdeliverysettings_save(p_farmid => @F::text, p_reserveinventoryonconfirm => @R::boolean, " +
                "p_allowbackorders => @B::boolean, p_allowpartialfulfillment => @P::boolean, p_allowmultirunassignment => @M::boolean, " +
                "p_allowcreditsalesduringdelivery => @C::boolean, p_defaultdeliverytype => @T::text, p_defaultfulfillmentmethod => @FM::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@R", s.ReserveInventoryOnConfirm);
            cmd.Parameters.AddWithValue("@B", s.AllowBackorders);
            cmd.Parameters.AddWithValue("@P", s.AllowPartialFulfillment);
            cmd.Parameters.AddWithValue("@M", s.AllowMultiRunAssignment);
            cmd.Parameters.AddWithValue("@C", s.AllowCreditSalesDuringDelivery);
            cmd.Parameters.AddWithValue("@T", s.DefaultDeliveryType ?? "DirectSales");
            cmd.Parameters.AddWithValue("@FM", s.DefaultFulfillmentMethod ?? "CompanyDelivery");
            try { await cmd.ExecuteNonQueryAsync(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        public async Task<List<GenericOrderAlertModel>> GetAlertsAsync(string farmId)
        {
            var list = new List<GenericOrderAlertModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM fngenericcustomerorder_alerts(p_farmid => @F::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(new GenericOrderAlertModel
            {
                AlertType = r.GetString(r.GetOrdinal("alerttype")),
                AlertMessage = r.GetString(r.GetOrdinal("alertmessage")),
                Count = r.GetInt64(r.GetOrdinal("count")),
                Severity = r.GetString(r.GetOrdinal("severity")),
            });
            return list;
        }

        public async Task<List<Dictionary<string, object?>>> GetDeliveryTrackingAsync(string farmId, int orderId)
        {
            var list = new List<Dictionary<string, object?>>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenericcustomerorder_deliverytracking(p_farmid => @F::text, p_orderid => @Id::int)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", orderId);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
            {
                var row = new Dictionary<string, object?>();
                for (int i = 0; i < r.FieldCount; i++)
                    row[r.GetName(i)] = r.IsDBNull(i) ? null : r.GetValue(i);
                list.Add(row);
            }
            return list;
        }

        public async Task<List<Dictionary<string, object?>>> GetActivityLogAsync(string farmId, int orderId)
        {
            return await DynQuery("SELECT * FROM spgenericorderactivity_getbyorder(p_farmid => @F::text, p_orderid => @Id::int)",
                cmd => { cmd.Parameters.AddWithValue("@F", farmId); cmd.Parameters.AddWithValue("@Id", orderId); });
        }

        public async Task AddActivityAsync(string farmId, int orderId, string type, string description, string? by, string? metadata)
        {
            await using var c = new NpgsqlConnection(_cs); await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT spgenericorderactivity_add(@F::text, @Id::int, @T::varchar, @D::text, @By::text, @M::jsonb)", c);
            cmd.Parameters.AddWithValue("@F", farmId); cmd.Parameters.AddWithValue("@Id", orderId);
            cmd.Parameters.AddWithValue("@T", type); cmd.Parameters.AddWithValue("@D", description);
            cmd.Parameters.AddWithValue("@By", (object?)by ?? DBNull.Value);
            cmd.Parameters.Add(new NpgsqlParameter("@M", NpgsqlTypes.NpgsqlDbType.Jsonb) { Value = (object?)metadata ?? DBNull.Value });
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task<List<Dictionary<string, object?>>> GetNotesAsync(string farmId, int orderId)
        {
            return await DynQuery("SELECT * FROM spgenericordernote_getbyorder(p_farmid => @F::text, p_orderid => @Id::int)",
                cmd => { cmd.Parameters.AddWithValue("@F", farmId); cmd.Parameters.AddWithValue("@Id", orderId); });
        }

        public async Task<int> AddNoteAsync(string farmId, int orderId, string text, string? by)
        {
            await using var c = new NpgsqlConnection(_cs); await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT spgenericordernote_add(@F::text, @Id::int, @T::text, @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId); cmd.Parameters.AddWithValue("@Id", orderId);
            cmd.Parameters.AddWithValue("@T", text); cmd.Parameters.AddWithValue("@By", (object?)by ?? DBNull.Value);
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        public async Task<Dictionary<string, object?>> GetCustomerHistoryAsync(string farmId, int customerId)
        {
            var rows = await DynQuery("SELECT * FROM fngenericcustomer_orderhistory(p_farmid => @F::text, p_customerid => @C::int)",
                cmd => { cmd.Parameters.AddWithValue("@F", farmId); cmd.Parameters.AddWithValue("@C", customerId); });
            return rows.FirstOrDefault() ?? new Dictionary<string, object?>();
        }

        public async Task<List<Dictionary<string, object?>>> GetAgingReportAsync(string farmId)
        {
            return await DynQuery("SELECT * FROM fngenericcustomerorder_aging(p_farmid => @F::text)",
                cmd => cmd.Parameters.AddWithValue("@F", farmId));
        }

        private async Task<List<Dictionary<string, object?>>> DynQuery(string sql, Action<NpgsqlCommand> addParams)
        {
            var list = new List<Dictionary<string, object?>>();
            await using var c = new NpgsqlConnection(_cs); await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(sql, c);
            addParams(cmd);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
            {
                var row = new Dictionary<string, object?>();
                for (int i = 0; i < r.FieldCount; i++) row[r.GetName(i)] = r.IsDBNull(i) ? null : r.GetValue(i);
                list.Add(row);
            }
            return list;
        }

        // --- Helpers ---
        private static GenericCustomerOrderModel ReadOrder(NpgsqlDataReader r) => new()
        {
            GenericCustomerOrderId = r.GetInt32(r.GetOrdinal("genericcustomerorderid")),
            FarmId = r.GetString(r.GetOrdinal("farmid")),
            OrderDate = r.GetDateTime(r.GetOrdinal("orderdate")),
            GenericCustomerId = OInt(r, "genericcustomerid"),
            CustomerName = OStr(r, "customername"),
            OrderReference = OStr(r, "orderreference"),
            RequestedDeliveryDate = ODate(r, "requesteddeliverydate"),
            FulfillmentMethod = OStr(r, "fulfillmentmethod"),
            SubtotalAmount = r.GetDecimal(r.GetOrdinal("subtotalamount")),
            DiscountAmount = r.GetDecimal(r.GetOrdinal("discountamount")),
            TaxAmount = r.GetDecimal(r.GetOrdinal("taxamount")),
            TotalAmount = r.GetDecimal(r.GetOrdinal("totalamount")),
            AdvancePaymentAmount = r.GetDecimal(r.GetOrdinal("advancepaymentamount")),
            OrderStatus = r.GetString(r.GetOrdinal("orderstatus")),
            FulfillmentStatus = r.GetString(r.GetOrdinal("fulfillmentstatus")),
            PaymentStatus = r.GetString(r.GetOrdinal("paymentstatus")),
            GenericVehicleLoadingId = OInt(r, "genericvehicleloadingid"),
            GenericProjectId = OInt(r, "genericprojectid"),
            ItemCount = r.GetInt64(r.GetOrdinal("itemcount")),
            TotalOrderedQuantity = r.GetDecimal(r.GetOrdinal("totalorderedquantity")),
            CreatedBy = OStr(r, "createdby"),
            CreatedAt = r.GetDateTime(r.GetOrdinal("createdat")),
            ConfirmedAt = ODate(r, "confirmedat"),
            DriverName = OStr(r, "drivername"),
            DeliveryDate = ODate(r, "deliverydate"),
            DeliveryRunDate = ODate(r, "deliveryrundate"),
            AdvanceReceived = ODec(r, "advancereceived"),
            DepositAvailable = ODec(r, "depositavailable"),
            FulfilledValue = ODec(r, "fulfilledvalue"),
            SalesBalance = ODec(r, "salesbalance"),
            TaxInclusive = OBool(r, "taxinclusive"),
            OpenAssignments = OLong(r, "openassignments"),
        };

        private static GenericCustomerOrderModel ReadOrderDetail(NpgsqlDataReader r) => new()
        {
            GenericCustomerOrderId = r.GetInt32(r.GetOrdinal("genericcustomerorderid")),
            FarmId = r.GetString(r.GetOrdinal("farmid")),
            OrderDate = r.GetDateTime(r.GetOrdinal("orderdate")),
            GenericCustomerId = OInt(r, "genericcustomerid"),
            CustomerName = OStr(r, "customername"),
            OrderReference = OStr(r, "orderreference"),
            CustomerPOReference = OStr(r, "customerporeference"),
            BillingAddress = OStr(r, "billingaddress"),
            DeliveryAddress = OStr(r, "deliveryaddress"),
            ContactPerson = OStr(r, "contactperson"),
            ContactPhone = OStr(r, "contactphone"),
            RequestedDeliveryDate = ODate(r, "requesteddeliverydate"),
            FulfillmentMethod = OStr(r, "fulfillmentmethod"),
            DeliveryInstructions = OStr(r, "deliveryinstructions"),
            SubtotalAmount = r.GetDecimal(r.GetOrdinal("subtotalamount")),
            DiscountAmount = r.GetDecimal(r.GetOrdinal("discountamount")),
            TaxAmount = r.GetDecimal(r.GetOrdinal("taxamount")),
            TotalAmount = r.GetDecimal(r.GetOrdinal("totalamount")),
            AdvancePaymentAmount = r.GetDecimal(r.GetOrdinal("advancepaymentamount")),
            PaymentTerms = OStr(r, "paymentterms"),
            OrderStatus = r.GetString(r.GetOrdinal("orderstatus")),
            FulfillmentStatus = r.GetString(r.GetOrdinal("fulfillmentstatus")),
            PaymentStatus = r.GetString(r.GetOrdinal("paymentstatus")),
            GenericVehicleLoadingId = OInt(r, "genericvehicleloadingid"),
            GenericDriverId = OInt(r, "genericdriverid"),
            GenericRouteId = OInt(r, "genericrouteid"),
            GenericProjectId = OInt(r, "genericprojectid"),
            SpecialInstructions = OStr(r, "specialinstructions"),
            InternalNotes = OStr(r, "internalnotes"),
            CancelledReason = OStr(r, "cancelledreason"),
            CreatedBy = OStr(r, "createdby"),
            CreatedAt = r.GetDateTime(r.GetOrdinal("createdat")),
            ConfirmedBy = OStr(r, "confirmedby"),
            ConfirmedAt = ODate(r, "confirmedat"),
            AdvanceReceived = ODec(r, "advancereceived"),
            DepositAvailable = ODec(r, "depositavailable"),
            FulfilledValue = ODec(r, "fulfilledvalue"),
            SalesBalance = ODec(r, "salesbalance"),
            TaxInclusive = OBool(r, "taxinclusive"),
            OpenAssignments = OLong(r, "openassignments"),
        };

        private static decimal ODec(NpgsqlDataReader r, string n) { try { var o = r.GetOrdinal(n); return r.IsDBNull(o) ? 0 : r.GetDecimal(o); } catch { return 0; } }
        private static bool OBool(NpgsqlDataReader r, string n) { try { var o = r.GetOrdinal(n); return !r.IsDBNull(o) && r.GetBoolean(o); } catch { return false; } }
        private static long OLong(NpgsqlDataReader r, string n) { try { var o = r.GetOrdinal(n); return r.IsDBNull(o) ? 0 : r.GetInt64(o); } catch { return 0; } }
        private static string? OStr(NpgsqlDataReader r, string n) { try { var o = r.GetOrdinal(n); return r.IsDBNull(o) ? null : r.GetString(o); } catch { return null; } }
        private static int? OInt(NpgsqlDataReader r, string n) { try { var o = r.GetOrdinal(n); return r.IsDBNull(o) ? null : r.GetInt32(o); } catch { return null; } }
        private static DateTime? ODate(NpgsqlDataReader r, string n) { try { var o = r.GetOrdinal(n); return r.IsDBNull(o) ? null : r.GetDateTime(o); } catch { return null; } }
    }
}
