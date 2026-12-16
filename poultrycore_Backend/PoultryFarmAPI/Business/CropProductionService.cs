using Npgsql;
using NpgsqlTypes;
using PoultryFarmAPIWeb.Models;
using System.Text.Json;

namespace PoultryFarmAPIWeb.Business
{
    // ================================================================
    // 668: Crop Production & Harvest Management — Service
    // ================================================================

    public interface ICropProductionService
    {
        // Farms
        Task<List<GenericFarmModel>> GetFarmsAsync(string farmId);
        Task<int> SaveFarmAsync(string farmId, int? id, JsonElement data, string? createdBy);
        Task DeleteFarmAsync(string farmId, int id);

        // Fields
        Task<List<GenericFieldModel>> GetFieldsAsync(string farmId);
        Task<int> SaveFieldAsync(string farmId, int? id, JsonElement data, string? createdBy);

        // Production Cycles
        Task<List<GenericProductionCycleModel>> GetCyclesAsync(string farmId, string? status);
        Task<GenericProductionCycleModel?> GetCycleByIdAsync(string farmId, int id);
        Task<int> SaveCycleAsync(string farmId, int? id, JsonElement data, string? createdBy);
        Task UpdateCycleStatusAsync(string farmId, int id, string status, string? updatedBy);

        // Production Costs
        Task<List<GenericProductionCostModel>> GetCostsAsync(string farmId, int cycleId);
        Task<int> SaveCostAsync(string farmId, int? id, JsonElement data, string? createdBy);

        // Production Materials
        Task<List<GenericProductionMaterialModel>> GetMaterialsAsync(string farmId, int cycleId);
        Task<int> SaveMaterialAsync(string farmId, int? id, JsonElement data, string? createdBy);

        // Dashboard
        Task<CropDashboardModel?> GetDashboardAsync(string farmId);
    }

    public class CropProductionService : ICropProductionService
    {
        private readonly string _connectionString;

        public CropProductionService(string connectionString) => _connectionString = connectionString;

        // ---- Farms ----
        public async Task<List<GenericFarmModel>> GetFarmsAsync(string farmId)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT * FROM spcropfarm_list(@FarmId::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            await conn.OpenAsync();
            using var r = await cmd.ExecuteReaderAsync();
            var list = new List<GenericFarmModel>();
            while (await r.ReadAsync()) list.Add(new GenericFarmModel
            {
                GenericFarmId = r.GetInt32(r.GetOrdinal("GenericFarmId")),
                FarmId = r.GetString(r.GetOrdinal("FarmId")),
                FarmName = r.GetString(r.GetOrdinal("FarmName")),
                Location = r.IsDBNull(r.GetOrdinal("Location")) ? null : r.GetString(r.GetOrdinal("Location")),
                FarmSize = r.IsDBNull(r.GetOrdinal("FarmSize")) ? null : r.GetDecimal(r.GetOrdinal("FarmSize")),
                AreaUnit = r.IsDBNull(r.GetOrdinal("AreaUnit")) ? "acres" : r.GetString(r.GetOrdinal("AreaUnit")),
                Description = r.IsDBNull(r.GetOrdinal("Description")) ? null : r.GetString(r.GetOrdinal("Description")),
                IsActive = r.GetBoolean(r.GetOrdinal("IsActive")),
                CreatedBy = r.IsDBNull(r.GetOrdinal("CreatedBy")) ? null : r.GetString(r.GetOrdinal("CreatedBy")),
                CreatedAt = r.GetDateTime(r.GetOrdinal("CreatedAt")),
                UpdatedAt = r.IsDBNull(r.GetOrdinal("UpdatedAt")) ? null : r.GetDateTime(r.GetOrdinal("UpdatedAt")),
            });
            return list;
        }

