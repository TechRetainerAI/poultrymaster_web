// Generic Driver Return Service (migration 637).
using Npgsql;
using NpgsqlTypes;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericDriverReturnService
    {
        Task<List<GenericDriverReturnModel>> GetAllAsync(string farmId, string? status, DateTime? from, DateTime? to);
        Task<List<GenericDriverReturnItemModel>> GetItemsAsync(string farmId, int id);
        Task<List<GenericDriverReturnCustomerSaleModel>> GetCustomerSalesAsync(string farmId, int id);
        Task<List<GenericDeliveryExpenseModel>> GetExpensesAsync(string farmId, int returnId);
        Task<List<GenericDeliveryExpenseModel>> ListAllExpensesAsync(string farmId, DateTime? from, DateTime? to);
        Task<int> CreateAsync(string farmId, GenericDriverReturnCreateRequest req, string? createdBy);
        Task ApproveReconcileAsync(string farmId, int id, string? approvedBy);
        Task CancelAsync(string farmId, int id, string? cancelledBy);
        Task ReverseAsync(string farmId, int id, string? reversedBy, string? reason);
        // Uncancel/Delete/PostingMode (643)
        Task UncancelAsync(string farmId, int id);
        Task DeleteAsync(string farmId, int id);
        Task UpdatePostingModeAsync(string farmId, int id, string mode, int? primaryCustomerId);
        // Shortages (638)
        Task<List<GenericDriverShortageModel>> GetShortagesAsync(string farmId, string? status);
        Task ResolveShortageAsync(string farmId, int id, string status, string? reason, string? resolvedBy);
        // Reports (639)
        Task<string> DeliveryRunReportAsync(string farmId, DateTime? from, DateTime? to);
        Task<string> DriverAccountabilityReportAsync(string farmId, DateTime? from, DateTime? to);
        Task<string> DriverCollectionReportAsync(string farmId, DateTime? from, DateTime? to);
        Task<string> VehicleUsageReportAsync(string farmId, DateTime? from, DateTime? to);
    }

    public class GenericDriverReturnService : IGenericDriverReturnService
    {
        private readonly string _cs;
        public GenericDriverReturnService(string cs) => _cs = cs;

        public async Task<List<GenericDriverReturnModel>> GetAllAsync(string farmId, string? status, DateTime? from, DateTime? to)
        {
            var list = new List<GenericDriverReturnModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenericdriverreturn_getall(p_farmid => @F::text, p_status => @S::text, p_fromdate => @From::date, p_todate => @To::date)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@S", (object?)status ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@From", (object?)from ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@To", (object?)to ?? DBNull.Value);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(new GenericDriverReturnModel
            {
                GenericDriverReturnId = r.GetInt32(r.GetOrdinal("genericdriverreturnid")),
                FarmId = r.GetString(r.GetOrdinal("farmid")),
                GenericVehicleLoadingId = r.GetInt32(r.GetOrdinal("genericvehicleloadingid")),
                ReturnDate = r.GetDateTime(r.GetOrdinal("returndate")),
                TotalQuantitySold = r.GetDecimal(r.GetOrdinal("totalquantitysold")),
                TotalQuantityReturned = r.GetDecimal(r.GetOrdinal("totalquantityreturned")),
                TotalQuantityDamaged = r.GetDecimal(r.GetOrdinal("totalquantitydamaged")),
                TotalQuantityShort = r.GetDecimal(r.GetOrdinal("totalquantityshort")),
                CashCollected = r.GetDecimal(r.GetOrdinal("cashcollected")),
                MoMoCollected = r.GetDecimal(r.GetOrdinal("momocollected")),
                BankCollected = r.GetDecimal(r.GetOrdinal("bankcollected")),
                CreditSalesAmount = r.GetDecimal(r.GetOrdinal("creditsalesamount")),
                CashReturnedByDriver = r.GetDecimal(r.GetOrdinal("cashreturnedbydriver")),
                ApprovedDeliveryExpenses = r.GetDecimal(r.GetOrdinal("approveddeliveryexpenses")),
                TotalExpectedCash = r.GetDecimal(r.GetOrdinal("totalexpectedcash")),
                TotalAccountedFor = r.GetDecimal(r.GetOrdinal("totalaccountedfor")),
                ShortageAmount = r.GetDecimal(r.GetOrdinal("shortageamount")),
                OverageAmount = r.GetDecimal(r.GetOrdinal("overageamount")),
                SalesPostingMode = r.IsDBNull(r.GetOrdinal("salespostingmode")) ? "Detailed" : r.GetString(r.GetOrdinal("salespostingmode")),
                Status = r.GetString(r.GetOrdinal("status")),
                Notes = r.IsDBNull(r.GetOrdinal("notes")) ? null : r.GetString(r.GetOrdinal("notes")),
                CreatedBy = r.IsDBNull(r.GetOrdinal("createdby")) ? null : r.GetString(r.GetOrdinal("createdby")),
                CreatedAt = r.GetDateTime(r.GetOrdinal("createdat")),
                ApprovedBy = r.IsDBNull(r.GetOrdinal("approvedby")) ? null : r.GetString(r.GetOrdinal("approvedby")),
                ApprovedAt = r.IsDBNull(r.GetOrdinal("approvedat")) ? null : r.GetDateTime(r.GetOrdinal("approvedat")),
                DriverName = r.IsDBNull(r.GetOrdinal("drivername")) ? null : r.GetString(r.GetOrdinal("drivername")),
                VehicleName = r.IsDBNull(r.GetOrdinal("vehiclename")) ? null : r.GetString(r.GetOrdinal("vehiclename")),
                RouteName = r.IsDBNull(r.GetOrdinal("routename")) ? null : r.GetString(r.GetOrdinal("routename")),
                LoadDate = r.IsDBNull(r.GetOrdinal("loaddate")) ? null : r.GetDateTime(r.GetOrdinal("loaddate")),
                PrimaryCustomerId = r.IsDBNull(r.GetOrdinal("primarycustomerid")) ? null : r.GetInt32(r.GetOrdinal("primarycustomerid")),
                GenericDriverId = r.IsDBNull(r.GetOrdinal("genericdriverid")) ? null : r.GetInt32(r.GetOrdinal("genericdriverid")),
                GenericVehicleId = r.IsDBNull(r.GetOrdinal("genericvehicleid")) ? null : r.GetInt32(r.GetOrdinal("genericvehicleid")),
                GenericRouteId = r.IsDBNull(r.GetOrdinal("genericrouteid")) ? null : r.GetInt32(r.GetOrdinal("genericrouteid")),
            });
            return list;
        }

        public async Task<List<GenericDriverReturnItemModel>> GetItemsAsync(string farmId, int id)
        {
            var list = new List<GenericDriverReturnItemModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenericdriverreturn_getitems(p_farmid => @F::text, p_id => @Id::int)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(new GenericDriverReturnItemModel
            {
                GenericDriverReturnItemId = r.GetInt32(r.GetOrdinal("genericdriverreturnitemid")),
                GenericDriverReturnId = r.GetInt32(r.GetOrdinal("genericdriverreturnid")),
                GenericProductId = r.GetInt32(r.GetOrdinal("genericproductid")),
                ProductName = r.IsDBNull(r.GetOrdinal("productname")) ? null : r.GetString(r.GetOrdinal("productname")),
                QuantityLoaded = r.GetDecimal(r.GetOrdinal("quantityloaded")),
                QuantitySold = r.GetDecimal(r.GetOrdinal("quantitysold")),
                QuantityReturned = r.GetDecimal(r.GetOrdinal("quantityreturned")),
                QuantityDamaged = r.GetDecimal(r.GetOrdinal("quantitydamaged")),
                UnitPrice = r.GetDecimal(r.GetOrdinal("unitprice")),
                ExpectedSales = r.GetDecimal(r.GetOrdinal("expectedsales")),
                Notes = r.IsDBNull(r.GetOrdinal("notes")) ? null : r.GetString(r.GetOrdinal("notes")),
                GenericProjectId = OIntR(r, "genericprojectid"),
                ProjectName = OStr(r, "projectname"),
                OrderDelivered = ODecR(r, "orderdelivered"),
                OrderReturned = ODecR(r, "orderreturned"),
                OrderDamaged = ODecR(r, "orderdamaged"),
                DirectLoaded = ODecR(r, "directloaded", r.GetDecimal(r.GetOrdinal("quantityloaded"))),
            });
            return list;
        }

        public async Task<List<GenericDriverReturnCustomerSaleModel>> GetCustomerSalesAsync(string farmId, int id)
        {
            var list = new List<GenericDriverReturnCustomerSaleModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenericdriverreturn_getcustomersales(p_farmid => @F::text, p_id => @Id::int)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(new GenericDriverReturnCustomerSaleModel
            {
                GenericDriverReturnCustomerSaleId = r.GetInt32(r.GetOrdinal("genericdriverreturncustomersaleid")),
                GenericDriverReturnId = r.GetInt32(r.GetOrdinal("genericdriverreturnid")),
                GenericCustomerId = r.IsDBNull(r.GetOrdinal("genericcustomerid")) ? null : r.GetInt32(r.GetOrdinal("genericcustomerid")),
                CustomerLabel = r.IsDBNull(r.GetOrdinal("customerlabel")) ? null : r.GetString(r.GetOrdinal("customerlabel")),
                TotalAmount = r.GetDecimal(r.GetOrdinal("totalamount")),
                CashPaid = r.GetDecimal(r.GetOrdinal("cashpaid")),
                MoMoPaid = r.GetDecimal(r.GetOrdinal("momopaid")),
                BankPaid = r.GetDecimal(r.GetOrdinal("bankpaid")),
                CreditAmount = r.GetDecimal(r.GetOrdinal("creditamount")),
                Notes = r.IsDBNull(r.GetOrdinal("notes")) ? null : r.GetString(r.GetOrdinal("notes")),
                GeneratedSaleId = r.IsDBNull(r.GetOrdinal("generatedsaleid")) ? null : r.GetInt32(r.GetOrdinal("generatedsaleid")),
                Items = r.IsDBNull(r.GetOrdinal("items")) ? null : r.GetString(r.GetOrdinal("items")),
            });
            return list;
        }

        public async Task<List<GenericDeliveryExpenseModel>> GetExpensesAsync(string farmId, int returnId)
        {
            var list = new List<GenericDeliveryExpenseModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenericdeliveryexpense_getbyreturn(p_farmid => @F::text, p_returnid => @Id::int)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", returnId);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(ReadExpense(r));
            return list;
        }

        public async Task<List<GenericDeliveryExpenseModel>> ListAllExpensesAsync(string farmId, DateTime? from, DateTime? to)
        {
            var list = new List<GenericDeliveryExpenseModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenericdeliveryexpense_listall(p_farmid => @F::text, p_fromdate => @From::date, p_todate => @To::date)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@From", (object?)from ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@To", (object?)to ?? DBNull.Value);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(ReadExpense(r));
            return list;
        }

        public async Task<int> CreateAsync(string farmId, GenericDriverReturnCreateRequest req, string? createdBy)
        {
            var itemsJson = System.Text.Json.JsonSerializer.Serialize(req.Items.Select(i => new
            {
                genericProductId = i.GenericProductId, productName = i.ProductName,
                quantityLoaded = i.QuantityLoaded, quantitySold = i.QuantitySold,
                quantityReturned = i.QuantityReturned, quantityDamaged = i.QuantityDamaged,
                unitPrice = i.UnitPrice, notes = i.Notes, genericProjectId = i.GenericProjectId,
            }));
            // 694: customer-order outcomes recorded in the Record Return step
            var ordersJson = req.Orders == null || req.Orders.Count == 0 ? null : System.Text.Json.JsonSerializer.Serialize(req.Orders.Select(o => new
            {
                genericDeliveryAssignmentId = o.GenericDeliveryAssignmentId,
                outcome = o.Outcome, failureReason = o.FailureReason,
                recipientName = o.RecipientName, recipientContact = o.RecipientContact, driverNotes = o.DriverNotes,
                deliveryDate = o.DeliveryDate?.ToString("yyyy-MM-ddTHH:mm:ss"),
                cashPaid = o.CashPaid, moMoPaid = o.MoMoPaid, bankPaid = o.BankPaid,
                items = o.Items.Select(i => new
                {
                    genericDeliveryAssignmentItemId = i.GenericDeliveryAssignmentItemId,
                    deliveredQuantity = i.DeliveredQuantity, refusedQuantity = i.RefusedQuantity, damagedQuantity = i.DamagedQuantity,
                }),
            }));
            var csJson = System.Text.Json.JsonSerializer.Serialize((req.CustomerSales ?? new()).Select(cs => new
            {
                genericCustomerId = cs.GenericCustomerId, customerLabel = cs.CustomerLabel,
                totalAmount = cs.TotalAmount, cashPaid = cs.CashPaid, moMoPaid = cs.MoMoPaid,
                bankPaid = cs.BankPaid, creditAmount = cs.CreditAmount, notes = cs.Notes, items = cs.Items,
            }));
            var expJson = System.Text.Json.JsonSerializer.Serialize((req.Expenses ?? new()).Select(e => new
            {
                expenseCategory = e.ExpenseCategory, amount = e.Amount, description = e.Description, isApproved = e.IsApproved, notes = e.Notes,
            }));

            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            // 699: each order's chosen payment accounts are stored first, in the same
            // transaction, so a failed return leaves nothing behind.
            await using var tx = await c.BeginTransactionAsync();
            foreach (var o in req.Orders ?? new())
                await GenericDeliveryAssignmentService.SetPaymentAccountsAsync(c, tx, farmId, o.GenericDeliveryAssignmentId, o);
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenericdriverreturn_create(p_farmid => @F::text, p_loadingid => @L::int, p_returndate => @D::timestamp, " +
                "p_cashcollected => @Cash::decimal, p_momocollected => @MoMo::decimal, p_bankcollected => @Bank::decimal, " +
                "p_creditsalesamount => @Credit::decimal, p_cashreturnedbydriver => @Returned::decimal, " +
                "p_salespostingmode => @Mode::varchar, p_primarycustomerid => @PrimCust::int, " +
                "p_notes => @N::varchar, p_createdby => @By::text, " +
                "p_items => @Items::jsonb, p_customersales => @CS::jsonb, p_expenses => @Exp::jsonb, " +
                "p_replacereturnid => @Replace::int, p_orders => @Orders::jsonb)", c, tx);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@L", req.GenericVehicleLoadingId);
            cmd.Parameters.AddWithValue("@D", (object?)req.ReturnDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Cash", req.CashCollected);
            cmd.Parameters.AddWithValue("@MoMo", req.MoMoCollected);
            cmd.Parameters.AddWithValue("@Bank", req.BankCollected);
            cmd.Parameters.AddWithValue("@Credit", req.CreditSalesAmount);
            cmd.Parameters.AddWithValue("@Returned", req.CashReturnedByDriver);
            cmd.Parameters.AddWithValue("@Mode", req.SalesPostingMode ?? "Detailed");
            cmd.Parameters.AddWithValue("@PrimCust", (object?)req.PrimaryCustomerId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@N", (object?)req.Notes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)createdBy ?? DBNull.Value);
            cmd.Parameters.Add(new NpgsqlParameter("@Items", NpgsqlDbType.Jsonb) { Value = itemsJson });
            cmd.Parameters.Add(new NpgsqlParameter("@CS", NpgsqlDbType.Jsonb) { Value = csJson });
            cmd.Parameters.Add(new NpgsqlParameter("@Exp", NpgsqlDbType.Jsonb) { Value = expJson });
            cmd.Parameters.AddWithValue("@Replace", (object?)req.ReplaceReturnId ?? DBNull.Value);
            cmd.Parameters.Add(new NpgsqlParameter("@Orders", NpgsqlDbType.Jsonb) { Value = (object?)ordersJson ?? DBNull.Value });
            try
            {
                var id = Convert.ToInt32(await cmd.ExecuteScalarAsync());
                await tx.CommitAsync();
                return id;
            }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        public async Task ApproveReconcileAsync(string farmId, int id, string? approvedBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT spgenericdriverreturn_approvereconcile(p_farmid => @F::text, p_id => @Id::int, p_approvedby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@By", (object?)approvedBy ?? DBNull.Value);
            try { await cmd.ExecuteNonQueryAsync(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        public async Task CancelAsync(string farmId, int id, string? cancelledBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT spgenericdriverreturn_cancel(p_farmid => @F::text, p_id => @Id::int, p_cancelledby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@By", (object?)cancelledBy ?? DBNull.Value);
            try { await cmd.ExecuteNonQueryAsync(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        public async Task ReverseAsync(string farmId, int id, string? reversedBy, string? reason)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT spgenericdriverreturn_reverse(p_farmid => @F::text, p_id => @Id::int, p_reversedby => @By::text, p_reason => @Reason::text)", c);
            cmd.Parameters.AddWithValue("@Reason", (object?)reason ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@By", (object?)reversedBy ?? DBNull.Value);
            try { await cmd.ExecuteNonQueryAsync(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        private static GenericDeliveryExpenseModel ReadExpense(NpgsqlDataReader r) => new()
        {
            GenericDeliveryExpenseId = r.GetInt32(r.GetOrdinal("genericdeliveryexpenseid")),
            GenericDriverReturnId = r.IsDBNull(r.GetOrdinal("genericdriverreturnid")) ? null : r.GetInt32(r.GetOrdinal("genericdriverreturnid")),
            GenericVehicleLoadingId = r.IsDBNull(r.GetOrdinal("genericvehicleloadingid")) ? null : r.GetInt32(r.GetOrdinal("genericvehicleloadingid")),
            ExpenseCategory = r.GetString(r.GetOrdinal("expensecategory")),
            Amount = r.GetDecimal(r.GetOrdinal("amount")),
            Description = r.IsDBNull(r.GetOrdinal("description")) ? null : r.GetString(r.GetOrdinal("description")),
            IsApproved = r.GetBoolean(r.GetOrdinal("isapproved")),
            Notes = r.IsDBNull(r.GetOrdinal("notes")) ? null : r.GetString(r.GetOrdinal("notes")),
            CreatedBy = r.IsDBNull(r.GetOrdinal("createdby")) ? null : r.GetString(r.GetOrdinal("createdby")),
            CreatedAt = r.GetDateTime(r.GetOrdinal("createdat")),
            ReturnDate = ODate(r, "returndate"),
            ReturnStatus = OStr(r, "returnstatus"),
            DriverName = OStr(r, "drivername"),
            VehicleName = OStr(r, "vehiclename"),
        };

        // ====================================================================
        // Uncancel / Delete / PostingMode (643)
        // ====================================================================
        public async Task UncancelAsync(string farmId, int id)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT spgenericdriverreturn_uncancel(p_farmid => @F::text, p_id => @Id::int)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            try { await cmd.ExecuteNonQueryAsync(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        public async Task DeleteAsync(string farmId, int id)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT spgenericdriverreturn_delete(p_farmid => @F::text, p_id => @Id::int)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            try { await cmd.ExecuteNonQueryAsync(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        public async Task UpdatePostingModeAsync(string farmId, int id, string mode, int? primaryCustomerId)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT spgenericdriverreturn_updatepostingmode(p_farmid => @F::text, p_id => @Id::int, p_salespostingmode => @M::varchar, p_primarycustomerid => @C::int)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@M", mode);
            cmd.Parameters.AddWithValue("@C", (object?)primaryCustomerId ?? DBNull.Value);
            try { await cmd.ExecuteNonQueryAsync(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        // ====================================================================
        // Shortages (638)
        // ====================================================================
        public async Task<List<GenericDriverShortageModel>> GetShortagesAsync(string farmId, string? status)
        {
            var list = new List<GenericDriverShortageModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenericdrivershortage_getall(p_farmid => @F::text, p_status => @S::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@S", (object?)status ?? DBNull.Value);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(new GenericDriverShortageModel
            {
                GenericDriverShortageId = r.GetInt32(r.GetOrdinal("genericdrivershortageId")),
                FarmId = r.GetString(r.GetOrdinal("farmid")),
                GenericDriverId = r.IsDBNull(r.GetOrdinal("genericdriverid")) ? null : r.GetInt32(r.GetOrdinal("genericdriverid")),
                DriverName = r.IsDBNull(r.GetOrdinal("drivername")) ? null : r.GetString(r.GetOrdinal("drivername")),
                GenericVehicleLoadingId = r.IsDBNull(r.GetOrdinal("genericvehicleloadingid")) ? null : r.GetInt32(r.GetOrdinal("genericvehicleloadingid")),
                GenericDriverReturnId = r.IsDBNull(r.GetOrdinal("genericdriverreturnid")) ? null : r.GetInt32(r.GetOrdinal("genericdriverreturnid")),
                ShortageDate = r.GetDateTime(r.GetOrdinal("shortagedate")),
                ExpectedAmount = r.GetDecimal(r.GetOrdinal("expectedamount")),
                ActualAmount = r.GetDecimal(r.GetOrdinal("actualamount")),
                ShortageAmount = r.GetDecimal(r.GetOrdinal("shortageamount")),
                Status = r.GetString(r.GetOrdinal("status")),
                Reason = r.IsDBNull(r.GetOrdinal("reason")) ? null : r.GetString(r.GetOrdinal("reason")),
                ResolvedBy = r.IsDBNull(r.GetOrdinal("resolvedby")) ? null : r.GetString(r.GetOrdinal("resolvedby")),
                ResolvedAt = r.IsDBNull(r.GetOrdinal("resolvedat")) ? null : r.GetDateTime(r.GetOrdinal("resolvedat")),
                Notes = r.IsDBNull(r.GetOrdinal("notes")) ? null : r.GetString(r.GetOrdinal("notes")),
                CreatedBy = r.IsDBNull(r.GetOrdinal("createdby")) ? null : r.GetString(r.GetOrdinal("createdby")),
                CreatedAt = r.GetDateTime(r.GetOrdinal("createdat")),
            });
            return list;
        }

        public async Task ResolveShortageAsync(string farmId, int id, string status, string? reason, string? resolvedBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT spgenericdrivershortage_resolve(p_farmid => @F::text, p_id => @Id::int, p_status => @S::varchar, p_reason => @R::varchar, p_resolvedby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@S", status);
            cmd.Parameters.AddWithValue("@R", (object?)reason ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)resolvedBy ?? DBNull.Value);
            await cmd.ExecuteNonQueryAsync();
        }

        // ====================================================================
        // Reports (639)
        // ====================================================================
        private async Task<string> JsonReportAsync(string sql, params (string name, object? value)[] parms)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(sql, c);
            foreach (var (name, value) in parms)
                cmd.Parameters.AddWithValue(name, value ?? DBNull.Value);
            await using var r = await cmd.ExecuteReaderAsync();
            var rows = new System.Text.StringBuilder("[");
            var first = true;
            while (await r.ReadAsync())
            {
                if (!first) rows.Append(','); first = false;
                rows.Append('{');
                for (int i = 0; i < r.FieldCount; i++)
                {
                    if (i > 0) rows.Append(',');
                    rows.Append('"').Append(r.GetName(i)).Append("\":");
                    if (r.IsDBNull(i)) rows.Append("null");
                    else if (r.GetFieldType(i) == typeof(bool)) rows.Append(r.GetBoolean(i) ? "true" : "false");
                    else if (r.GetFieldType(i) == typeof(decimal) || r.GetFieldType(i) == typeof(int) || r.GetFieldType(i) == typeof(long))
                        rows.Append(r.GetValue(i));
                    else rows.Append('"').Append(r.GetValue(i)?.ToString()?.Replace("\"", "\\\"") ?? "").Append('"');
                }
                rows.Append('}');
            }
            rows.Append(']');
            return rows.ToString();
        }

        public Task<string> DeliveryRunReportAsync(string farmId, DateTime? from, DateTime? to)
            => JsonReportAsync("SELECT * FROM fngeneric_deliveryrun_report(p_farmid => @F::text, p_fromdate => @A::date, p_todate => @B::date)", ("@F", farmId), ("@A", from), ("@B", to));

        public Task<string> DriverAccountabilityReportAsync(string farmId, DateTime? from, DateTime? to)
            => JsonReportAsync("SELECT * FROM fngeneric_driver_accountability(p_farmid => @F::text, p_fromdate => @A::date, p_todate => @B::date)", ("@F", farmId), ("@A", from), ("@B", to));

        public Task<string> DriverCollectionReportAsync(string farmId, DateTime? from, DateTime? to)
            => JsonReportAsync("SELECT * FROM fngeneric_driver_collection(p_farmid => @F::text, p_fromdate => @A::date, p_todate => @B::date)", ("@F", farmId), ("@A", from), ("@B", to));

        public Task<string> VehicleUsageReportAsync(string farmId, DateTime? from, DateTime? to)
            => JsonReportAsync("SELECT * FROM fngeneric_vehicle_usage(p_farmid => @F::text, p_fromdate => @A::date, p_todate => @B::date)", ("@F", farmId), ("@A", from), ("@B", to));

        private static DateTime? ODate(NpgsqlDataReader r, string n) { try { var o = r.GetOrdinal(n); return r.IsDBNull(o) ? null : r.GetDateTime(o); } catch { return null; } }
        private static int? OIntR(NpgsqlDataReader r, string n) { try { var o = r.GetOrdinal(n); return r.IsDBNull(o) ? null : r.GetInt32(o); } catch { return null; } }
        private static decimal ODecR(NpgsqlDataReader r, string n, decimal dflt = 0) { try { var o = r.GetOrdinal(n); return r.IsDBNull(o) ? dflt : r.GetDecimal(o); } catch { return dflt; } }
        private static string? OStr(NpgsqlDataReader r, string n) { try { var o = r.GetOrdinal(n); return r.IsDBNull(o) ? null : r.GetString(o); } catch { return null; } }
    }
}
