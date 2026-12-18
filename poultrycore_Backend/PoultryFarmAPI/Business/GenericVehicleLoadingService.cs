// Generic Vehicle + Vehicle Loading Service (migration 636).
using Npgsql;
using NpgsqlTypes;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericVehicleService
    {
        Task<List<GenericVehicleModel>> ListAsync(string farmId);
        Task<int> UpsertAsync(string farmId, GenericVehicleInput m, string? createdBy);
    }

    public interface IGenericVehicleLoadingService
    {
        Task<List<GenericVehicleLoadingModel>> GetAllAsync(string farmId, string? status, DateTime? from, DateTime? to);
        Task<GenericVehicleLoadingModel?> GetByIdAsync(string farmId, int id);
        Task<List<GenericVehicleLoadingItemModel>> GetItemsAsync(string farmId, int id);
        Task<int> CreateAsync(string farmId, GenericVehicleLoadingCreateRequest req, string? createdBy);
        Task ApproveAsync(string farmId, int id, string? approvedBy);
        Task VoidAsync(string farmId, int id, string? voidedBy);
        Task ReloadAsync(string farmId, int id, GenericVehicleLoadingReloadRequest req, string? by);
        Task<int> CreateWithOrdersAsync(string farmId, GenericVehicleLoadingCreateWithOrdersRequest req, string? createdBy);
    }

    public class GenericVehicleService : IGenericVehicleService
    {
        private readonly string _cs;
        public GenericVehicleService(string cs) => _cs = cs;

        public async Task<List<GenericVehicleModel>> ListAsync(string farmId)
        {
            var list = new List<GenericVehicleModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenericvehicle_list(p_farmid => @F::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(new GenericVehicleModel
            {
                GenericVehicleId = r.GetInt32(r.GetOrdinal("genericvehicleid")),
                FarmId = r.GetString(r.GetOrdinal("farmid")),
                VehicleName = r.GetString(r.GetOrdinal("vehiclename")),
                VehicleType = r.IsDBNull(r.GetOrdinal("vehicletype")) ? "Truck" : r.GetString(r.GetOrdinal("vehicletype")),
                RegistrationNumber = r.IsDBNull(r.GetOrdinal("registrationnumber")) ? null : r.GetString(r.GetOrdinal("registrationnumber")),
                CapacityUnits = r.IsDBNull(r.GetOrdinal("capacityunits")) ? null : r.GetDecimal(r.GetOrdinal("capacityunits")),
                CapacityDescription = r.IsDBNull(r.GetOrdinal("capacitydescription")) ? null : r.GetString(r.GetOrdinal("capacitydescription")),
                FuelType = r.IsDBNull(r.GetOrdinal("fueltype")) ? null : r.GetString(r.GetOrdinal("fueltype")),
                DefaultDriverId = r.IsDBNull(r.GetOrdinal("defaultdriverid")) ? null : r.GetInt32(r.GetOrdinal("defaultdriverid")),
                DefaultDriverName = r.IsDBNull(r.GetOrdinal("defaultdrivername")) ? null : r.GetString(r.GetOrdinal("defaultdrivername")),
                Status = r.GetString(r.GetOrdinal("status")),
                Notes = r.IsDBNull(r.GetOrdinal("notes")) ? null : r.GetString(r.GetOrdinal("notes")),
                CreatedAt = r.GetDateTime(r.GetOrdinal("createdat")),
            });
            return list;
        }

        public async Task<int> UpsertAsync(string farmId, GenericVehicleInput m, string? createdBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenericvehicle_upsert(p_farmid => @F::text, p_id => @Id::int, p_vehiclename => @N::varchar, " +
                "p_vehicletype => @T::varchar, p_registrationnumber => @Reg::varchar, p_capacityunits => @Cap::decimal, " +
                "p_capacitydescription => @CapD::varchar, p_fueltype => @Fuel::varchar, p_defaultdriverid => @Drv::int, " +
                "p_status => @S::varchar, p_notes => @No::varchar, p_createdby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", DBNull.Value);
            cmd.Parameters.AddWithValue("@N", m.VehicleName);
            cmd.Parameters.AddWithValue("@T", m.VehicleType ?? "Truck");
            cmd.Parameters.AddWithValue("@Reg", (object?)m.RegistrationNumber ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Cap", (object?)m.CapacityUnits ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@CapD", (object?)m.CapacityDescription ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Fuel", (object?)m.FuelType ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Drv", (object?)m.DefaultDriverId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@S", m.Status ?? "Active");
            cmd.Parameters.AddWithValue("@No", (object?)m.Notes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)createdBy ?? DBNull.Value);
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }
    }

    public class GenericVehicleLoadingService : IGenericVehicleLoadingService
    {
        private readonly string _cs;
        public GenericVehicleLoadingService(string cs) => _cs = cs;

        public async Task<List<GenericVehicleLoadingModel>> GetAllAsync(string farmId, string? status, DateTime? from, DateTime? to)
        {
            var list = new List<GenericVehicleLoadingModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenericvehicleloading_getall(p_farmid => @F::text, p_status => @S::text, p_fromdate => @From::date, p_todate => @To::date)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@S", (object?)status ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@From", (object?)from ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@To", (object?)to ?? DBNull.Value);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(ReadLoading(r));
            return list;
        }

        public async Task<GenericVehicleLoadingModel?> GetByIdAsync(string farmId, int id)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenericvehicleloading_getbyid(p_farmid => @F::text, p_id => @Id::int)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            await using var r = await cmd.ExecuteReaderAsync();
            if (!await r.ReadAsync()) return null;
            var loading = ReadLoading(r);
            await r.CloseAsync();
            loading.Items = await GetItemsAsync(farmId, id);
            return loading;
        }

        public async Task<List<GenericVehicleLoadingItemModel>> GetItemsAsync(string farmId, int id)
        {
            var list = new List<GenericVehicleLoadingItemModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenericvehicleloading_getitems(p_farmid => @F::text, p_id => @Id::int)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(new GenericVehicleLoadingItemModel
            {
                GenericVehicleLoadingItemId = r.GetInt32(r.GetOrdinal("genericvehicleloadingitemid")),
                GenericVehicleLoadingId = r.GetInt32(r.GetOrdinal("genericvehicleloadingid")),
                FarmId = r.GetString(r.GetOrdinal("farmid")),
                GenericProductId = r.GetInt32(r.GetOrdinal("genericproductid")),
                ProductName = r.IsDBNull(r.GetOrdinal("productname")) ? null : r.GetString(r.GetOrdinal("productname")),
                QuantityLoaded = r.GetDecimal(r.GetOrdinal("quantityloaded")),
                Unit = r.IsDBNull(r.GetOrdinal("unit")) ? null : r.GetString(r.GetOrdinal("unit")),
                UnitPrice = r.GetDecimal(r.GetOrdinal("unitprice")),
                ExpectedAmount = r.GetDecimal(r.GetOrdinal("expectedamount")),
                Notes = r.IsDBNull(r.GetOrdinal("notes")) ? null : r.GetString(r.GetOrdinal("notes")),
                GenericProjectId = OInt(r, "genericprojectid"),
                ProjectName = OStr(r, "projectname"),
                LoadPurpose = OStr(r, "loadpurpose") ?? "Direct",
                GenericDeliveryAssignmentItemId = OInt(r, "genericdeliveryassignmentitemid"),
            });
            return list;
        }

        public async Task<int> CreateWithOrdersAsync(string farmId, GenericVehicleLoadingCreateWithOrdersRequest req, string? createdBy)
        {
            var itemsJson = System.Text.Json.JsonSerializer.Serialize((req.Items ?? new()).Select(i => new
            {
                genericProductId = i.GenericProductId,
                productName = i.ProductName,
                quantityLoaded = i.QuantityLoaded,
                unit = i.Unit,
                unitPrice = i.UnitPrice,
                notes = i.Notes,
                genericProjectId = i.GenericProjectId,
            }));
            var ordersJson = System.Text.Json.JsonSerializer.Serialize((req.Orders ?? new()).Select(o => new
            {
                genericCustomerOrderId = o.GenericCustomerOrderId,
                items = o.Items == null || o.Items.Count == 0 ? null : o.Items.Select(i => new
                {
                    genericCustomerOrderItemId = i.GenericCustomerOrderItemId,
                    quantity = i.Quantity,
                }),
            }));
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenericvehicleloading_createwithorders(p_farmid => @F::text, p_loaddate => @D::timestamp, " +
                "p_genericvehicleid => @V::int, p_genericdriverid => @Dr::int, p_genericrouteid => @R::int, " +
                "p_driverassistantname => @DA::varchar, p_openingcash => @OC::numeric, p_notes => @N::varchar, " +
                "p_createdby => @By::text, p_deliverytype => @T::varchar, p_items => @Items::jsonb, " +
                "p_orders => @Orders::jsonb, p_approve => @Ap::boolean)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.Add(new NpgsqlParameter("@D", NpgsqlDbType.Timestamp) { Value = (object?)req.LoadDate ?? DBNull.Value });
            cmd.Parameters.AddWithValue("@V", (object?)req.GenericVehicleId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Dr", (object?)req.GenericDriverId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@R", (object?)req.GenericRouteId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@DA", (object?)req.DriverAssistantName ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@OC", req.OpeningCashWithDriver);
            cmd.Parameters.AddWithValue("@N", (object?)req.Notes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)createdBy ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@T", string.IsNullOrWhiteSpace(req.DeliveryType) ? "DirectSales" : req.DeliveryType);
            cmd.Parameters.Add(new NpgsqlParameter("@Items", NpgsqlDbType.Jsonb) { Value = itemsJson });
            cmd.Parameters.Add(new NpgsqlParameter("@Orders", NpgsqlDbType.Jsonb) { Value = ordersJson });
            cmd.Parameters.AddWithValue("@Ap", req.Approve);
            try { return Convert.ToInt32(await cmd.ExecuteScalarAsync()); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        private static string? OStr(NpgsqlDataReader r, string n) { try { var o = r.GetOrdinal(n); return r.IsDBNull(o) ? null : r.GetString(o); } catch { return null; } }
        private static int? OInt(NpgsqlDataReader r, string n) { try { var o = r.GetOrdinal(n); return r.IsDBNull(o) ? null : r.GetInt32(o); } catch { return null; } }

        public async Task<int> CreateAsync(string farmId, GenericVehicleLoadingCreateRequest req, string? createdBy)
        {
            var itemsJson = System.Text.Json.JsonSerializer.Serialize(req.Items.Select(i => new
            {
                genericProductId = i.GenericProductId,
                productName = i.ProductName,
                quantityLoaded = i.QuantityLoaded,
                unit = i.Unit,
                unitPrice = i.UnitPrice,
                notes = i.Notes,
            }));
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenericvehicleloading_create(p_farmid => @F::text, p_loaddate => @D::timestamp, " +
                "p_genericvehicleid => @V::int, p_genericdriverid => @Dr::int, p_genericrouteid => @R::int, " +
                "p_driverassistantname => @DA::varchar, p_openingcash => @OC::decimal, " +
                "p_notes => @N::varchar, p_createdby => @By::text, p_items => @Items::jsonb)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@D", (object?)req.LoadDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@V", (object?)req.GenericVehicleId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Dr", (object?)req.GenericDriverId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@R", (object?)req.GenericRouteId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@DA", (object?)req.DriverAssistantName ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@OC", req.OpeningCashWithDriver);
            cmd.Parameters.AddWithValue("@N", (object?)req.Notes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)createdBy ?? DBNull.Value);
            cmd.Parameters.Add(new NpgsqlParameter("@Items", NpgsqlDbType.Jsonb) { Value = itemsJson });
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        public async Task ApproveAsync(string farmId, int id, string? approvedBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT spgenericvehicleloading_approve(p_farmid => @F::text, p_id => @Id::int, p_approvedby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@By", (object?)approvedBy ?? DBNull.Value);
            try { await cmd.ExecuteNonQueryAsync(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        public async Task VoidAsync(string farmId, int id, string? voidedBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT spgenericvehicleloading_void(p_farmid => @F::text, p_id => @Id::int, p_voidedby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@By", (object?)voidedBy ?? DBNull.Value);
            try { await cmd.ExecuteNonQueryAsync(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        public async Task ReloadAsync(string farmId, int id, GenericVehicleLoadingReloadRequest req, string? by)
        {
            var itemsJson = req.Items == null || req.Items.Count == 0 ? null : System.Text.Json.JsonSerializer.Serialize(req.Items.Select(i => new
            {
                genericProductId = i.GenericProductId,
                productName = i.ProductName,
                quantityLoaded = i.QuantityLoaded,
                unit = i.Unit,
                unitPrice = i.UnitPrice,
                notes = i.Notes,
                genericProjectId = i.GenericProjectId,
            }));
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenericvehicleloading_reload(p_farmid => @F::text, p_id => @Id::int, p_items => @Items::jsonb, " +
                "p_openingcash => @OC::decimal, p_notes => @N::varchar, p_by => @By::text, " +
                "p_genericdriverid => @Drv::int, p_genericvehicleid => @Veh::int, p_genericrouteid => @Rte::int, " +
                "p_driverassistantname => @Asst::varchar, p_loaddate => @LD::timestamp)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.Add(new NpgsqlParameter("@Items", NpgsqlDbType.Jsonb) { Value = (object?)itemsJson ?? DBNull.Value });
            cmd.Parameters.AddWithValue("@OC", (object?)req.OpeningCashWithDriver ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Drv", (object?)req.GenericDriverId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Veh", (object?)req.GenericVehicleId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Rte", (object?)req.GenericRouteId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Asst", (object?)req.DriverAssistantName ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@LD", (object?)req.LoadDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@N", (object?)req.Notes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)by ?? DBNull.Value);
            try { await cmd.ExecuteNonQueryAsync(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        private static GenericVehicleLoadingModel ReadLoading(NpgsqlDataReader r)
        {
            var m = new GenericVehicleLoadingModel
            {
                GenericVehicleLoadingId = r.GetInt32(r.GetOrdinal("genericvehicleloadingid")),
                FarmId = r.GetString(r.GetOrdinal("farmid")),
                LoadDate = r.GetDateTime(r.GetOrdinal("loaddate")),
                GenericVehicleId = r.IsDBNull(r.GetOrdinal("genericvehicleid")) ? null : r.GetInt32(r.GetOrdinal("genericvehicleid")),
                GenericDriverId = r.IsDBNull(r.GetOrdinal("genericdriverid")) ? null : r.GetInt32(r.GetOrdinal("genericdriverid")),
                GenericRouteId = r.IsDBNull(r.GetOrdinal("genericrouteid")) ? null : r.GetInt32(r.GetOrdinal("genericrouteid")),
                DriverAssistantName = r.IsDBNull(r.GetOrdinal("driverassistantname")) ? null : r.GetString(r.GetOrdinal("driverassistantname")),
                OpeningCashWithDriver = r.GetDecimal(r.GetOrdinal("openingcashwithdriver")),
                TotalExpectedSales = r.GetDecimal(r.GetOrdinal("totalexpectedsales")),
                Status = r.GetString(r.GetOrdinal("status")),
                Notes = r.IsDBNull(r.GetOrdinal("notes")) ? null : r.GetString(r.GetOrdinal("notes")),
                CreatedBy = r.IsDBNull(r.GetOrdinal("createdby")) ? null : r.GetString(r.GetOrdinal("createdby")),
                CreatedAt = r.GetDateTime(r.GetOrdinal("createdat")),
                ApprovedBy = r.IsDBNull(r.GetOrdinal("approvedby")) ? null : r.GetString(r.GetOrdinal("approvedby")),
                ApprovedAt = r.IsDBNull(r.GetOrdinal("approvedat")) ? null : r.GetDateTime(r.GetOrdinal("approvedat")),
                DriverName = r.IsDBNull(r.GetOrdinal("drivername")) ? null : r.GetString(r.GetOrdinal("drivername")),
                VehicleName = r.IsDBNull(r.GetOrdinal("vehiclename")) ? null : r.GetString(r.GetOrdinal("vehiclename")),
                RouteName = r.IsDBNull(r.GetOrdinal("routename")) ? null : r.GetString(r.GetOrdinal("routename")),
                VehicleRegistration = r.IsDBNull(r.GetOrdinal("vehicleregistration")) ? null : r.GetString(r.GetOrdinal("vehicleregistration")),
            };
            try { m.ItemCount = r.GetInt64(r.GetOrdinal("itemcount")); } catch { }
            try { m.TotalQuantityLoaded = r.GetDecimal(r.GetOrdinal("totalquantityloaded")); } catch { }
            return m;
        }
    }
}