        public async Task<int> SaveFarmAsync(string farmId, int? id, JsonElement data, string? createdBy)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT spcropfarm_save(@FarmId::text, @Id::int, @Data::jsonb, @By::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Id", (object?)id ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Data", NpgsqlDbType.Jsonb, data.GetRawText());
            cmd.Parameters.AddWithValue("@By", (object?)createdBy ?? DBNull.Value);
            await conn.OpenAsync();
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        public async Task DeleteFarmAsync(string farmId, int id)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT spcropfarm_delete(@FarmId::text, @Id::int)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        // ---- Fields ----
        public async Task<List<GenericFieldModel>> GetFieldsAsync(string farmId)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT * FROM spcropfield_list(@FarmId::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            await conn.OpenAsync();
            using var r = await cmd.ExecuteReaderAsync();
            var list = new List<GenericFieldModel>();
            while (await r.ReadAsync()) list.Add(new GenericFieldModel
            {
                GenericFieldId = r.GetInt32(r.GetOrdinal("GenericFieldId")),
                FarmId = r.GetString(r.GetOrdinal("FarmId")),
                GenericFarmId = r.IsDBNull(r.GetOrdinal("GenericFarmId")) ? null : r.GetInt32(r.GetOrdinal("GenericFarmId")),
                FarmName = r.IsDBNull(r.GetOrdinal("FarmName")) ? null : r.GetString(r.GetOrdinal("FarmName")),
                FieldName = r.GetString(r.GetOrdinal("FieldName")),
                Location = r.IsDBNull(r.GetOrdinal("Location")) ? null : r.GetString(r.GetOrdinal("Location")),
                FieldSize = r.IsDBNull(r.GetOrdinal("FieldSize")) ? null : r.GetDecimal(r.GetOrdinal("FieldSize")),
                AreaUnit = r.IsDBNull(r.GetOrdinal("AreaUnit")) ? "acres" : r.GetString(r.GetOrdinal("AreaUnit")),
                SoilType = r.IsDBNull(r.GetOrdinal("SoilType")) ? null : r.GetString(r.GetOrdinal("SoilType")),
                Description = r.IsDBNull(r.GetOrdinal("Description")) ? null : r.GetString(r.GetOrdinal("Description")),
                IsActive = r.GetBoolean(r.GetOrdinal("IsActive")),
                CreatedBy = r.IsDBNull(r.GetOrdinal("CreatedBy")) ? null : r.GetString(r.GetOrdinal("CreatedBy")),
                CreatedAt = r.GetDateTime(r.GetOrdinal("CreatedAt")),
                UpdatedAt = r.IsDBNull(r.GetOrdinal("UpdatedAt")) ? null : r.GetDateTime(r.GetOrdinal("UpdatedAt")),
            });
            return list;
        }

        public async Task<int> SaveFieldAsync(string farmId, int? id, JsonElement data, string? createdBy)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT spcropfield_save(@FarmId::text, @Id::int, @Data::jsonb, @By::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Id", (object?)id ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Data", NpgsqlDbType.Jsonb, data.GetRawText());
            cmd.Parameters.AddWithValue("@By", (object?)createdBy ?? DBNull.Value);
            await conn.OpenAsync();
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        // ---- Production Cycles ----
        public async Task<List<GenericProductionCycleModel>> GetCyclesAsync(string farmId, string? status)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT * FROM spcropcycle_list(@FarmId::text, @Status::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Status", (object?)status ?? DBNull.Value);
            await conn.OpenAsync();
            using var r = await cmd.ExecuteReaderAsync();
            var list = new List<GenericProductionCycleModel>();
            while (await r.ReadAsync()) list.Add(ReadCycle(r));
            return list;
        }

        public async Task<GenericProductionCycleModel?> GetCycleByIdAsync(string farmId, int id)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT * FROM spcropcycle_getbyid(@FarmId::text, @Id::int)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            await conn.OpenAsync();
            using var r = await cmd.ExecuteReaderAsync();
            return await r.ReadAsync() ? ReadCycle(r) : null;
        }

        public async Task<int> SaveCycleAsync(string farmId, int? id, JsonElement data, string? createdBy)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT spcropcycle_save(@FarmId::text, @Id::int, @Data::jsonb, @By::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Id", (object?)id ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Data", NpgsqlDbType.Jsonb, data.GetRawText());
            cmd.Parameters.AddWithValue("@By", (object?)createdBy ?? DBNull.Value);
            await conn.OpenAsync();
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        public async Task UpdateCycleStatusAsync(string farmId, int id, string status, string? updatedBy)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT spcropcycle_updatestatus(@FarmId::text, @Id::int, @Status::text, @By::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@Status", status);
            cmd.Parameters.AddWithValue("@By", (object?)updatedBy ?? DBNull.Value);
            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        // ---- Production Costs ----
        public async Task<List<GenericProductionCostModel>> GetCostsAsync(string farmId, int cycleId)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT * FROM spcropcost_list(@FarmId::text, @CycleId::int)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@CycleId", cycleId);
            await conn.OpenAsync();
            using var r = await cmd.ExecuteReaderAsync();
            var list = new List<GenericProductionCostModel>();
            while (await r.ReadAsync()) list.Add(ReadCost(r));
            return list;
        }

