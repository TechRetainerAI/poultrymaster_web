using System.Data;
using Npgsql;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Business
{
    public class GenericProductService : IGenericProductService
    {
        private readonly string _connectionString;
        public GenericProductService(string connectionString) => _connectionString = connectionString;

        // ====================================================================
        // Product categories
        // ====================================================================
        public async Task<List<GenericProductCategoryModel>> GetCategoriesAsync(string farmId)
        {
            var list = new List<GenericProductCategoryModel>();
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT * FROM spgenericproductcategory_getall(p_farmid => @FarmId::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);

            await conn.OpenAsync();
            using var reader = await cmd.ExecuteReaderAsync();
            while (await reader.ReadAsync()) list.Add(ReadCategory(reader));
            return list;
        }

        public async Task<int> InsertCategoryAsync(GenericProductCategoryModel m)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT * FROM spgenericproductcategory_insert(p_farmid => @FarmId::text, p_name => @Name::text, p_description => @Description::text, p_isactive => @IsActive::boolean)", conn);
            cmd.Parameters.AddWithValue("@FarmId", m.FarmId);
            cmd.Parameters.AddWithValue("@Name", m.Name);
            cmd.Parameters.AddWithValue("@Description", (object?)m.Description ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@IsActive", m.IsActive);

            await conn.OpenAsync();
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        public async Task UpdateCategoryAsync(GenericProductCategoryModel m)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT * FROM spgenericproductcategory_update(p_genericproductcategoryid => @GenericProductCategoryId::int, p_farmid => @FarmId::text, p_name => @Name::text, p_description => @Description::text, p_isactive => @IsActive::boolean)", conn);
            cmd.Parameters.AddWithValue("@GenericProductCategoryId", m.GenericProductCategoryId);
            cmd.Parameters.AddWithValue("@FarmId", m.FarmId);
            cmd.Parameters.AddWithValue("@Name", m.Name);
            cmd.Parameters.AddWithValue("@Description", (object?)m.Description ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@IsActive", m.IsActive);

            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task DeleteCategoryAsync(int id, string farmId)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT * FROM spgenericproductcategory_delete(p_genericproductcategoryid => @GenericProductCategoryId::int, p_farmid => @FarmId::text)", conn);
            cmd.Parameters.AddWithValue("@GenericProductCategoryId", id);
            cmd.Parameters.AddWithValue("@FarmId", farmId);

            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        // ====================================================================
        // Products
        // ====================================================================
        public async Task<List<GenericProductModel>> GetAllAsync(string farmId)
        {
            var list = new List<GenericProductModel>();
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT * FROM spgenericproduct_getall(p_farmid => @FarmId::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);

            await conn.OpenAsync();
            using (var reader = await cmd.ExecuteReaderAsync())
                while (await reader.ReadAsync()) list.Add(ReadProduct(reader));
            await AttachTrackingAsync(conn, farmId, list);
            return list;
        }

        // 701: the tracking method lives on genericproducts.trackingmethod; the
        // getall/getbyid functions predate it, so it is read alongside.
        private static async Task AttachTrackingAsync(NpgsqlConnection conn, string farmId, List<GenericProductModel> list)
        {
            if (list.Count == 0) return;
            using var cmd = new NpgsqlCommand(
                "SELECT genericproductid, trackingmethod FROM genericproducts WHERE farmid = @F AND trackingmethod <> 'Quantity'", conn);
            cmd.Parameters.AddWithValue("F", farmId);
            var map = new Dictionary<int, string>();
            using (var r = await cmd.ExecuteReaderAsync())
                while (await r.ReadAsync()) map[r.GetInt32(0)] = r.GetString(1);
            foreach (var p in list)
                if (map.TryGetValue(p.GenericProductId, out var m)) p.TrackingMethod = m;
        }

        public async Task<GenericProductModel?> GetByIdAsync(int id, string farmId)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT * FROM spgenericproduct_getbyid(p_genericproductid => @GenericProductId::int, p_farmid => @FarmId::text)", conn);
            cmd.Parameters.AddWithValue("@GenericProductId", id);
            cmd.Parameters.AddWithValue("@FarmId", farmId);

            await conn.OpenAsync();
            GenericProductModel? m;
            using (var reader = await cmd.ExecuteReaderAsync())
                m = await reader.ReadAsync() ? ReadProduct(reader) : null;
            if (m is not null) await AttachTrackingAsync(conn, farmId, new List<GenericProductModel> { m });
            return m;
        }

        public async Task<int> InsertAsync(GenericProductModel m)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericproduct_insert(" +
                "p_farmid => @FarmId::text, p_genericproductcategoryid => @GenericProductCategoryId::int, " +
                "p_productname => @ProductName::text, p_sku => @SKU::text, p_barcode => @Barcode::text, " +
                "p_description => @Description::text, p_unitofmeasure => @UnitOfMeasure::text, " +
                "p_purchaseunit => @PurchaseUnit::text, p_salesunit => @SalesUnit::text, " +
                "p_costprice => @CostPrice::numeric, p_sellingprice => @SellingPrice::numeric, " +
                "p_wholesaleprice => @WholesalePrice::numeric, p_retailprice => @RetailPrice::numeric, " +
                "p_openingstock => @OpeningStock::numeric, p_minimumstockalert => @MinimumStockAlert::numeric, " +
                "p_trackinventory => @TrackInventory::boolean, p_supplierid => @SupplierId::int, " +
                "p_itemtype => @ItemType::text, p_cansell => @CanSell::boolean, " +
                "p_canuseinproduction => @CanUseInProduction::boolean, p_canuseinternally => @CanUseInternally::boolean, " +
                "p_isactive => @IsActive::boolean, p_notes => @Notes::text, " +
                "p_expirydate => @ExpiryDate::date, p_trackexpiry => @TrackExpiry::boolean, " +
                "p_createdby => @CreatedBy::text, p_imageurl => @ImageUrl::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", m.FarmId);
            cmd.Parameters.AddWithValue("@GenericProductCategoryId", (object?)m.GenericProductCategoryId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@ProductName", m.ProductName);
            cmd.Parameters.AddWithValue("@SKU", (object?)m.SKU ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Barcode", (object?)m.Barcode ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Description", (object?)m.Description ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@UnitOfMeasure", (object?)m.UnitOfMeasure ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@PurchaseUnit", (object?)m.PurchaseUnit ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@SalesUnit", (object?)m.SalesUnit ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@CostPrice", m.CostPrice);
            cmd.Parameters.AddWithValue("@SellingPrice", m.SellingPrice);
            cmd.Parameters.AddWithValue("@WholesalePrice", (object?)m.WholesalePrice ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@RetailPrice", (object?)m.RetailPrice ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@OpeningStock", m.OpeningStock);
            cmd.Parameters.AddWithValue("@MinimumStockAlert", m.MinimumStockAlert);
            cmd.Parameters.AddWithValue("@TrackInventory", m.TrackInventory);
            cmd.Parameters.AddWithValue("@SupplierId", (object?)m.SupplierId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@ItemType", m.ItemType ?? "Product");
            cmd.Parameters.AddWithValue("@CanSell", m.CanSell);
            cmd.Parameters.AddWithValue("@CanUseInProduction", m.CanUseInProduction);
            cmd.Parameters.AddWithValue("@CanUseInternally", m.CanUseInternally);
            cmd.Parameters.AddWithValue("@IsActive", m.IsActive);
            cmd.Parameters.AddWithValue("@Notes", (object?)m.Notes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@ExpiryDate", (object?)m.ExpiryDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@TrackExpiry", m.TrackExpiry);
            cmd.Parameters.AddWithValue("@CreatedBy", (object?)m.CreatedBy ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@ImageUrl", (object?)m.ImageUrl ?? DBNull.Value);

            await conn.OpenAsync();
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        public async Task UpdateAsync(GenericProductModel m)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand(
                "SELECT * FROM spgenericproduct_update(" +
                "p_genericproductid => @GenericProductId::int, p_farmid => @FarmId::text, " +
                "p_genericproductcategoryid => @GenericProductCategoryId::int, " +
                "p_productname => @ProductName::text, p_sku => @SKU::text, p_barcode => @Barcode::text, " +
                "p_description => @Description::text, p_unitofmeasure => @UnitOfMeasure::text, " +
                "p_purchaseunit => @PurchaseUnit::text, p_salesunit => @SalesUnit::text, " +
                "p_costprice => @CostPrice::numeric, p_sellingprice => @SellingPrice::numeric, " +
                "p_wholesaleprice => @WholesalePrice::numeric, p_retailprice => @RetailPrice::numeric, " +
                "p_minimumstockalert => @MinimumStockAlert::numeric, " +
                "p_trackinventory => @TrackInventory::boolean, p_supplierid => @SupplierId::int, " +
                "p_itemtype => @ItemType::text, p_cansell => @CanSell::boolean, " +
                "p_canuseinproduction => @CanUseInProduction::boolean, p_canuseinternally => @CanUseInternally::boolean, " +
                "p_isactive => @IsActive::boolean, p_notes => @Notes::text, " +
                "p_expirydate => @ExpiryDate::date, p_trackexpiry => @TrackExpiry::boolean, " +
                "p_updatedby => @UpdatedBy::text, p_imageurl => @ImageUrl::text)", conn);
            cmd.Parameters.AddWithValue("@GenericProductId", m.GenericProductId);
            cmd.Parameters.AddWithValue("@FarmId", m.FarmId);
            cmd.Parameters.AddWithValue("@GenericProductCategoryId", (object?)m.GenericProductCategoryId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@ProductName", m.ProductName);
            cmd.Parameters.AddWithValue("@SKU", (object?)m.SKU ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Barcode", (object?)m.Barcode ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Description", (object?)m.Description ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@UnitOfMeasure", (object?)m.UnitOfMeasure ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@PurchaseUnit", (object?)m.PurchaseUnit ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@SalesUnit", (object?)m.SalesUnit ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@CostPrice", m.CostPrice);
            cmd.Parameters.AddWithValue("@SellingPrice", m.SellingPrice);
            cmd.Parameters.AddWithValue("@WholesalePrice", (object?)m.WholesalePrice ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@RetailPrice", (object?)m.RetailPrice ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@MinimumStockAlert", m.MinimumStockAlert);
            cmd.Parameters.AddWithValue("@TrackInventory", m.TrackInventory);
            cmd.Parameters.AddWithValue("@SupplierId", (object?)m.SupplierId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@ItemType", m.ItemType ?? "Product");
            cmd.Parameters.AddWithValue("@CanSell", m.CanSell);
            cmd.Parameters.AddWithValue("@CanUseInProduction", m.CanUseInProduction);
            cmd.Parameters.AddWithValue("@CanUseInternally", m.CanUseInternally);
            cmd.Parameters.AddWithValue("@IsActive", m.IsActive);
            cmd.Parameters.AddWithValue("@Notes", (object?)m.Notes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@ExpiryDate", (object?)m.ExpiryDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@TrackExpiry", m.TrackExpiry);
            cmd.Parameters.AddWithValue("@UpdatedBy", (object?)m.UpdatedBy ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@ImageUrl", (object?)m.ImageUrl ?? DBNull.Value);

            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task DeleteAsync(int id, string farmId)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT * FROM spgenericproduct_delete(p_genericproductid => @GenericProductId::int, p_farmid => @FarmId::text)", conn);
            cmd.Parameters.AddWithValue("@GenericProductId", id);
            cmd.Parameters.AddWithValue("@FarmId", farmId);

            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        // ====================================================================
        // Capability-filtered queries (migration 441)
        // ====================================================================
        public async Task<List<GenericProductModel>> GetSellableAsync(string farmId)
            => (await GetAllAsync(farmId)).Where(p => p.CanSell).ToList();

        public async Task<List<GenericProductModel>> GetProductionItemsAsync(string farmId)
            => (await GetAllAsync(farmId)).Where(p => p.CanUseInProduction).ToList();

        public async Task<List<GenericProductModel>> GetInternalUseItemsAsync(string farmId)
            => (await GetAllAsync(farmId)).Where(p => p.CanUseInternally).ToList();

        public async Task<List<GenericProductLowStockRowModel>> GetLowStockAsync(string farmId)
        {
            var list = new List<GenericProductLowStockRowModel>();
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT * FROM spgenericproduct_getlowstock(p_farmid => @FarmId::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);

            await conn.OpenAsync();
            using var reader = await cmd.ExecuteReaderAsync();
            while (await reader.ReadAsync())
            {
                list.Add(new GenericProductLowStockRowModel
                {
                    GenericProductId  = reader.GetInt32(reader.GetOrdinal("GenericProductId")),
                    FarmId            = reader.GetString(reader.GetOrdinal("FarmId")),
                    ProductName       = reader.GetString(reader.GetOrdinal("ProductName")),
                    SKU               = reader.IsDBNull(reader.GetOrdinal("SKU")) ? null : reader.GetString(reader.GetOrdinal("SKU")),
                    UnitOfMeasure     = reader.IsDBNull(reader.GetOrdinal("UnitOfMeasure")) ? null : reader.GetString(reader.GetOrdinal("UnitOfMeasure")),
                    CurrentStock      = reader.GetDecimal(reader.GetOrdinal("CurrentStock")),
                    MinimumStockAlert = reader.GetDecimal(reader.GetOrdinal("MinimumStockAlert")),
                    Shortfall         = reader.GetDecimal(reader.GetOrdinal("Shortfall")),
                });
            }
            return list;
        }

        public async Task ReconcileStockAsync(string farmId)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT * FROM spgenericproduct_reconcilestock(p_farmid => @FarmId::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);

            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        // ====================================================================
        // Helpers
        // ====================================================================
        private static GenericProductCategoryModel ReadCategory(NpgsqlDataReader r) => new()
        {
            GenericProductCategoryId = r.GetInt32(r.GetOrdinal("GenericProductCategoryId")),
            FarmId                   = r.GetString(r.GetOrdinal("FarmId")),
            Name                     = r.GetString(r.GetOrdinal("Name")),
            Description              = r.IsDBNull(r.GetOrdinal("Description")) ? null : r.GetString(r.GetOrdinal("Description")),
            IsActive                 = r.GetBoolean(r.GetOrdinal("IsActive")),
            IsDeleted                = r.GetBoolean(r.GetOrdinal("IsDeleted")),
            CreatedAt                = r.GetDateTime(r.GetOrdinal("CreatedAt")),
            UpdatedAt                = r.IsDBNull(r.GetOrdinal("UpdatedAt")) ? null : r.GetDateTime(r.GetOrdinal("UpdatedAt")),
        };

        /// <summary>A column some product queries return and others do not: null when it is missing.</summary>
        private static string? OptionalString(NpgsqlDataReader r, string name)
        {
            for (var i = 0; i < r.FieldCount; i++)
                if (string.Equals(r.GetName(i), name, StringComparison.OrdinalIgnoreCase))
                    return r.IsDBNull(i) ? null : r.GetString(i);
            return null;
        }

        private static GenericProductModel ReadProduct(NpgsqlDataReader r) => new()
        {
            GenericProductId         = r.GetInt32(r.GetOrdinal("GenericProductId")),
            FarmId                   = r.GetString(r.GetOrdinal("FarmId")),
            GenericProductCategoryId = r.IsDBNull(r.GetOrdinal("GenericProductCategoryId")) ? null : r.GetInt32(r.GetOrdinal("GenericProductCategoryId")),
            CategoryName             = r.IsDBNull(r.GetOrdinal("CategoryName")) ? null : r.GetString(r.GetOrdinal("CategoryName")),
            ProductName              = r.GetString(r.GetOrdinal("ProductName")),
            SKU                      = r.IsDBNull(r.GetOrdinal("SKU")) ? null : r.GetString(r.GetOrdinal("SKU")),
            Barcode                  = r.IsDBNull(r.GetOrdinal("Barcode")) ? null : r.GetString(r.GetOrdinal("Barcode")),
            Description              = r.IsDBNull(r.GetOrdinal("Description")) ? null : r.GetString(r.GetOrdinal("Description")),
            UnitOfMeasure            = r.IsDBNull(r.GetOrdinal("UnitOfMeasure")) ? null : r.GetString(r.GetOrdinal("UnitOfMeasure")),
            PurchaseUnit             = r.IsDBNull(r.GetOrdinal("PurchaseUnit")) ? null : r.GetString(r.GetOrdinal("PurchaseUnit")),
            SalesUnit                = r.IsDBNull(r.GetOrdinal("SalesUnit")) ? null : r.GetString(r.GetOrdinal("SalesUnit")),
            CostPrice                = r.GetDecimal(r.GetOrdinal("CostPrice")),
            SellingPrice             = r.GetDecimal(r.GetOrdinal("SellingPrice")),
            WholesalePrice           = r.IsDBNull(r.GetOrdinal("WholesalePrice")) ? null : r.GetDecimal(r.GetOrdinal("WholesalePrice")),
            RetailPrice              = r.IsDBNull(r.GetOrdinal("RetailPrice")) ? null : r.GetDecimal(r.GetOrdinal("RetailPrice")),
            OpeningStock             = r.GetDecimal(r.GetOrdinal("OpeningStock")),
            CurrentStock             = r.GetDecimal(r.GetOrdinal("CurrentStock")),
            MinimumStockAlert        = r.GetDecimal(r.GetOrdinal("MinimumStockAlert")),
            TrackInventory           = r.GetBoolean(r.GetOrdinal("TrackInventory")),
            SupplierId               = r.IsDBNull(r.GetOrdinal("SupplierId")) ? null : r.GetInt32(r.GetOrdinal("SupplierId")),
            ItemType                 = r.IsDBNull(r.GetOrdinal("ItemType")) ? "Product" : r.GetString(r.GetOrdinal("ItemType")),
            CanSell                  = r.GetBoolean(r.GetOrdinal("CanSell")),
            CanUseInProduction       = r.GetBoolean(r.GetOrdinal("CanUseInProduction")),
            CanUseInternally         = r.GetBoolean(r.GetOrdinal("CanUseInternally")),
            IsActive                 = r.GetBoolean(r.GetOrdinal("IsActive")),
            IsDeleted                = r.GetBoolean(r.GetOrdinal("IsDeleted")),
            Notes                    = r.IsDBNull(r.GetOrdinal("Notes")) ? null : r.GetString(r.GetOrdinal("Notes")),
            ExpiryDate               = r.IsDBNull(r.GetOrdinal("ExpiryDate")) ? null : r.GetDateTime(r.GetOrdinal("ExpiryDate")),
            TrackExpiry              = r.GetBoolean(r.GetOrdinal("TrackExpiry")),
            CreatedBy                = r.IsDBNull(r.GetOrdinal("CreatedBy")) ? null : r.GetString(r.GetOrdinal("CreatedBy")),
            CreatedAt                = r.GetDateTime(r.GetOrdinal("CreatedAt")),
            UpdatedAt                = r.IsDBNull(r.GetOrdinal("UpdatedAt")) ? null : r.GetDateTime(r.GetOrdinal("UpdatedAt")),
            UpdatedBy                = r.IsDBNull(r.GetOrdinal("UpdatedBy")) ? null : r.GetString(r.GetOrdinal("UpdatedBy")),
            ImageUrl                 = r.IsDBNull(r.GetOrdinal("ImageUrl")) ? null : r.GetString(r.GetOrdinal("ImageUrl")),
            // 572: only spgenericproduct_getall returns RecognitionPolicy; getbyid (used after every create) does not.
            RecognitionPolicy        = OptionalString(r, "RecognitionPolicy"),
        };

        // ====================================================================
        // UOM conversions (migration 364)
        // ====================================================================
        public async Task<List<GenericUomConversionModel>> GetUomConversionsAsync(string farmId, int? productId)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT * FROM spgenericuomconversion_list(@p_farmid, @p_productid)";
            cmd.Parameters.AddWithValue("p_farmid", farmId);
            cmd.Parameters.AddWithValue("p_productid", (object?)productId ?? DBNull.Value);

            var list = new List<GenericUomConversionModel>();
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
            {
                list.Add(new GenericUomConversionModel
                {
                    GenericUomConversionId = r.GetInt32(r.GetOrdinal("genericuomconversionid")),
                    FarmId = r.GetString(r.GetOrdinal("farmid")),
                    GenericProductId = r.IsDBNull(r.GetOrdinal("genericproductid")) ? null : r.GetInt32(r.GetOrdinal("genericproductid")),
                    FromUnit = r.GetString(r.GetOrdinal("fromunit")),
                    ToUnit = r.GetString(r.GetOrdinal("tounit")),
                    ConversionFactor = r.GetDecimal(r.GetOrdinal("conversionfactor")),
                    IsActive = r.GetBoolean(r.GetOrdinal("isactive")),
                });
            }
            return list;
        }

        public async Task<int> UpsertUomConversionAsync(string farmId, int? productId, string fromUnit, string toUnit, decimal factor)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT spgenericuomconversion_upsert(@p_farmid, @p_productid, @p_fromunit, @p_tounit, @p_factor)";
            cmd.Parameters.AddWithValue("p_farmid", farmId);
            cmd.Parameters.AddWithValue("p_productid", (object?)productId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("p_fromunit", fromUnit);
            cmd.Parameters.AddWithValue("p_tounit", toUnit);
            cmd.Parameters.AddWithValue("p_factor", factor);
            return (int)(await cmd.ExecuteScalarAsync())!;
        }

        public async Task DeleteUomConversionAsync(int id, string farmId)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT spgenericuomconversion_delete(@p_id, @p_farmid)";
            cmd.Parameters.AddWithValue("p_id", id);
            cmd.Parameters.AddWithValue("p_farmid", farmId);
            await cmd.ExecuteNonQueryAsync();
        }

        // ====================================================================
        // Units of Measure (migration 492)
        // ====================================================================

        public async Task<List<GenericUnitOfMeasureModel>> GetUnitsAsync(string farmId)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT * FROM spgenericuom_getall(@p_farmid)";
            cmd.Parameters.AddWithValue("p_farmid", farmId);

            var list = new List<GenericUnitOfMeasureModel>();
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
            {
                list.Add(new GenericUnitOfMeasureModel
                {
                    GenericUnitOfMeasureId = r.GetInt32(r.GetOrdinal("genericunitofmeasureid")),
                    FarmId = r.GetString(r.GetOrdinal("farmid")),
                    UnitName = r.GetString(r.GetOrdinal("unitname")),
                    UnitAbbreviation = r.IsDBNull(r.GetOrdinal("unitabbreviation")) ? null : r.GetString(r.GetOrdinal("unitabbreviation")),
                    IsActive = r.GetBoolean(r.GetOrdinal("isactive")),
                    CreatedAt = r.GetDateTime(r.GetOrdinal("createdat")),
                });
            }
            return list;
        }

        public async Task<int> UpsertUnitAsync(string farmId, string unitName, string? abbreviation)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT spgenericuom_upsert(@p_farmid, @p_unitname, @p_unitabbreviation)";
            cmd.Parameters.AddWithValue("p_farmid", farmId);
            cmd.Parameters.AddWithValue("p_unitname", unitName);
            cmd.Parameters.AddWithValue("p_unitabbreviation", (object?)abbreviation ?? DBNull.Value);
            return (int)(await cmd.ExecuteScalarAsync())!;
        }

        public async Task DeleteUnitAsync(int id, string farmId)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT spgenericuom_delete(@p_id, @p_farmid)";
            cmd.Parameters.AddWithValue("p_id", id);
            cmd.Parameters.AddWithValue("p_farmid", farmId);
            await cmd.ExecuteNonQueryAsync();
        }
    }
}
