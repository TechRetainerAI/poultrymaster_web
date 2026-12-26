// Company logo (743): the picture printed on a company's receipts and invoices.

using Npgsql;

namespace PoultryFarmAPIWeb.Business
{
    public interface ICompanyLogoService
    {
        /// <summary>The logo as a data URL, or null when the company has none.</summary>
        Task<string?> GetAsync(string farmId);
        Task SetAsync(string farmId, string imageUrl, string? updatedBy);
        Task RemoveAsync(string farmId);
    }

    public class CompanyLogoService : ICompanyLogoService
    {
        /// <summary>Same limit as the table's CHECK (characters of the data URL).</summary>
        public const int MaxLength = 700_000;

        private readonly string _cs;
        public CompanyLogoService(string cs) => _cs = cs;

        public async Task<string?> GetAsync(string farmId)
        {
            await using var c = new NpgsqlConnection(_cs);
            await using var cmd = new NpgsqlCommand("SELECT imageurl FROM spcompany_logo(p_farmid => @FarmId::text)", c);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            await c.OpenAsync();
            return await cmd.ExecuteScalarAsync() as string;
        }

        public async Task SetAsync(string farmId, string imageUrl, string? updatedBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await using var cmd = new NpgsqlCommand(
                "SELECT spcompany_setlogo(p_farmid => @FarmId::text, p_imageurl => @Image::text, p_updatedby => @By::text)", c);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Image", imageUrl);
            cmd.Parameters.AddWithValue("@By", (object?)updatedBy ?? DBNull.Value);
            await c.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task RemoveAsync(string farmId)
        {
            await using var c = new NpgsqlConnection(_cs);
            await using var cmd = new NpgsqlCommand("SELECT spcompany_removelogo(p_farmid => @FarmId::text)", c);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            await c.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        /// <summary>
        /// Null when the picture is acceptable, otherwise what is wrong with it.
        /// Looks at the bytes, not just the label: the value is written into every
        /// printed paper, so it must really be a PNG or JPEG and nothing else.
        /// </summary>
        public static string? Problem(string? imageUrl)
        {
            const string png = "data:image/png;base64,", jpeg = "data:image/jpeg;base64,";
            if (string.IsNullOrWhiteSpace(imageUrl)) return "Choose a picture first.";
            if (imageUrl.Length > MaxLength) return "That picture is too large. Please use a smaller one.";

            var isPng = imageUrl.StartsWith(png, StringComparison.Ordinal);
            if (!isPng && !imageUrl.StartsWith(jpeg, StringComparison.Ordinal))
                return "The logo must be a PNG or JPEG picture.";

            byte[] bytes;
            try { bytes = Convert.FromBase64String(imageUrl[(isPng ? png : jpeg).Length..]); }
            catch (FormatException) { return "That file is not a real picture."; }

            ReadOnlySpan<byte> start = isPng
                ? stackalloc byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A }
                : stackalloc byte[] { 0xFF, 0xD8, 0xFF };
            return bytes.AsSpan().StartsWith(start) ? null : "That file is not a real picture.";
        }
    }
}
