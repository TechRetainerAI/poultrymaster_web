using System.Data;
using Npgsql;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericDriverService
    {
        Task<List<GenericDriverModel>> ListAsync(string farmId);
        Task<List<GenericDriverModel>> ListForFarmAsync(string farmId);
        Task<int> CreateAsync(GenericDriverInput r);
        Task UpdateAsync(int id, GenericDriverInput r);
        Task DeleteAsync(int id, string farmId);
        Task<GenericDriverModel?> UpsertForEmployeeAsync(GenericDriverFromEmployeeRequest req);
        Task<List<string>> GetJobRolesAsync(string employeeUserId, string farmId);
        Task SetJobRolesAsync(string employeeUserId, string farmId, string? rolesCsv);
    }

    public interface IGenericRouteService
    {
        Task<List<GenericRouteModel>> ListAsync(string farmId);
        Task<int> CreateAsync(GenericRouteInput r);
        Task UpdateAsync(int id, GenericRouteInput r);
        Task DeleteAsync(int id, string farmId);
    }

    public interface IGenericDeliveryService
    {
        Task<List<GenericDeliveryModel>> GetAllAsync(string farmId, string? status, DateTime? fromDate, DateTime? toDate);
        Task<int> LoadAsync(GenericDeliveryLoadRequest r);
        Task ReconcileAsync(int id, GenericDeliveryReconcileRequest r);
        Task ReverseAsync(int id, string farmId);
        Task CancelAsync(int id, string farmId);
        Task DispatchAsync(int id, string farmId);
        Task MarkDeliveredAsync(int id, string farmId);
        Task<List<GenericDriverReportRow>> DriverReportAsync(string farmId, DateTime? fromDate, DateTime? toDate, string? driverName);
        Task<List<GenericProductDeliveryRow>> ProductReportAsync(string farmId, DateTime? fromDate, DateTime? toDate);
        Task<List<GenericRouteReportRow>> RouteReportAsync(string farmId, DateTime? fromDate, DateTime? toDate);
    }

    public class GenericDeliveryService : IGenericDeliveryService
    {
        private readonly string _cs; public GenericDeliveryService(string cs) => _cs = cs;

        public async Task<List<GenericDeliveryModel>> GetAllAsync(string farmId, string? status, DateTime? fromDate, DateTime? toDate)
        {
            var list = new List<GenericDeliveryModel>();
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericdelivery_getall(p_farmid => @FarmId::text, p_status => @Status::text, p_fromdate => @FromDate::date, p_todate => @ToDate::date)", c);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Status", (object?)status ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@FromDate", (object?)fromDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@ToDate", (object?)toDate ?? DBNull.Value);
            await c.OpenAsync();
            using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(new GenericDeliveryModel
            {
                GenericDeliveryId = r.Int("GenericDeliveryId"),
                FarmId = r.Str("FarmId"),
                DeliveryDate = r.Date("DeliveryDate"),
                DriverName = r.StrN("DriverName"),
                VehicleName = r.StrN("VehicleName"),
                Route = r.StrN("Route"),
                GenericProductId = r.Int("GenericProductId"),
                ProductName = r.StrN("ProductName"),
                QuantityLoaded = r.Dec("QuantityLoaded"),
                Unit = r.StrN("Unit"),
                UnitPrice = r.Dec("UnitPrice"),
                QuantitySold = r.Dec("QuantitySold"),
                QuantityReturned = r.Dec("QuantityReturned"),
                QuantityDamaged = r.Dec("QuantityDamaged"),
                QuantityShort = r.Dec("QuantityShort"),
                CashCollected = r.Dec("CashCollected"),
                CreditSales = r.Dec("CreditSales"),
                DeliveryExpenses = r.Dec("DeliveryExpenses"),
                TotalSales = r.Dec("TotalSales"),
                CustomerName = r.StrN("CustomerName"),
                Destination = r.StrN("Destination"),
                TransportMode = r.StrN("TransportMode"),
                Status = r.Str("Status"),
                Notes = r.StrN("Notes"),
                CreatedAt = r.Date("CreatedAt"),
                ReconciledAt = r.DateN("ReconciledAt"),
                DeliveredAt = r.DateN("DeliveredAt"),
                DeliveredBy = r.StrN("DeliveredBy"),
            });
            return list;
        }

        public async Task<int> LoadAsync(GenericDeliveryLoadRequest m)
        {
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericdelivery_load(" +
                "p_farmid => @FarmId::text, p_deliverydate => @DeliveryDate::timestamp, " +
                "p_drivername => @DriverName::text, p_vehiclename => @VehicleName::text, " +
                "p_route => @Route::text, p_genericproductid => @GenericProductId::int, " +
                "p_quantityloaded => @QuantityLoaded::numeric, p_unit => @Unit::text, " +
                "p_unitprice => @UnitPrice::numeric, p_notes => @Notes::text, " +
                "p_createdby => @CreatedBy::text, p_customername => @CustomerName::text, " +
                "p_destination => @Destination::text, p_transportmode => @TransportMode::text)", c);
            cmd.Parameters.AddWithValue("@FarmId", m.FarmId);
            cmd.Parameters.AddWithValue("@DeliveryDate", (object?)m.DeliveryDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@DriverName", (object?)m.DriverName ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@VehicleName", (object?)m.VehicleName ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Route", (object?)m.Route ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@GenericProductId", m.GenericProductId);
            cmd.Parameters.AddWithValue("@QuantityLoaded", m.QuantityLoaded);
            cmd.Parameters.AddWithValue("@Unit", (object?)m.Unit ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@UnitPrice", m.UnitPrice);
            cmd.Parameters.AddWithValue("@Notes", (object?)m.Notes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@CreatedBy", (object?)m.CreatedBy ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@CustomerName", (object?)m.CustomerName ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Destination", (object?)m.Destination ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@TransportMode", (object?)m.TransportMode ?? "Car");
            await c.OpenAsync();
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        public async Task ReconcileAsync(int id, GenericDeliveryReconcileRequest m)
        {
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericdelivery_reconcile(" +
                "p_genericdeliveryid => @Id::int, p_farmid => @FarmId::text, " +
                "p_quantitysold => @QuantitySold::numeric, p_quantityreturned => @QuantityReturned::numeric, " +
                "p_quantitydamaged => @QuantityDamaged::numeric, p_quantityshort => @QuantityShort::numeric, " +
                "p_cashcollected => @CashCollected::numeric, p_creditsales => @CreditSales::numeric, " +
                "p_deliveryexpenses => @DeliveryExpenses::numeric, p_reconciledby => @ReconciledBy::text)", c);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@FarmId", m.FarmId);
            cmd.Parameters.AddWithValue("@QuantitySold", m.QuantitySold);
            cmd.Parameters.AddWithValue("@QuantityReturned", m.QuantityReturned);
            cmd.Parameters.AddWithValue("@QuantityDamaged", m.QuantityDamaged);
            cmd.Parameters.AddWithValue("@QuantityShort", m.QuantityShort);
            cmd.Parameters.AddWithValue("@CashCollected", m.CashCollected);
            cmd.Parameters.AddWithValue("@CreditSales", m.CreditSales);
            cmd.Parameters.AddWithValue("@DeliveryExpenses", m.DeliveryExpenses);
            cmd.Parameters.AddWithValue("@ReconciledBy", (object?)m.ReconciledBy ?? DBNull.Value);
            await c.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task ReverseAsync(int id, string farmId)
        {
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericdelivery_reverse(p_genericdeliveryid => @Id::int, p_farmid => @FarmId::text)", c);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            await c.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task CancelAsync(int id, string farmId)
        {
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericdelivery_cancel(p_genericdeliveryid => @Id::int, p_farmid => @FarmId::text)", c);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            await c.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task DispatchAsync(int id, string farmId)
        {
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericdelivery_dispatch(p_genericdeliveryid => @Id::int, p_farmid => @FarmId::text)", c);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            await c.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task MarkDeliveredAsync(int id, string farmId)
        {
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericdelivery_markdelivered(p_genericdeliveryid => @Id::int, p_farmid => @FarmId::text, p_deliveredby => @By::text)", c);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@By", DBNull.Value);
            await c.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task<List<GenericDriverReportRow>> DriverReportAsync(string farmId, DateTime? fromDate, DateTime? toDate, string? driverName)
        {
            var list = new List<GenericDriverReportRow>();
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericdelivery_driver_report(p_farmid=>@FarmId::text, p_fromdate=>@From::date, p_todate=>@To::date, p_drivername=>@Driver::text)", c);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@From", (object?)fromDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@To", (object?)toDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Driver", (object?)driverName ?? DBNull.Value);
            await c.OpenAsync(); using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(new GenericDriverReportRow
            {
                DriverName = r.Str("DriverName"), TransportMode = r.StrN("TransportMode"),
                TotalDeliveries = r.GetInt64(r.GetOrdinal("TotalDeliveries")),
                TotalLoaded = r.Dec("TotalLoaded"), TotalSold = r.Dec("TotalSold"),
                TotalReturned = r.Dec("TotalReturned"), TotalDamaged = r.Dec("TotalDamaged"),
                TotalShort = r.Dec("TotalShort"), TotalSales = r.Dec("TotalSales"),
                TotalCashCollected = r.Dec("TotalCashCollected"), TotalCreditSales = r.Dec("TotalCreditSales"),
                TotalExpenses = r.Dec("TotalExpenses"), DeliveryRate = r.Dec("DeliveryRate"),
                LoadedDeliveries = r.GetInt64(r.GetOrdinal("LoadedDeliveries")),
                InTransitDeliveries = r.GetInt64(r.GetOrdinal("InTransitDeliveries")),
                DeliveredDeliveries = r.GetInt64(r.GetOrdinal("DeliveredDeliveries")),
                ReconciledDeliveries = r.GetInt64(r.GetOrdinal("ReconciledDeliveries")),
                CancelledDeliveries = r.GetInt64(r.GetOrdinal("CancelledDeliveries")),
            });
            return list;
        }

        public async Task<List<GenericProductDeliveryRow>> ProductReportAsync(string farmId, DateTime? fromDate, DateTime? toDate)
        {
            var list = new List<GenericProductDeliveryRow>();
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericdelivery_product_report(p_farmid=>@FarmId::text, p_fromdate=>@From::date, p_todate=>@To::date)", c);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@From", (object?)fromDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@To", (object?)toDate ?? DBNull.Value);
            await c.OpenAsync(); using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(new GenericProductDeliveryRow
            {
                ProductName = r.Str("ProductName"), TotalDeliveries = r.GetInt64(r.GetOrdinal("TotalDeliveries")),
                TotalLoaded = r.Dec("TotalLoaded"), TotalSold = r.Dec("TotalSold"),
                TotalReturned = r.Dec("TotalReturned"), TotalDamaged = r.Dec("TotalDamaged"),
                TotalShort = r.Dec("TotalShort"), TotalSales = r.Dec("TotalSales"),
                SellThroughRate = r.Dec("SellThroughRate"),
            });
            return list;
        }

        public async Task<List<GenericRouteReportRow>> RouteReportAsync(string farmId, DateTime? fromDate, DateTime? toDate)
        {
            var list = new List<GenericRouteReportRow>();
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericdelivery_route_report(p_farmid=>@FarmId::text, p_fromdate=>@From::date, p_todate=>@To::date)", c);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@From", (object?)fromDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@To", (object?)toDate ?? DBNull.Value);
            await c.OpenAsync(); using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(new GenericRouteReportRow
            {
                Route = r.Str("Route"), TotalDeliveries = r.GetInt64(r.GetOrdinal("TotalDeliveries")),
                TotalLoaded = r.Dec("TotalLoaded"), TotalSold = r.Dec("TotalSold"),
                TotalSales = r.Dec("TotalSales"), TotalExpenses = r.Dec("TotalExpenses"),
                NetRevenue = r.Dec("NetRevenue"),
            });
            return list;
        }
    }

    public class GenericDriverService : IGenericDriverService
    {
        private readonly string _cs; public GenericDriverService(string cs) => _cs = cs;

        public async Task<List<GenericDriverModel>> ListAsync(string farmId)
        {
            var list = new List<GenericDriverModel>();
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand("SELECT * FROM spgenericdriver_list(@F::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            await c.OpenAsync(); using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(new GenericDriverModel
            {
                GenericDriverId = r.Int("GenericDriverId"), FarmId = r.Str("FarmId"),
                DriverName = r.Str("DriverName"), PhoneNumber = r.StrN("PhoneNumber"),
                LicenseNumber = r.StrN("LicenseNumber"), VehicleName = r.StrN("VehicleName"),
                VehicleRegistration = r.StrN("VehicleRegistration"),
                TransportMode = r.StrN("TransportMode"),
                IsActive = r.GetBoolean(r.GetOrdinal("IsActive")),
                Notes = r.StrN("Notes"), CreatedAt = r.Date("CreatedAt"),
            });
            return list;
        }

        public async Task<int> CreateAsync(GenericDriverInput m)
        {
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericdriver_create(p_farmid=>@F::text, p_drivername=>@N::text, p_phonenumber=>@P::text, " +
                "p_licensenumber=>@L::text, p_vehiclename=>@V::text, p_vehicleregistration=>@VR::text, p_transportmode=>@TM::text, p_notes=>@No::text, p_createdby=>@C::text)", c);
            cmd.Parameters.AddWithValue("@F", m.FarmId);
            cmd.Parameters.AddWithValue("@N", m.DriverName);
            cmd.Parameters.AddWithValue("@P", (object?)m.PhoneNumber ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@L", (object?)m.LicenseNumber ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@V", (object?)m.VehicleName ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@VR", (object?)m.VehicleRegistration ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@TM", (object?)m.TransportMode ?? "Car");
            cmd.Parameters.AddWithValue("@No", (object?)m.Notes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@C", (object?)m.CreatedBy ?? DBNull.Value);
            await c.OpenAsync(); return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        public async Task UpdateAsync(int id, GenericDriverInput m)
        {
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericdriver_update(p_id=>@I::int, p_farmid=>@F::text, p_drivername=>@N::text, p_phonenumber=>@P::text, " +
                "p_licensenumber=>@L::text, p_vehiclename=>@V::text, p_vehicleregistration=>@VR::text, p_transportmode=>@TM::text, p_isactive=>@A::boolean, p_notes=>@No::text)", c);
            cmd.Parameters.AddWithValue("@I", id); cmd.Parameters.AddWithValue("@F", m.FarmId);
            cmd.Parameters.AddWithValue("@N", m.DriverName);
            cmd.Parameters.AddWithValue("@P", (object?)m.PhoneNumber ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@L", (object?)m.LicenseNumber ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@V", (object?)m.VehicleName ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@VR", (object?)m.VehicleRegistration ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@TM", (object?)m.TransportMode ?? "Car");
            cmd.Parameters.AddWithValue("@A", m.IsActive);
            cmd.Parameters.AddWithValue("@No", (object?)m.Notes ?? DBNull.Value);
            await c.OpenAsync(); await cmd.ExecuteNonQueryAsync();
        }

        public async Task DeleteAsync(int id, string farmId)
        {
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand("SELECT * FROM spgenericdriver_delete(@I::int, @F::text)", c);
            cmd.Parameters.AddWithValue("@I", id); cmd.Parameters.AddWithValue("@F", farmId);
            await c.OpenAsync(); await cmd.ExecuteNonQueryAsync();
        }

        // ====================================================================
        // Employee-Driver linking (643)
        // ====================================================================
        public async Task<List<GenericDriverModel>> ListForFarmAsync(string farmId)
        {
            var list = new List<GenericDriverModel>();
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand("SELECT * FROM spgenericdriver_listforfarm(@F::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            await c.OpenAsync(); using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(new GenericDriverModel
            {
                GenericDriverId = r.Int("GenericDriverId"), FarmId = r.Str("FarmId"),
                DriverName = r.Str("DriverName"), PhoneNumber = r.StrN("PhoneNumber"),
                LicenseNumber = r.StrN("LicenseNumber"),
                TransportMode = r.StrN("TransportMode"),
                IsActive = r.GetBoolean(r.GetOrdinal("IsActive")),
                Notes = r.StrN("Notes"), CreatedAt = r.Date("CreatedAt"),
            });
            return list;
        }

        public async Task<GenericDriverModel?> UpsertForEmployeeAsync(GenericDriverFromEmployeeRequest req)
        {
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericdriver_upsertforemployee(" +
                "p_farmid => @F::text, p_employeeuserid => @E::text, p_role => @R::varchar, " +
                "p_licensenumber => @L::varchar, p_defaultvehicleid => @V::int, p_defaultrouteid => @Rt::int, " +
                "p_basepay => @BP::decimal, p_commissionrate => @CR::decimal, p_commissionbasis => @CB::varchar, p_notes => @N::varchar)", c);
            cmd.Parameters.AddWithValue("@F", req.FarmId);
            cmd.Parameters.AddWithValue("@E", req.EmployeeUserId);
            cmd.Parameters.AddWithValue("@R", req.Role ?? "Driver");
            cmd.Parameters.AddWithValue("@L", (object?)req.LicenseNumber ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@V", (object?)req.DefaultVehicleId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Rt", (object?)req.DefaultRouteId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@BP", (object?)req.BasePay ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@CR", (object?)req.CommissionRate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@CB", (object?)req.CommissionBasis ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@N", (object?)req.Notes ?? DBNull.Value);
            await c.OpenAsync();
            using var r = await cmd.ExecuteReaderAsync();
            if (await r.ReadAsync()) return new GenericDriverModel
            {
                GenericDriverId = r.Int("GenericDriverId"), FarmId = r.Str("FarmId"),
                DriverName = r.Str("DriverName"), PhoneNumber = r.StrN("PhoneNumber"),
                LicenseNumber = r.StrN("LicenseNumber"),
                IsActive = r.GetBoolean(r.GetOrdinal("IsActive")),
                Notes = r.StrN("Notes"),
            };
            return null;
        }

        public async Task<List<string>> GetJobRolesAsync(string employeeUserId, string farmId)
        {
            var list = new List<string>();
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand("SELECT * FROM spgenericdriver_getjobroles(@E::text, @F::text)", c);
            cmd.Parameters.AddWithValue("@E", employeeUserId);
            cmd.Parameters.AddWithValue("@F", farmId);
            await c.OpenAsync(); using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(r.GetString(0));
            return list;
        }

        public async Task SetJobRolesAsync(string employeeUserId, string farmId, string? rolesCsv)
        {
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand("SELECT spgenericdriver_setjobroles(@E::text, @F::text, @R::text)", c);
            cmd.Parameters.AddWithValue("@E", employeeUserId);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@R", (object?)rolesCsv ?? DBNull.Value);
            await c.OpenAsync(); await cmd.ExecuteNonQueryAsync();
        }
    }

    public class GenericRouteService : IGenericRouteService
    {
        private readonly string _cs; public GenericRouteService(string cs) => _cs = cs;

        public async Task<List<GenericRouteModel>> ListAsync(string farmId)
        {
            var list = new List<GenericRouteModel>();
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand("SELECT * FROM spgenericroute_list(@F::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            await c.OpenAsync(); using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(new GenericRouteModel
            {
                GenericRouteId = r.Int("GenericRouteId"), FarmId = r.Str("FarmId"),
                RouteName = r.Str("RouteName"), Description = r.StrN("Description"),
                StartPoint = r.StrN("StartPoint"), EndPoint = r.StrN("EndPoint"),
                EstimatedTime = r.StrN("EstimatedTime"),
                IsActive = r.GetBoolean(r.GetOrdinal("IsActive")),
                Notes = r.StrN("Notes"), CreatedAt = r.Date("CreatedAt"),
            });
            return list;
        }

        public async Task<int> CreateAsync(GenericRouteInput m)
        {
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericroute_create(p_farmid=>@F::text, p_routename=>@N::text, p_description=>@D::text, " +
                "p_startpoint=>@S::text, p_endpoint=>@E::text, p_estimatedtime=>@T::text, p_notes=>@No::text, p_createdby=>@C::text)", c);
            cmd.Parameters.AddWithValue("@F", m.FarmId);
            cmd.Parameters.AddWithValue("@N", m.RouteName);
            cmd.Parameters.AddWithValue("@D", (object?)m.Description ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@S", (object?)m.StartPoint ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@E", (object?)m.EndPoint ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@T", (object?)m.EstimatedTime ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@No", (object?)m.Notes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@C", (object?)m.CreatedBy ?? DBNull.Value);
            await c.OpenAsync(); return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        public async Task UpdateAsync(int id, GenericRouteInput m)
        {
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericroute_update(p_id=>@I::int, p_farmid=>@F::text, p_routename=>@N::text, p_description=>@D::text, " +
                "p_startpoint=>@S::text, p_endpoint=>@E::text, p_estimatedtime=>@T::text, p_isactive=>@A::boolean, p_notes=>@No::text)", c);
            cmd.Parameters.AddWithValue("@I", id); cmd.Parameters.AddWithValue("@F", m.FarmId);
            cmd.Parameters.AddWithValue("@N", m.RouteName);
            cmd.Parameters.AddWithValue("@D", (object?)m.Description ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@S", (object?)m.StartPoint ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@E", (object?)m.EndPoint ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@T", (object?)m.EstimatedTime ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@A", m.IsActive);
            cmd.Parameters.AddWithValue("@No", (object?)m.Notes ?? DBNull.Value);
            await c.OpenAsync(); await cmd.ExecuteNonQueryAsync();
        }

        public async Task DeleteAsync(int id, string farmId)
        {
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand("SELECT * FROM spgenericroute_delete(@I::int, @F::text)", c);
            cmd.Parameters.AddWithValue("@I", id); cmd.Parameters.AddWithValue("@F", farmId);
            await c.OpenAsync(); await cmd.ExecuteNonQueryAsync();
        }
    }
}
