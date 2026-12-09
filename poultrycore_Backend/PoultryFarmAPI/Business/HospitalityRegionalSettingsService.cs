// Hotel and Restaurant regional settings (migration 615): the company's base
// currency, its display symbol, its business time zone and its first day of
// week, read and saved as one unit for the Hotel Company setup and Restaurant
// Setup pages. The same shape as Generic's (GenericRegionalSettingsService,
// whose model classes it reuses so the web reads both the same way).
//
// All rules live in the SQL (sphospitalityregional_save). This file only sends
// parameters and maps rows. Generic, Poultry and Water do not use it.

using Npgsql;

namespace PoultryFarmAPIWeb.Business
{
    public interface IHospitalityRegionalSettingsService
    {
        Task<GenericRegionalSettingsModel?> GetAsync(string farmId);
        Task SaveAsync(string farmId, GenericRegionalSettingsSaveRequest req, string? changedBy);
        Task<IReadOnlyList<GenericRegionalHistoryItem>> GetHistoryAsync(string farmId, int take);
    }

    public class HospitalityRegionalSettingsService : IHospitalityRegionalSettingsService
    {
        private readonly string _cs;
        public HospitalityRegionalSettingsService(string cs) => _cs = cs;

        public async Task<GenericRegionalSettingsModel?> GetAsync(string farmId)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            GenericRegionalSettingsModel? m = null;
            await using (var cmd = new NpgsqlCommand("SELECT * FROM sphospitalityregional_get(p_farmid => @F::text)", c))
            {
                cmd.Parameters.AddWithValue("@F", farmId);
                await using var r = await cmd.ExecuteReaderAsync();
                if (await r.ReadAsync())
                {
                    m = new GenericRegionalSettingsModel
                    {
                        FarmId = r.GetString(r.GetOrdinal("farmid")),
                        CurrencyCode = r.GetString(r.GetOrdinal("currencycode")),
                        CurrencySymbol = r.GetString(r.GetOrdinal("currencysymbol")),
                        ShowCurrencySymbol = r.GetBoolean(r.GetOrdinal("showcurrencysymbol")),
                        TimeZoneId = r.GetString(r.GetOrdinal("timezoneid")),
                        TimeZoneConfirmed = r.GetBoolean(r.GetOrdinal("timezoneconfirmed")),
                        FirstDayOfWeek = r.GetInt16(r.GetOrdinal("firstdayofweek")),
                        BusinessDate = r.GetDateTime(r.GetOrdinal("businessdate")).ToString("yyyy-MM-dd"),
                        CompanyLocalNow = r.GetDateTime(r.GetOrdinal("companylocalnow")).ToString("yyyy-MM-dd'T'HH:mm:ss"),
                        UtcOffsetMinutes = r.GetInt32(r.GetOrdinal("utcoffsetminutes")),
                        CurrencyLocked = r.GetBoolean(r.GetOrdinal("currencylocked")),
                        HasSetupAmounts = r.GetBoolean(r.GetOrdinal("hassetupamounts")),
                    };
                }
            }
            if (m is null) return null;

            await using (var cmd = new NpgsqlCommand("SELECT * FROM fnhospitalitycompany_financialactivity(p_farmid => @F::text)", c))
            {
                cmd.Parameters.AddWithValue("@F", farmId);
                await using var r = await cmd.ExecuteReaderAsync();
                while (await r.ReadAsync())
                {
                    m.Activity.Add(new GenericFinancialActivityItem
                    {
                        Category = r.GetString(0),
                        Source = r.GetString(1),
                        Records = r.GetInt64(2),
                    });
                }
            }
            return m;
        }

        public async Task SaveAsync(string farmId, GenericRegionalSettingsSaveRequest q, string? changedBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var tx = await c.BeginTransactionAsync();
            await using (var cmd = new NpgsqlCommand(
                "SELECT sphospitalityregional_save(p_farmid => @F::text, p_currencycode => @Code::text, " +
                "p_currencysymbol => @Sym::text, p_showsymbol => @Show::boolean, p_timezoneid => @Tz::text, " +
                "p_firstdayofweek => @Dow::smallint, p_changedby => @By::text, p_note => @Note::text)", c, tx))
            {
                cmd.Parameters.AddWithValue("@F", farmId);
                cmd.Parameters.AddWithValue("@Code", q.CurrencyCode ?? "");
                cmd.Parameters.AddWithValue("@Sym", (object?)q.CurrencySymbol ?? DBNull.Value);
                cmd.Parameters.AddWithValue("@Show", q.ShowCurrencySymbol);
                cmd.Parameters.AddWithValue("@Tz", (object?)q.TimeZoneId ?? DBNull.Value);
                cmd.Parameters.AddWithValue("@Dow", q.FirstDayOfWeek.HasValue ? (object)(short)q.FirstDayOfWeek.Value : DBNull.Value);
                cmd.Parameters.AddWithValue("@By", (object?)changedBy ?? DBNull.Value);
                cmd.Parameters.AddWithValue("@Note", (object?)q.Note ?? DBNull.Value);
                await cmd.ExecuteNonQueryAsync();
            }
            await tx.CommitAsync();
        }

        public async Task<IReadOnlyList<GenericRegionalHistoryItem>> GetHistoryAsync(string farmId, int take)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT hospitalityregionalsettingshistoryid, changekind, oldvalue, newvalue, note, changedby, changedatutc " +
                "FROM hospitalityregionalsettingshistory WHERE lower(farmid) = lower(@F) " +
                "ORDER BY changedatutc DESC, hospitalityregionalsettingshistoryid DESC LIMIT @Take", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Take", Math.Clamp(take, 1, 200));
            await using var r = await cmd.ExecuteReaderAsync();
            var list = new List<GenericRegionalHistoryItem>();
            while (await r.ReadAsync())
            {
                list.Add(new GenericRegionalHistoryItem
                {
                    Id = r.GetInt64(0),
                    ChangeKind = r.GetString(1),
                    OldValue = r.IsDBNull(2) ? null : r.GetString(2),
                    NewValue = r.IsDBNull(3) ? null : r.GetString(3),
                    Note = r.IsDBNull(4) ? null : r.GetString(4),
                    ChangedBy = r.IsDBNull(5) ? null : r.GetString(5),
                    ChangedAtUtc = DateTime.SpecifyKind(r.GetDateTime(6), DateTimeKind.Utc),
                });
            }
            return list;
        }
    }
}
