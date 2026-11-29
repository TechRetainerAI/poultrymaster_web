// Generic capital assets and depreciation (migration 453).
//
// Thin: it sends parameters and maps rows. Every rule (book value, what is
// owed, whether a reversal is allowed, how much depreciation is due) lives in
// the spgeneric*capitalasset* / spgenericassetdepreciation_* functions.

using Npgsql;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericCapitalAssetService
    {
        Task<List<GenericAssetCategoryModel>> GetCategoriesAsync(string farmId);
        Task<int> UpsertCategoryAsync(string farmId, GenericAssetCategoryModel m, string? userId);

        Task<List<GenericCapitalAssetModel>> GetAllAsync(string farmId, string? status, int? categoryId);
        /// <summary>Header, capitalised costs and depreciation history in one round trip.</summary>
        Task<GenericCapitalAssetModel?> GetByIdAsync(string farmId, int id);
        Task<GenericCapitalAssetSummaryModel> GetSummaryAsync(string farmId, DateTime? from, DateTime? to);

        Task<int> CreateAsync(GenericCapitalAssetCreateRequest r);
        Task UpdateAsync(int id, GenericCapitalAssetUpdateRequest r);
        Task<int> AddCostAsync(int assetId, GenericCapitalAssetCostRequest r);
        /// <summary>
        /// Corrects the ORIGINAL acquisition cost by appending a signed
        /// correction row and amending the acquisition's own expense. Never
        /// writes a second expense, a second payment or a second cash movement.
        /// </summary>
        Task<int> CorrectOriginalCostAsync(int assetId, GenericCapitalAssetCorrectCostRequest r);
        /// <summary>
        /// Reverses ONE additional capitalised cost. The row is kept and
        /// marked Reversed -- nothing is deleted.
        /// </summary>
        Task ReverseCostAsync(int assetId, int costId, GenericReversalRequest r);
        Task DisposeAsync(int id, GenericCapitalAssetDisposeRequest r);
        Task ReverseAsync(int id, GenericReversalRequest r);

        Task<List<GenericAssetDepreciationModel>> GetDepreciationAsync(string farmId, int? assetId, DateTime? from, DateTime? to);
        Task<List<GenericAssetDepreciationDueModel>> GetDueAsync(string farmId, DateTime? throughDate);
        Task<GenericAssetDepreciationRunResult> GenerateDepreciationAsync(GenericDepreciationGenerateRequest r);
        Task ReverseDepreciationAsync(int entryId, GenericReversalRequest r);
        Task<int> AdjustDepreciationAsync(GenericDepreciationAdjustRequest r);
    }

    public class GenericCapitalAssetService : IGenericCapitalAssetService
    {
        private readonly string _cs;
        public GenericCapitalAssetService(string cs) => _cs = cs;

        // ---- reader helpers -------------------------------------------------
        private static string? StrN(NpgsqlDataReader r, string c)
        { var i = r.GetOrdinal(c); return r.IsDBNull(i) ? null : r.GetString(i); }
        private static string Str(NpgsqlDataReader r, string c) => StrN(r, c) ?? string.Empty;
        private static int Int(NpgsqlDataReader r, string c)
        { var i = r.GetOrdinal(c); return r.IsDBNull(i) ? 0 : r.GetInt32(i); }
        private static int? IntN(NpgsqlDataReader r, string c)
        { var i = r.GetOrdinal(c); return r.IsDBNull(i) ? (int?)null : r.GetInt32(i); }
        private static decimal Dec(NpgsqlDataReader r, string c)
        { var i = r.GetOrdinal(c); return r.IsDBNull(i) ? 0m : r.GetDecimal(i); }
        private static decimal? DecN(NpgsqlDataReader r, string c)
        { var i = r.GetOrdinal(c); return r.IsDBNull(i) ? (decimal?)null : r.GetDecimal(i); }
        private static DateTime? DateN(NpgsqlDataReader r, string c)
        { var i = r.GetOrdinal(c); return r.IsDBNull(i) ? (DateTime?)null : r.GetDateTime(i); }
        private static DateTime Date(NpgsqlDataReader r, string c) => DateN(r, c) ?? default;
        private static bool Bool(NpgsqlDataReader r, string c)
        { var i = r.GetOrdinal(c); return !r.IsDBNull(i) && r.GetBoolean(i); }

        private static object N(object? v) => v ?? DBNull.Value;

        // ---- categories -----------------------------------------------------

        public async Task<List<GenericAssetCategoryModel>> GetCategoriesAsync(string farmId)
        {
            var list = new List<GenericAssetCategoryModel>();
            using var conn = new NpgsqlConnection(_cs);
            // The SP seeds the fifteen defaults on first read and is idempotent,
            // so a company never has to be told to "set up asset categories".
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericassetcategory_getall(p_farmid => @FarmId::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            await conn.OpenAsync();
            using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
            {
                list.Add(new GenericAssetCategoryModel
                {
                    GenericAssetCategoryId = Int(r, "GenericAssetCategoryId"),
                    FarmId = StrN(r, "FarmId"),
                    CategoryName = Str(r, "CategoryName"),
                    DefaultUsefulLifeMonths = IntN(r, "DefaultUsefulLifeMonths"),
                    SortOrder = Int(r, "SortOrder"),
                    IsActive = Bool(r, "IsActive"),
                    AssetCount = Int(r, "AssetCount"),
                });
            }
            return list;
        }

        public async Task<int> UpsertCategoryAsync(string farmId, GenericAssetCategoryModel m, string? userId)
        {
            using var conn = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericassetcategory_upsert(p_farmid => @FarmId::text, " +
                "p_genericassetcategoryid => @Id::int, p_categoryname => @Name::text, " +
                "p_defaultusefullifemonths => @Life::int, p_isactive => @IsActive::boolean, " +
                "p_createdby => @By::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Id", m.GenericAssetCategoryId > 0 ? m.GenericAssetCategoryId : (object)DBNull.Value);
            cmd.Parameters.AddWithValue("@Name", m.CategoryName);
            cmd.Parameters.AddWithValue("@Life", N(m.DefaultUsefulLifeMonths));
            cmd.Parameters.AddWithValue("@IsActive", m.IsActive);
            cmd.Parameters.AddWithValue("@By", N(userId));
            await conn.OpenAsync();
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        // ---- assets ---------------------------------------------------------

        private static GenericCapitalAssetModel MapAsset(NpgsqlDataReader r) => new()
        {
            GenericCapitalAssetId = Int(r, "GenericCapitalAssetId"),
            FarmId = StrN(r, "FarmId"),
            AssetNumber = StrN(r, "AssetNumber"),
            AssetName = Str(r, "AssetName"),
            GenericAssetCategoryId = IntN(r, "GenericAssetCategoryId"),
            CategoryName = StrN(r, "CategoryName"),
            Description = StrN(r, "Description"),
            AcquisitionDate = Date(r, "AcquisitionDate"),
            InServiceDate = DateN(r, "InServiceDate"),
            Location = StrN(r, "Location"),
            SerialNumber = StrN(r, "SerialNumber"),
            SupplierId = IntN(r, "SupplierId"),
            SupplierName = StrN(r, "SupplierName"),
            Status = Str(r, "Status"),
            Notes = StrN(r, "Notes"),
            OriginalCost = Dec(r, "OriginalCost"),
            // The same total, split into the two halves that explain it.
            AcquisitionCost = Dec(r, "AcquisitionCost"),
            AdditionalCost = Dec(r, "AdditionalCost"),
            TotalCapitalizedCost = Dec(r, "TotalCapitalizedCost"),
            ResidualValue = Dec(r, "ResidualValue"),
            DepreciableAmount = Dec(r, "DepreciableAmount"),
            UsefulLifeMonths = IntN(r, "UsefulLifeMonths"),
            MonthlyDepreciation = DecN(r, "MonthlyDepreciation"),
            AccumulatedDepreciation = Dec(r, "AccumulatedDepreciation"),
            CurrentBookValue = Dec(r, "CurrentBookValue"),
            RemainingDepreciable = Dec(r, "RemainingDepreciable"),
            IsFullyDepreciated = Bool(r, "IsFullyDepreciated"),
            CostEntries = Int(r, "CostEntries"),
            DepreciationEntries = Int(r, "DepreciationEntries"),
            DisposalDate = DateN(r, "DisposalDate"),
            DisposalProceeds = DecN(r, "DisposalProceeds"),
            CreatedBy = StrN(r, "CreatedBy"),
            CreatedAt = DateN(r, "CreatedAt"),
            UpdatedAt = DateN(r, "UpdatedAt"),
            ReversedBy = StrN(r, "ReversedBy"),
            ReversedAt = DateN(r, "ReversedAt"),
            ReversalReason = StrN(r, "ReversalReason"),
        };

        private static GenericCapitalAssetCostModel MapCost(NpgsqlDataReader r) => new()
        {
            GenericCapitalAssetCostId = Int(r, "GenericCapitalAssetCostId"),
            GenericCapitalAssetId = Int(r, "GenericCapitalAssetId"),
            CostDate = Date(r, "CostDate"),
            Description = StrN(r, "Description"),
            CostCategory = StrN(r, "CostCategory"),
            Amount = Dec(r, "Amount"),
            SourceType = StrN(r, "SourceType"),
            GenericExpenseId = IntN(r, "GenericExpenseId"),
            SupplierId = IntN(r, "SupplierId"),
            SupplierName = StrN(r, "SupplierName"),
            PaymentStatus = StrN(r, "PaymentStatus"),
            AmountPaid = DecN(r, "AmountPaid"),
            Balance = DecN(r, "Balance"),
            // What "where did this money go?" actually needs, read off the
            // expense the cost row already points at.
            PaymentMethod = StrN(r, "PaymentMethod"),
            DueDate = DateN(r, "DueDate"),
            CashAccountName = StrN(r, "CashAccountName"),
            ExpenseAmount = DecN(r, "ExpenseAmount"),
            ExpenseCategory = StrN(r, "ExpenseCategory"),
            Status = Str(r, "Status"),
            CreatedBy = StrN(r, "CreatedBy"),
            CreatedAt = DateN(r, "CreatedAt"),
            ReversedBy = StrN(r, "ReversedBy"),
            ReversedAt = DateN(r, "ReversedAt"),
            ReversalReason = StrN(r, "ReversalReason"),
        };

        private static GenericAssetDepreciationModel MapDep(NpgsqlDataReader r) => new()
        {
            GenericAssetDepreciationId = Int(r, "GenericAssetDepreciationId"),
            GenericCapitalAssetId = Int(r, "GenericCapitalAssetId"),
            AssetNumber = StrN(r, "AssetNumber"),
            AssetName = StrN(r, "AssetName"),
            CategoryName = StrN(r, "CategoryName"),
            PeriodStart = Date(r, "PeriodStart"),
            PeriodEnd = Date(r, "PeriodEnd"),
            DepreciationDate = DateN(r, "DepreciationDate"),
            Amount = Dec(r, "Amount"),
            DepreciationMethod = StrN(r, "DepreciationMethod"),
            SourceType = StrN(r, "SourceType"),
            Status = StrN(r, "Status"),
            GenericExpenseId = IntN(r, "GenericExpenseId"),
            ReversalOfId = IntN(r, "ReversalOfId"),
            OriginalCost = DecN(r, "OriginalCost"),
            MonthlyDepreciation = DecN(r, "MonthlyDepreciation"),
            AccumulatedAfter = DecN(r, "AccumulatedAfter"),
            BookValueAfter = DecN(r, "BookValueAfter"),
            CreatedBy = StrN(r, "CreatedBy"),
            CreatedAt = DateN(r, "CreatedAt"),
            ReversedBy = StrN(r, "ReversedBy"),
            ReversedAt = DateN(r, "ReversedAt"),
            ReversalReason = StrN(r, "ReversalReason"),
        };

        public async Task<List<GenericCapitalAssetModel>> GetAllAsync(string farmId, string? status, int? categoryId)
        {
            var list = new List<GenericCapitalAssetModel>();
            using var conn = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericcapitalasset_getall(p_farmid => @FarmId::text, " +
                "p_status => @Status::text, p_categoryid => @CategoryId::int)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Status", N(string.IsNullOrWhiteSpace(status) ? null : status));
            cmd.Parameters.AddWithValue("@CategoryId", N(categoryId));
            await conn.OpenAsync();
            using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(MapAsset(r));
            return list;
        }

        public async Task<GenericCapitalAssetModel?> GetByIdAsync(string farmId, int id)
        {
            using var conn = new NpgsqlConnection(_cs);
            // One batch: a detail page that fetched three times could show a
            // header and a cost list that disagree, if a cost landed between them.
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericcapitalasset_getall(p_farmid => @FarmId::text, p_status => NULL, p_categoryid => NULL) g " +
                "WHERE g.genericcapitalassetid = @Id::int; " +
                "SELECT * FROM spgenericcapitalassetcost_getall(p_farmid => @FarmId::text, p_assetid => @Id::int); " +
                "SELECT * FROM spgenericassetdepreciation_getall(p_farmid => @FarmId::text, p_assetid => @Id::int, " +
                "p_fromdate => NULL, p_todate => NULL)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            await conn.OpenAsync();
            using var r = await cmd.ExecuteReaderAsync();

            GenericCapitalAssetModel? asset = null;
            if (await r.ReadAsync()) asset = MapAsset(r);
            if (asset == null) return null;
            if (await r.NextResultAsync())
                while (await r.ReadAsync()) asset.Costs.Add(MapCost(r));
            if (await r.NextResultAsync())
                while (await r.ReadAsync()) asset.Depreciation.Add(MapDep(r));
            return asset;
        }

        public async Task<GenericCapitalAssetSummaryModel> GetSummaryAsync(string farmId, DateTime? from, DateTime? to)
        {
            using var conn = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericcapitalasset_summary(p_farmid => @FarmId::text, " +
                "p_fromdate => @From::date, p_todate => @To::date)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@From", N(from?.Date));
            cmd.Parameters.AddWithValue("@To", N(to?.Date));
            await conn.OpenAsync();
            using var r = await cmd.ExecuteReaderAsync();
            if (!await r.ReadAsync()) return new GenericCapitalAssetSummaryModel();
            return new GenericCapitalAssetSummaryModel
            {
                TotalAssets = Int(r, "TotalAssets"),
                ActiveAssets = Int(r, "ActiveAssets"),
                DraftAssets = Int(r, "DraftAssets"),
                DisposedAssets = Int(r, "DisposedAssets"),
                FullyDepreciated = Int(r, "FullyDepreciated"),
                TotalAssetCost = Dec(r, "TotalAssetCost"),
                AccumulatedDepreciation = Dec(r, "AccumulatedDepreciation"),
                CurrentBookValue = Dec(r, "CurrentBookValue"),
                AddedInPeriod = Dec(r, "AddedInPeriod"),
                AddedCount = Int(r, "AddedCount"),
            };
        }

        public async Task<int> CreateAsync(GenericCapitalAssetCreateRequest q)
        {
            using var conn = new NpgsqlConnection(_cs);
            const string createCall =
                "spgenericcapitalasset_create(p_farmid => @FarmId::text, " +
                "p_assetname => @Name::text, p_assetcategoryid => @CategoryId::int, " +
                "p_description => @Description::text, p_acquisitiondate => @AcqDate::date, " +
                "p_inservicedate => @InService::date, p_amount => @Amount::numeric, " +
                "p_residualvalue => @Residual::numeric, p_usefullifemonths => @Life::int, " +
                "p_supplierid => @SupplierId::int, " +
                "p_paymentmethod => @PaymentMethod::text, p_amountpaid => @AmountPaid::numeric, " +
                "p_duedate => @DueDate::date, p_cashaccountid => @CashAccountId::int, " +
                "p_expensecategory => @ExpenseCategory::text, p_location => @Location::text, " +
                "p_serialnumber => @Serial::text, p_notes => @Notes::text, p_createdby => @By::text)";
            // Projects & Contracts: the asset and its project split in one statement.
            using var cmd = new NpgsqlCommand(GenericProjectAttach.Has(q.Projects)
                ? GenericProjectAttach.WrapInsert(createCall, "CapitalAsset")
                : "SELECT * FROM " + createCall, conn);
            if (GenericProjectAttach.Has(q.Projects)) GenericProjectAttach.AddParams(cmd, q.FarmId ?? string.Empty, q.Projects, q.CreatedBy);
            cmd.Parameters.AddWithValue("@FarmId", q.FarmId ?? string.Empty);
            cmd.Parameters.AddWithValue("@Name", q.AssetName);
            cmd.Parameters.AddWithValue("@CategoryId", N(q.AssetCategoryId));
            cmd.Parameters.AddWithValue("@Description", N(q.Description));
            cmd.Parameters.AddWithValue("@AcqDate", N(q.AcquisitionDate?.Date));
            cmd.Parameters.AddWithValue("@InService", N(q.InServiceDate?.Date));
            cmd.Parameters.AddWithValue("@Amount", N(q.Amount));
            cmd.Parameters.AddWithValue("@Residual", q.ResidualValue ?? 0m);
            cmd.Parameters.AddWithValue("@Life", N(q.UsefulLifeMonths));
            cmd.Parameters.AddWithValue("@SupplierId", N(q.SupplierId));
            cmd.Parameters.AddWithValue("@PaymentMethod", N(q.PaymentMethod ?? "Cash"));
            cmd.Parameters.AddWithValue("@AmountPaid", N(q.AmountPaid));
            cmd.Parameters.AddWithValue("@DueDate", N(q.DueDate?.Date));
            cmd.Parameters.AddWithValue("@CashAccountId", N(q.CashAccountId));
            cmd.Parameters.AddWithValue("@ExpenseCategory", N(q.ExpenseCategory));
            cmd.Parameters.AddWithValue("@Location", N(q.Location));
            cmd.Parameters.AddWithValue("@Serial", N(q.SerialNumber));
            cmd.Parameters.AddWithValue("@Notes", N(q.Notes));
            cmd.Parameters.AddWithValue("@By", N(q.CreatedBy));
            await conn.OpenAsync();
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        public async Task UpdateAsync(int id, GenericCapitalAssetUpdateRequest q)
        {
            using var conn = new NpgsqlConnection(_cs);
            const string updateCall =
                "spgenericcapitalasset_update(p_farmid => @FarmId::text, p_assetid => @Id::int, " +
                "p_assetname => @Name::text, p_assetcategoryid => @CategoryId::int, " +
                "p_description => @Description::text, p_location => @Location::text, " +
                "p_serialnumber => @Serial::text, p_notes => @Notes::text, " +
                "p_inservicedate => @InService::date, p_usefullifemonths => @Life::int, " +
                "p_residualvalue => @Residual::numeric, p_setfinancials => @SetFinancials::boolean, " +
                "p_updatedby => @By::text)";
            // A changed project is saved with the edit in one statement; it moves
            // only where the asset is reported, so an asset in service can change it.
            using var cmd = new NpgsqlCommand(GenericProjectAttach.Has(q.Projects)
                ? GenericProjectAttach.WrapUpdate(updateCall, "CapitalAsset")
                : "SELECT * FROM " + updateCall, conn);
            if (GenericProjectAttach.Has(q.Projects)) GenericProjectAttach.AddParams(cmd, q.FarmId ?? string.Empty, q.Projects, q.UpdatedBy, id);
            cmd.Parameters.AddWithValue("@FarmId", q.FarmId ?? string.Empty);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@Name", N(q.AssetName));
            cmd.Parameters.AddWithValue("@CategoryId", N(q.AssetCategoryId));
            cmd.Parameters.AddWithValue("@Description", N(q.Description));
            cmd.Parameters.AddWithValue("@Location", N(q.Location));
            cmd.Parameters.AddWithValue("@Serial", N(q.SerialNumber));
            cmd.Parameters.AddWithValue("@Notes", N(q.Notes));
            cmd.Parameters.AddWithValue("@InService", N(q.InServiceDate?.Date));
            cmd.Parameters.AddWithValue("@Life", N(q.UsefulLifeMonths));
            cmd.Parameters.AddWithValue("@Residual", N(q.ResidualValue));
            cmd.Parameters.AddWithValue("@SetFinancials", q.SetFinancials);
            cmd.Parameters.AddWithValue("@By", N(q.UpdatedBy));
            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task<int> AddCostAsync(int assetId, GenericCapitalAssetCostRequest q)
        {
            using var conn = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericcapitalassetcost_add(p_farmid => @FarmId::text, p_assetid => @Id::int, " +
                "p_costdate => @CostDate::date, p_description => @Description::text, " +
                "p_costcategory => @CostCategory::text, p_amount => @Amount::numeric, " +
                "p_supplierid => @SupplierId::int, " +
                "p_paymentmethod => @PaymentMethod::text, p_amountpaid => @AmountPaid::numeric, " +
                "p_duedate => @DueDate::date, p_cashaccountid => @CashAccountId::int, " +
                "p_expensecategory => @ExpenseCategory::text, p_createdby => @By::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", q.FarmId ?? string.Empty);
            cmd.Parameters.AddWithValue("@Id", assetId);
            cmd.Parameters.AddWithValue("@CostDate", N(q.CostDate?.Date));
            cmd.Parameters.AddWithValue("@Description", N(q.Description));
            cmd.Parameters.AddWithValue("@CostCategory", N(q.CostCategory));
            cmd.Parameters.AddWithValue("@Amount", q.Amount);
            cmd.Parameters.AddWithValue("@SupplierId", N(q.SupplierId));
            cmd.Parameters.AddWithValue("@PaymentMethod", N(q.PaymentMethod ?? "Cash"));
            cmd.Parameters.AddWithValue("@AmountPaid", N(q.AmountPaid));
            cmd.Parameters.AddWithValue("@DueDate", N(q.DueDate?.Date));
            cmd.Parameters.AddWithValue("@CashAccountId", N(q.CashAccountId));
            cmd.Parameters.AddWithValue("@ExpenseCategory", N(q.ExpenseCategory));
            cmd.Parameters.AddWithValue("@By", N(q.CreatedBy));
            await conn.OpenAsync();
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        public async Task<int> CorrectOriginalCostAsync(int assetId, GenericCapitalAssetCorrectCostRequest q)
        {
            using var conn = new NpgsqlConnection(_cs);
            // Every guard -- reason required, supplier payments, residual value,
            // the amount already being right -- is the SP's. Repeating any of
            // them here would give two answers to the same question.
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericcapitalasset_correctoriginalcost(p_farmid => @FarmId::text, " +
                "p_assetid => @Id::int, p_newamount => @NewAmount::numeric, " +
                "p_effectivedate => @EffectiveDate::date, p_reason => @Reason::text, " +
                "p_createdby => @By::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", q.FarmId ?? string.Empty);
            cmd.Parameters.AddWithValue("@Id", assetId);
            cmd.Parameters.AddWithValue("@NewAmount", q.NewAmount);
            cmd.Parameters.AddWithValue("@EffectiveDate", N(q.EffectiveDate?.Date));
            cmd.Parameters.AddWithValue("@Reason", q.Reason ?? string.Empty);
            cmd.Parameters.AddWithValue("@By", N(q.CreatedBy));
            await conn.OpenAsync();
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        public async Task ReverseCostAsync(int assetId, int costId, GenericReversalRequest q)
        {
            using var conn = new NpgsqlConnection(_cs);
            // assetId is passed even though the cost row knows its own asset:
            // the cost id arrives from a URL, and a URL that says asset 7 must
            // not be able to reverse asset 9's cost merely because both belong
            // to the same company. The SP refuses the mismatch.
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericcapitalassetcost_reverse(p_farmid => @FarmId::text, " +
                "p_costid => @CostId::int, p_reason => @Reason::text, p_createdby => @By::text, " +
                "p_assetid => @AssetId::int)", conn);
            cmd.Parameters.AddWithValue("@FarmId", q.FarmId ?? string.Empty);
            cmd.Parameters.AddWithValue("@CostId", costId);
            cmd.Parameters.AddWithValue("@AssetId", assetId);
            cmd.Parameters.AddWithValue("@Reason", q.Reason ?? string.Empty);
            cmd.Parameters.AddWithValue("@By", N(q.CreatedBy));
            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task DisposeAsync(int id, GenericCapitalAssetDisposeRequest q)
        {
            using var conn = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericcapitalasset_dispose(p_farmid => @FarmId::text, p_assetid => @Id::int, " +
                "p_disposaldate => @Date::date, p_proceeds => @Proceeds::numeric, " +
                "p_cashaccountid => @CashAccountId::int, p_notes => @Notes::text, p_createdby => @By::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", q.FarmId ?? string.Empty);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@Date", N(q.DisposalDate?.Date));
            cmd.Parameters.AddWithValue("@Proceeds", N(q.Proceeds));
            cmd.Parameters.AddWithValue("@CashAccountId", N(q.CashAccountId));
            cmd.Parameters.AddWithValue("@Notes", N(q.Notes));
            cmd.Parameters.AddWithValue("@By", N(q.CreatedBy));
            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task ReverseAsync(int id, GenericReversalRequest q)
        {
            using var conn = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericcapitalasset_reverse(p_farmid => @FarmId::text, p_assetid => @Id::int, " +
                "p_reason => @Reason::text, p_createdby => @By::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", q.FarmId ?? string.Empty);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@Reason", q.Reason);
            cmd.Parameters.AddWithValue("@By", N(q.CreatedBy));
            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        // ---- depreciation ---------------------------------------------------

        public async Task<List<GenericAssetDepreciationModel>> GetDepreciationAsync(
            string farmId, int? assetId, DateTime? from, DateTime? to)
        {
            var list = new List<GenericAssetDepreciationModel>();
            using var conn = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericassetdepreciation_getall(p_farmid => @FarmId::text, " +
                "p_assetid => @AssetId::int, p_fromdate => @From::date, p_todate => @To::date)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@AssetId", N(assetId));
            cmd.Parameters.AddWithValue("@From", N(from?.Date));
            cmd.Parameters.AddWithValue("@To", N(to?.Date));
            await conn.OpenAsync();
            using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) list.Add(MapDep(r));
            return list;
        }

        public async Task<List<GenericAssetDepreciationDueModel>> GetDueAsync(string farmId, DateTime? throughDate)
        {
            var list = new List<GenericAssetDepreciationDueModel>();
            using var conn = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericassetdepreciation_due(p_farmid => @FarmId::text, " +
                "p_throughdate => @Through::date)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Through", N(throughDate?.Date));
            await conn.OpenAsync();
            using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
            {
                list.Add(new GenericAssetDepreciationDueModel
                {
                    GenericCapitalAssetId = Int(r, "GenericCapitalAssetId"),
                    AssetNumber = StrN(r, "AssetNumber"),
                    AssetName = StrN(r, "AssetName"),
                    MonthsDue = Int(r, "MonthsDue"),
                    AmountDue = Dec(r, "AmountDue"),
                    MonthlyDepreciation = DecN(r, "MonthlyDepreciation"),
                    NextPeriod = DateN(r, "NextPeriod"),
                });
            }
            return list;
        }

        public async Task<GenericAssetDepreciationRunResult> GenerateDepreciationAsync(GenericDepreciationGenerateRequest q)
        {
            using var conn = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericassetdepreciation_generate(p_farmid => @FarmId::text, " +
                "p_throughdate => @Through::date, p_assetid => @AssetId::int, p_createdby => @By::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", q.FarmId ?? string.Empty);
            cmd.Parameters.AddWithValue("@Through", N(q.ThroughDate?.Date));
            cmd.Parameters.AddWithValue("@AssetId", N(q.AssetId));
            cmd.Parameters.AddWithValue("@By", N(q.CreatedBy));
            await conn.OpenAsync();
            using var r = await cmd.ExecuteReaderAsync();
            if (!await r.ReadAsync()) return new GenericAssetDepreciationRunResult();
            return new GenericAssetDepreciationRunResult
            {
                AssetsProcessed = Int(r, "AssetsProcessed"),
                EntriesCreated = Int(r, "EntriesCreated"),
                TotalAmount = Dec(r, "TotalAmount"),
            };
        }

        public async Task ReverseDepreciationAsync(int entryId, GenericReversalRequest q)
        {
            using var conn = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericassetdepreciation_reverse(p_farmid => @FarmId::text, " +
                "p_entryid => @Id::int, p_reason => @Reason::text, p_createdby => @By::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", q.FarmId ?? string.Empty);
            cmd.Parameters.AddWithValue("@Id", entryId);
            cmd.Parameters.AddWithValue("@Reason", q.Reason);
            cmd.Parameters.AddWithValue("@By", N(q.CreatedBy));
            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task<int> AdjustDepreciationAsync(GenericDepreciationAdjustRequest q)
        {
            using var conn = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericassetdepreciation_adjust(p_farmid => @FarmId::text, " +
                "p_assetid => @AssetId::int, p_periodstart => @Period::date, p_amount => @Amount::numeric, " +
                "p_reason => @Reason::text, p_createdby => @By::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", q.FarmId ?? string.Empty);
            cmd.Parameters.AddWithValue("@AssetId", q.AssetId);
            cmd.Parameters.AddWithValue("@Period", q.PeriodStart.Date);
            cmd.Parameters.AddWithValue("@Amount", q.Amount);
            cmd.Parameters.AddWithValue("@Reason", q.Reason);
            cmd.Parameters.AddWithValue("@By", N(q.CreatedBy));
            await conn.OpenAsync();
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }
    }
}
