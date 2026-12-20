// Generic Delivery Assignment Service (migration 644).
using Npgsql;
using NpgsqlTypes;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericDeliveryAssignmentService
    {
        Task<int> AssignOrdersAsync(string farmId, int loadingId, List<int> orderIds, string? assignedBy);
        Task<List<GenericDeliveryAssignmentModel>> GetByLoadingAsync(string farmId, int loadingId);
        Task<List<GenericDeliveryAssignmentItemModel>> GetItemsAsync(string farmId, int assignmentId);
        Task<List<GenericAggregatedStockModel>> AggregateOrderStockAsync(string farmId, int loadingId);
        Task<List<GenericEligibleOrderModel>> GetEligibleOrdersAsync(string farmId);
        Task FulfillAsync(string farmId, int assignmentId, GenericFulfillAssignmentRequest req, string? fulfilledBy);
        Task<int> AssignPartialAsync(string farmId, GenericAssignPartialRequest req, string? assignedBy);
        Task CancelAsync(string farmId, int assignmentId, string? cancelledBy);
        Task<int> AddToLoadedAsync(string farmId, GenericAddToLoadedRequest req, string? by);
        Task UnloadAsync(string farmId, int assignmentId, string mode, string? by);
        Task<int> ReassignAsync(string farmId, int fromAssignmentId, GenericReassignRequest req, string? by);
        Task SetSequenceAsync(string farmId, GenericSetSequenceRequest req);
    }

    public class GenericDeliveryAssignmentService : IGenericDeliveryAssignmentService
    {
        private readonly string _cs;
        public GenericDeliveryAssignmentService(string cs) => _cs = cs;

        public async Task<int> AssignOrdersAsync(string farmId, int loadingId, List<int> orderIds, string? assignedBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenericdeliveryassignment_assign(p_farmid => @F::text, p_loadingid => @L::int, p_orderids => @O::int[], p_assignedby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@L", loadingId);
            cmd.Parameters.AddWithValue("@O", orderIds.ToArray());
            cmd.Parameters.AddWithValue("@By", (object?)assignedBy ?? DBNull.Value);
            try { return Convert.ToInt32(await cmd.ExecuteScalarAsync()); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        public async Task<List<GenericDeliveryAssignmentModel>> GetByLoadingAsync(string farmId, int loadingId)
        {
            var list = new List<GenericDeliveryAssignmentModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenericdeliveryassignment_getbyloading(p_farmid => @F::text, p_loadingid => @L::int)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@L", loadingId);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(new GenericDeliveryAssignmentModel
            {
                GenericDeliveryAssignmentId = r.GetInt32(r.GetOrdinal("genericdeliveryassignmentid")),
                FarmId = r.GetString(r.GetOrdinal("farmid")),
                GenericVehicleLoadingId = r.GetInt32(r.GetOrdinal("genericvehicleloadingid")),
                GenericCustomerOrderId = r.GetInt32(r.GetOrdinal("genericcustomerorderid")),
                DeliverySequence = r.GetInt32(r.GetOrdinal("deliverysequence")),
                DeliveryAddress = OStr(r, "deliveryaddress"),
                ContactPerson = OStr(r, "contactperson"),
                ContactPhone = OStr(r, "contactphone"),
                DeliveryInstructions = OStr(r, "deliveryinstructions"),
                AssignmentStatus = r.GetString(r.GetOrdinal("assignmentstatus")),
                DeliveryOutcome = OStr(r, "deliveryoutcome"),
                FailureReason = OStr(r, "failurereason"),
                PlannedOrderValue = r.GetDecimal(r.GetOrdinal("plannedordervalue")),
                ActualDeliveredValue = r.GetDecimal(r.GetOrdinal("actualdeliveredvalue")),
                CustomerPaymentAmount = r.GetDecimal(r.GetOrdinal("customerpaymentamount")),
                PaymentMethod = OStr(r, "paymentmethod"),
                GeneratedSaleId = OInt(r, "generatedsaleid"),
                CustomerName = OStr(r, "customername"),
                OrderReference = OStr(r, "orderreference"),
                AssignedBy = OStr(r, "assignedby"),
                AssignedAt = ODate(r, "assignedat"),
                ItemCount = r.GetInt64(r.GetOrdinal("itemcount")),
                TotalAssignedQuantity = r.GetDecimal(r.GetOrdinal("totalassignedquantity")),
                GenericCustomerId = OInt(r, "genericcustomerid"),
                CashPaid = ODec(r, "cashpaid"),
                MoMoPaid = ODec(r, "momopaid"),
                BankPaid = ODec(r, "bankpaid"),
                RecipientName = OStr(r, "recipientname"),
                RecipientContact = OStr(r, "recipientcontact"),
                DriverNotes = OStr(r, "drivernotes"),
                ActualDeliveryDate = ODate(r, "actualdeliverydate"),
                OutcomeRecordedAt = ODate(r, "outcomerecordedat"),
                OutcomeRecordedBy = OStr(r, "outcomerecordedby"),
                PostedAt = ODate(r, "postedat"),
                GenericDriverReturnId = OInt(r, "genericdriverreturnid"),
                DepositAvailable = ODec(r, "depositavailable"),
                SpecialInstructions = OStr(r, "specialinstructions"),
                RequestedDeliveryDate = ODate(r, "requesteddeliverydate"),
                CashAccountId = OInt(r, "cashaccountid"),
                MoMoAccountId = OInt(r, "momoaccountid"),
                BankAccountId = OInt(r, "bankaccountid"),
            });
            return list;
        }

        public async Task<List<GenericDeliveryAssignmentItemModel>> GetItemsAsync(string farmId, int assignmentId)
        {
            var list = new List<GenericDeliveryAssignmentItemModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenericdeliveryassignment_getitems(p_farmid => @F::text, p_assignmentid => @A::int)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@A", assignmentId);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(new GenericDeliveryAssignmentItemModel
            {
                GenericDeliveryAssignmentItemId = r.GetInt32(r.GetOrdinal("genericdeliveryassignmentitemid")),
                GenericDeliveryAssignmentId = r.GetInt32(r.GetOrdinal("genericdeliveryassignmentid")),
                GenericProductId = OInt(r, "genericproductid"),
                GenericServiceId = OInt(r, "genericserviceid"),
                ProductName = OStr(r, "productname"),
                AssignedQuantity = r.GetDecimal(r.GetOrdinal("assignedquantity")),
                LoadedQuantity = r.GetDecimal(r.GetOrdinal("loadedquantity")),
                DeliveredQuantity = r.GetDecimal(r.GetOrdinal("deliveredquantity")),
                ReturnedQuantity = r.GetDecimal(r.GetOrdinal("returnedquantity")),
                DamagedQuantity = r.GetDecimal(r.GetOrdinal("damagedquantity")),
                UnitPrice = r.GetDecimal(r.GetOrdinal("unitprice")),
                GenericProjectId = OInt(r, "genericprojectid"),
                Notes = OStr(r, "notes"),
                GenericCustomerOrderItemId = OInt(r, "genericcustomerorderitemid"),
                UnitFactor = ODec(r, "unitfactor", 1),
                SalesUnit = OStr(r, "salesunit"),
                RefusedQuantity = ODec(r, "refusedquantity"),
                OrderedQuantity = ODec(r, "orderedquantity"),
                TaxRate = ODec(r, "taxrate"),
                ProjectName = OStr(r, "projectname"),
                DeliveredGross = ODec(r, "deliveredgross"),
                AssignedGross = ODec(r, "assignedgross"),
            });
            return list;
        }

        public async Task<List<GenericAggregatedStockModel>> AggregateOrderStockAsync(string farmId, int loadingId)
        {
            var list = new List<GenericAggregatedStockModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM fngenericdelivery_aggregateorderstock(p_farmid => @F::text, p_loadingid => @L::int)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@L", loadingId);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(new GenericAggregatedStockModel
            {
                GenericProductId = r.GetInt32(r.GetOrdinal("genericproductid")),
                ProductName = OStr(r, "productname"),
                TotalAssigned = r.GetDecimal(r.GetOrdinal("totalassigned")),
                CustomerCount = r.GetInt64(r.GetOrdinal("customercount")),
                UnitPrice = r.GetDecimal(r.GetOrdinal("unitprice")),
            });
            return list;
        }

        public async Task<List<GenericEligibleOrderModel>> GetEligibleOrdersAsync(string farmId)
        {
            var list = new List<GenericEligibleOrderModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenericdeliveryassignment_eligibleorders(p_farmid => @F::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(new GenericEligibleOrderModel
            {
                GenericCustomerOrderId = r.GetInt32(r.GetOrdinal("genericcustomerorderid")),
                CustomerName = OStr(r, "customername"),
                OrderReference = OStr(r, "orderreference"),
                DeliveryAddress = OStr(r, "deliveryaddress"),
                ContactPerson = OStr(r, "contactperson"),
                ContactPhone = OStr(r, "contactphone"),
                RequestedDeliveryDate = ODate(r, "requesteddeliverydate"),
                TotalAmount = r.GetDecimal(r.GetOrdinal("totalamount")),
                AdvancePaymentAmount = r.GetDecimal(r.GetOrdinal("advancepaymentamount")),
                OrderStatus = OStr(r, "orderstatus"),
                FulfillmentStatus = OStr(r, "fulfillmentstatus"),
                ItemCount = r.GetInt64(r.GetOrdinal("itemcount")),
                RemainingQuantity = r.GetDecimal(r.GetOrdinal("remainingquantity")),
                ExistingLoadingId = OInt(r, "existingloadingid"),
                GenericCustomerId = OInt(r, "genericcustomerid"),
                DepositAvailable = ODec(r, "depositavailable"),
                ReservedQuantity = ODec(r, "reservedquantity"),
                FulfillmentMethod = OStr(r, "fulfillmentmethod"),
            });
            return list;
        }

        public async Task FulfillAsync(string farmId, int assignmentId, GenericFulfillAssignmentRequest req, string? fulfilledBy)
        {
            var itemsJson = System.Text.Json.JsonSerializer.Serialize(req.Items.Select(i => new
            {
                genericDeliveryAssignmentItemId = i.GenericDeliveryAssignmentItemId,
                deliveredQuantity = i.DeliveredQuantity,
                refusedQuantity = i.RefusedQuantity,
                damagedQuantity = i.DamagedQuantity,
            }));

            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            // 699: the chosen accounts and the outcome are saved together or not at all
            await using var tx = await c.BeginTransactionAsync();
            await SetPaymentAccountsAsync(c, tx, farmId, assignmentId, req);
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenericdeliveryassignment_fulfill(" +
                "p_farmid => @F::text, p_assignmentid => @A::int, p_outcome => @O::varchar, " +
                "p_recipientname => @RN::varchar, p_recipientcontact => @RC::varchar, " +
                "p_drivernotes => @DN::varchar, p_fulfilledby => @By::text, p_items => @Items::jsonb, " +
                "p_failurereason => @FR::varchar, p_deliverydate => @DD::timestamp, " +
                "p_cashpaid => @Cash::numeric, p_momopaid => @MoMo::numeric, p_bankpaid => @Bank::numeric)", c, tx);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@A", assignmentId);
            cmd.Parameters.AddWithValue("@O", (object?)req.Outcome ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@FR", (object?)req.FailureReason ?? DBNull.Value);
            cmd.Parameters.Add(new NpgsqlParameter("@DD", NpgsqlDbType.Timestamp) { Value = (object?)req.DeliveryDate ?? DBNull.Value });
            cmd.Parameters.AddWithValue("@Cash", req.CashPaid);
            cmd.Parameters.AddWithValue("@MoMo", req.MoMoPaid);
            cmd.Parameters.AddWithValue("@Bank", req.BankPaid);
            cmd.Parameters.AddWithValue("@RN", (object?)req.RecipientName ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@RC", (object?)req.RecipientContact ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@DN", (object?)req.DriverNotes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)fulfilledBy ?? DBNull.Value);
            cmd.Parameters.Add(new NpgsqlParameter("@Items", NpgsqlDbType.Jsonb) { Value = itemsJson });
            try { await cmd.ExecuteNonQueryAsync(); await tx.CommitAsync(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        /// <summary>699: store which account each payment method goes into. An account
        /// is only kept for a method that was actually paid.</summary>
        public static async Task SetPaymentAccountsAsync(NpgsqlConnection c, NpgsqlTransaction tx, string farmId, int assignmentId,
            GenericFulfillAssignmentRequest req)
        {
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenericdeliveryassignment_setpaymentaccounts(p_farmid => @F::text, p_assignmentid => @A::int, " +
                "p_cashaccountid => @C::int, p_momoaccountid => @M::int, p_bankaccountid => @B::int)", c, tx);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@A", assignmentId);
            cmd.Parameters.Add(new NpgsqlParameter("@C", NpgsqlDbType.Integer) { Value = req.CashPaid > 0 && req.CashAccountId.HasValue ? req.CashAccountId.Value : DBNull.Value });
            cmd.Parameters.Add(new NpgsqlParameter("@M", NpgsqlDbType.Integer) { Value = req.MoMoPaid > 0 && req.MoMoAccountId.HasValue ? req.MoMoAccountId.Value : DBNull.Value });
            cmd.Parameters.Add(new NpgsqlParameter("@B", NpgsqlDbType.Integer) { Value = req.BankPaid > 0 && req.BankAccountId.HasValue ? req.BankAccountId.Value : DBNull.Value });
            try { await cmd.ExecuteNonQueryAsync(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        public async Task<int> AssignPartialAsync(string farmId, GenericAssignPartialRequest req, string? assignedBy)
        {
            var itemsJson = req.Items == null || req.Items.Count == 0 ? null : System.Text.Json.JsonSerializer.Serialize(req.Items.Select(i => new
            {
                genericCustomerOrderItemId = i.GenericCustomerOrderItemId,
                quantity = i.Quantity,
            }));
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenericdeliveryassignment_assignpartial(p_farmid => @F::text, p_loadingid => @L::int, p_orderid => @O::int, " +
                "p_items => @Items::jsonb, p_assignedby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@L", req.GenericVehicleLoadingId);
            cmd.Parameters.AddWithValue("@O", req.GenericCustomerOrderId);
            cmd.Parameters.Add(new NpgsqlParameter("@Items", NpgsqlDbType.Jsonb) { Value = (object?)itemsJson ?? DBNull.Value });
            cmd.Parameters.AddWithValue("@By", (object?)assignedBy ?? DBNull.Value);
            try { return Convert.ToInt32(await cmd.ExecuteScalarAsync()); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        public async Task CancelAsync(string farmId, int assignmentId, string? cancelledBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenericdeliveryassignment_cancel(p_farmid => @F::text, p_assignmentid => @A::int, p_cancelledby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@A", assignmentId);
            cmd.Parameters.AddWithValue("@By", (object?)cancelledBy ?? DBNull.Value);
            try { await cmd.ExecuteNonQueryAsync(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        private static string? LinesJson(List<GenericAssignLineInput>? items) =>
            items == null || items.Count == 0 ? null : System.Text.Json.JsonSerializer.Serialize(items.Select(i => new
            {
                genericCustomerOrderItemId = i.GenericCustomerOrderItemId,
                quantity = i.Quantity,
            }));

        private async Task<object?> RunAsync(string sql, Action<NpgsqlCommand> bind)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(sql, c);
            bind(cmd);
            try { return await cmd.ExecuteScalarAsync(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        public async Task<int> AddToLoadedAsync(string farmId, GenericAddToLoadedRequest req, string? by) =>
            Convert.ToInt32(await RunAsync(
                "SELECT spgenericdeliveryassignment_addtoloaded(p_farmid => @F::text, p_loadingid => @L::int, p_orderid => @O::int, " +
                "p_items => @Items::jsonb, p_source => @S::text, p_by => @By::text)", cmd =>
                {
                    cmd.Parameters.AddWithValue("@F", farmId);
                    cmd.Parameters.AddWithValue("@L", req.GenericVehicleLoadingId);
                    cmd.Parameters.AddWithValue("@O", req.GenericCustomerOrderId);
                    cmd.Parameters.Add(new NpgsqlParameter("@Items", NpgsqlDbType.Jsonb) { Value = (object?)LinesJson(req.Items) ?? DBNull.Value });
                    cmd.Parameters.AddWithValue("@S", (object?)req.Source ?? "Warehouse");
                    cmd.Parameters.AddWithValue("@By", (object?)by ?? DBNull.Value);
                }));

        public async Task UnloadAsync(string farmId, int assignmentId, string mode, string? by) =>
            await RunAsync("SELECT spgenericdeliveryassignment_unload(p_farmid => @F::text, p_assignmentid => @A::int, p_mode => @M::text, p_by => @By::text)", cmd =>
            {
                cmd.Parameters.AddWithValue("@F", farmId);
                cmd.Parameters.AddWithValue("@A", assignmentId);
                cmd.Parameters.AddWithValue("@M", mode);
                cmd.Parameters.AddWithValue("@By", (object?)by ?? DBNull.Value);
            });

        public async Task<int> ReassignAsync(string farmId, int fromAssignmentId, GenericReassignRequest req, string? by) =>
            Convert.ToInt32(await RunAsync(
                "SELECT spgenericdeliveryassignment_reassign(p_farmid => @F::text, p_fromassignmentid => @A::int, p_toorderid => @O::int, " +
                "p_items => @Items::jsonb, p_by => @By::text)", cmd =>
                {
                    cmd.Parameters.AddWithValue("@F", farmId);
                    cmd.Parameters.AddWithValue("@A", fromAssignmentId);
                    cmd.Parameters.AddWithValue("@O", req.ToOrderId);
                    cmd.Parameters.Add(new NpgsqlParameter("@Items", NpgsqlDbType.Jsonb) { Value = (object?)LinesJson(req.Items) ?? DBNull.Value });
                    cmd.Parameters.AddWithValue("@By", (object?)by ?? DBNull.Value);
                }));

        public async Task SetSequenceAsync(string farmId, GenericSetSequenceRequest req) =>
            await RunAsync("SELECT spgenericdeliveryassignment_setsequence(p_farmid => @F::text, p_loadingid => @L::int, p_assignmentids => @Ids::int[])", cmd =>
            {
                cmd.Parameters.AddWithValue("@F", farmId);
                cmd.Parameters.AddWithValue("@L", req.GenericVehicleLoadingId);
                cmd.Parameters.Add(new NpgsqlParameter("@Ids", NpgsqlDbType.Array | NpgsqlDbType.Integer) { Value = req.AssignmentIds.ToArray() });
            });

        private static decimal ODec(NpgsqlDataReader r, string n, decimal dflt = 0) { try { var o = r.GetOrdinal(n); return r.IsDBNull(o) ? dflt : r.GetDecimal(o); } catch { return dflt; } }
        private static string? OStr(NpgsqlDataReader r, string n) { try { var o = r.GetOrdinal(n); return r.IsDBNull(o) ? null : r.GetString(o); } catch { return null; } }
        private static int? OInt(NpgsqlDataReader r, string n) { try { var o = r.GetOrdinal(n); return r.IsDBNull(o) ? null : r.GetInt32(o); } catch { return null; } }
        private static DateTime? ODate(NpgsqlDataReader r, string n) { try { var o = r.GetOrdinal(n); return r.IsDBNull(o) ? null : r.GetDateTime(o); } catch { return null; } }
    }
}