        public async Task<int> SaveCostAsync(string farmId, int? id, JsonElement data, string? createdBy)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT spcropcost_save(@FarmId::text, @Id::int, @Data::jsonb, @By::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Id", (object?)id ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Data", NpgsqlDbType.Jsonb, data.GetRawText());
            cmd.Parameters.AddWithValue("@By", (object?)createdBy ?? DBNull.Value);
            await conn.OpenAsync();
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        // ---- Production Materials ----
        public async Task<List<GenericProductionMaterialModel>> GetMaterialsAsync(string farmId, int cycleId)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT * FROM spcropmaterial_list(@FarmId::text, @CycleId::int)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@CycleId", cycleId);
            await conn.OpenAsync();
            using var r = await cmd.ExecuteReaderAsync();
            var list = new List<GenericProductionMaterialModel>();
            while (await r.ReadAsync()) list.Add(new GenericProductionMaterialModel
            {
                GenericProductionMaterialId = r.GetInt32(r.GetOrdinal("GenericProductionMaterialId")),
                FarmId = r.GetString(r.GetOrdinal("FarmId")),
                GenericProductionCycleId = r.GetInt32(r.GetOrdinal("GenericProductionCycleId")),
                GenericProductId = r.GetInt32(r.GetOrdinal("GenericProductId")),
                ProductName = r.IsDBNull(r.GetOrdinal("ProductName")) ? null : r.GetString(r.GetOrdinal("ProductName")),
                GenericProjectId = r.IsDBNull(r.GetOrdinal("GenericProjectId")) ? null : r.GetInt32(r.GetOrdinal("GenericProjectId")),
                Quantity = r.GetDecimal(r.GetOrdinal("Quantity")),
                Unit = r.IsDBNull(r.GetOrdinal("Unit")) ? "kg" : r.GetString(r.GetOrdinal("Unit")),
                UnitFactor = r.GetDecimal(r.GetOrdinal("UnitFactor")),
                AcquisitionCost = r.GetDecimal(r.GetOrdinal("AcquisitionCost")),
                PreviouslyExpensedAmount = r.GetDecimal(r.GetOrdinal("PreviouslyExpensedAmount")),
                DeferredAmount = r.GetDecimal(r.GetOrdinal("DeferredAmount")),
                UsageDate = r.IsDBNull(r.GetOrdinal("UsageDate")) ? null : r.GetDateTime(r.GetOrdinal("UsageDate")),
                Purpose = r.IsDBNull(r.GetOrdinal("Purpose")) ? null : r.GetString(r.GetOrdinal("Purpose")),
                Notes = r.IsDBNull(r.GetOrdinal("Notes")) ? null : r.GetString(r.GetOrdinal("Notes")),
                Status = r.GetString(r.GetOrdinal("Status")),
                ApprovedBy = r.IsDBNull(r.GetOrdinal("ApprovedBy")) ? null : r.GetString(r.GetOrdinal("ApprovedBy")),
                ApprovedAt = r.IsDBNull(r.GetOrdinal("ApprovedAt")) ? null : r.GetDateTime(r.GetOrdinal("ApprovedAt")),
                CreatedBy = r.IsDBNull(r.GetOrdinal("CreatedBy")) ? null : r.GetString(r.GetOrdinal("CreatedBy")),
                CreatedAt = r.GetDateTime(r.GetOrdinal("CreatedAt")),
                UpdatedAt = r.IsDBNull(r.GetOrdinal("UpdatedAt")) ? null : r.GetDateTime(r.GetOrdinal("UpdatedAt")),
            });
            return list;
        }

        public async Task<int> SaveMaterialAsync(string farmId, int? id, JsonElement data, string? createdBy)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT spcropmaterial_save(@FarmId::text, @Id::int, @Data::jsonb, @By::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Id", (object?)id ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Data", NpgsqlDbType.Jsonb, data.GetRawText());
            cmd.Parameters.AddWithValue("@By", (object?)createdBy ?? DBNull.Value);
            await conn.OpenAsync();
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        // ---- Dashboard ----
        public async Task<CropDashboardModel?> GetDashboardAsync(string farmId)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT spcrop_dashboard(@FarmId::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            await conn.OpenAsync();
            var json = await cmd.ExecuteScalarAsync();
            if (json is null || json is DBNull) return null;
            return JsonSerializer.Deserialize<CropDashboardModel>(json.ToString()!, new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
        }

        // ---- Helpers ----
        private static GenericProductionCycleModel ReadCycle(NpgsqlDataReader r) => new()
        {
            GenericProductionCycleId = r.GetInt32(r.GetOrdinal("GenericProductionCycleId")),
            FarmId = r.GetString(r.GetOrdinal("FarmId")),
            CycleName = r.GetString(r.GetOrdinal("CycleName")),
            GenericProductId = r.IsDBNull(r.GetOrdinal("GenericProductId")) ? null : r.GetInt32(r.GetOrdinal("GenericProductId")),
            ProductName = r.IsDBNull(r.GetOrdinal("ProductName")) ? null : r.GetString(r.GetOrdinal("ProductName")),
            GenericFarmId = r.IsDBNull(r.GetOrdinal("GenericFarmId")) ? null : r.GetInt32(r.GetOrdinal("GenericFarmId")),
            FarmName = r.IsDBNull(r.GetOrdinal("FarmName")) ? null : r.GetString(r.GetOrdinal("FarmName")),
            GenericFieldId = r.IsDBNull(r.GetOrdinal("GenericFieldId")) ? null : r.GetInt32(r.GetOrdinal("GenericFieldId")),
            FieldName = r.IsDBNull(r.GetOrdinal("FieldName")) ? null : r.GetString(r.GetOrdinal("FieldName")),
            GenericProjectId = r.IsDBNull(r.GetOrdinal("GenericProjectId")) ? null : r.GetInt32(r.GetOrdinal("GenericProjectId")),
            CropVariety = r.IsDBNull(r.GetOrdinal("CropVariety")) ? null : r.GetString(r.GetOrdinal("CropVariety")),
            HarvestMethod = r.GetString(r.GetOrdinal("HarvestMethod")),
            ProductionStartDate = r.IsDBNull(r.GetOrdinal("ProductionStartDate")) ? null : r.GetDateTime(r.GetOrdinal("ProductionStartDate")),
            PlantingDate = r.IsDBNull(r.GetOrdinal("PlantingDate")) ? null : r.GetDateTime(r.GetOrdinal("PlantingDate")),
            ExpectedHarvestStartDate = r.IsDBNull(r.GetOrdinal("ExpectedHarvestStartDate")) ? null : r.GetDateTime(r.GetOrdinal("ExpectedHarvestStartDate")),
            ExpectedCompletionDate = r.IsDBNull(r.GetOrdinal("ExpectedCompletionDate")) ? null : r.GetDateTime(r.GetOrdinal("ExpectedCompletionDate")),
            ProductionArea = r.IsDBNull(r.GetOrdinal("ProductionArea")) ? null : r.GetDecimal(r.GetOrdinal("ProductionArea")),
            AreaUnit = r.IsDBNull(r.GetOrdinal("AreaUnit")) ? "acres" : r.GetString(r.GetOrdinal("AreaUnit")),
            ExpectedTotalYield = r.IsDBNull(r.GetOrdinal("ExpectedTotalYield")) ? null : r.GetDecimal(r.GetOrdinal("ExpectedTotalYield")),
            YieldUnit = r.IsDBNull(r.GetOrdinal("YieldUnit")) ? "kg" : r.GetString(r.GetOrdinal("YieldUnit")),
            EstimatedProductionBudget = r.GetDecimal(r.GetOrdinal("EstimatedProductionBudget")),
            CostingMethod = r.GetString(r.GetOrdinal("CostingMethod")),
            CostRecognitionPolicy = r.GetString(r.GetOrdinal("CostRecognitionPolicy")),
            ContinuousPeriodType = r.IsDBNull(r.GetOrdinal("ContinuousPeriodType")) ? null : r.GetString(r.GetOrdinal("ContinuousPeriodType")),
            ActualTotalYield = r.GetDecimal(r.GetOrdinal("ActualTotalYield")),
            ActualTotalCost = r.GetDecimal(r.GetOrdinal("ActualTotalCost")),
            CostPerUnit = r.GetDecimal(r.GetOrdinal("CostPerUnit")),
            Status = r.GetString(r.GetOrdinal("Status")),
            ResponsibleStaffId = r.IsDBNull(r.GetOrdinal("ResponsibleStaffId")) ? null : r.GetInt32(r.GetOrdinal("ResponsibleStaffId")),
            Notes = r.IsDBNull(r.GetOrdinal("Notes")) ? null : r.GetString(r.GetOrdinal("Notes")),
            CreatedBy = r.IsDBNull(r.GetOrdinal("CreatedBy")) ? null : r.GetString(r.GetOrdinal("CreatedBy")),
            CreatedAt = r.GetDateTime(r.GetOrdinal("CreatedAt")),
            UpdatedAt = r.IsDBNull(r.GetOrdinal("UpdatedAt")) ? null : r.GetDateTime(r.GetOrdinal("UpdatedAt")),
            CompletedAt = r.IsDBNull(r.GetOrdinal("CompletedAt")) ? null : r.GetDateTime(r.GetOrdinal("CompletedAt")),
            FinalizedAt = r.IsDBNull(r.GetOrdinal("FinalizedAt")) ? null : r.GetDateTime(r.GetOrdinal("FinalizedAt")),
            FinalizedBy = r.IsDBNull(r.GetOrdinal("FinalizedBy")) ? null : r.GetString(r.GetOrdinal("FinalizedBy")),
            TotalCosts = r.GetDecimal(r.GetOrdinal("TotalCosts")),
            TotalHarvested = r.GetDecimal(r.GetOrdinal("TotalHarvested")),
            HarvestCount = r.GetInt32(r.GetOrdinal("HarvestCount")),
        };

        private static GenericProductionCostModel ReadCost(NpgsqlDataReader r) => new()
        {
            GenericProductionCostId = r.GetInt32(r.GetOrdinal("GenericProductionCostId")),
            FarmId = r.GetString(r.GetOrdinal("FarmId")),
            GenericProductionCycleId = r.GetInt32(r.GetOrdinal("GenericProductionCycleId")),
            SourceType = r.GetString(r.GetOrdinal("SourceType")),
            SourceId = r.IsDBNull(r.GetOrdinal("SourceId")) ? null : r.GetInt32(r.GetOrdinal("SourceId")),
            SourceLineId = r.IsDBNull(r.GetOrdinal("SourceLineId")) ? null : r.GetInt32(r.GetOrdinal("SourceLineId")),
            Description = r.IsDBNull(r.GetOrdinal("Description")) ? null : r.GetString(r.GetOrdinal("Description")),
            CostCategory = r.IsDBNull(r.GetOrdinal("CostCategory")) ? null : r.GetString(r.GetOrdinal("CostCategory")),
            CostAmount = r.GetDecimal(r.GetOrdinal("CostAmount")),
            AllocatedAmount = r.GetDecimal(r.GetOrdinal("AllocatedAmount")),
            AllocationMethod = r.GetString(r.GetOrdinal("AllocationMethod")),
            AllocationPercent = r.IsDBNull(r.GetOrdinal("AllocationPercent")) ? null : r.GetDecimal(r.GetOrdinal("AllocationPercent")),
            TaxAmount = r.GetDecimal(r.GetOrdinal("TaxAmount")),
            RecoverableTax = r.GetDecimal(r.GetOrdinal("RecoverableTax")),
            NonRecoverableTax = r.GetDecimal(r.GetOrdinal("NonRecoverableTax")),
            RecognitionStatus = r.GetString(r.GetOrdinal("RecognitionStatus")),
            RecognizedAmount = r.GetDecimal(r.GetOrdinal("RecognizedAmount")),
            DeferredAmount = r.GetDecimal(r.GetOrdinal("DeferredAmount")),
            ProductionPeriodStart = r.IsDBNull(r.GetOrdinal("ProductionPeriodStart")) ? null : r.GetDateTime(r.GetOrdinal("ProductionPeriodStart")),
            ProductionPeriodEnd = r.IsDBNull(r.GetOrdinal("ProductionPeriodEnd")) ? null : r.GetDateTime(r.GetOrdinal("ProductionPeriodEnd")),
            CostDate = r.IsDBNull(r.GetOrdinal("CostDate")) ? null : r.GetDateTime(r.GetOrdinal("CostDate")),
            Status = r.GetString(r.GetOrdinal("Status")),
            ApprovedBy = r.IsDBNull(r.GetOrdinal("ApprovedBy")) ? null : r.GetString(r.GetOrdinal("ApprovedBy")),
            ApprovedAt = r.IsDBNull(r.GetOrdinal("ApprovedAt")) ? null : r.GetDateTime(r.GetOrdinal("ApprovedAt")),
            CreatedBy = r.IsDBNull(r.GetOrdinal("CreatedBy")) ? null : r.GetString(r.GetOrdinal("CreatedBy")),
            CreatedAt = r.GetDateTime(r.GetOrdinal("CreatedAt")),
            UpdatedAt = r.IsDBNull(r.GetOrdinal("UpdatedAt")) ? null : r.GetDateTime(r.GetOrdinal("UpdatedAt")),
        };
    }
}
