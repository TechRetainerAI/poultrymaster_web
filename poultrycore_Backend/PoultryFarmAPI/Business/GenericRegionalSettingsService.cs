// Generic regional settings (migration 587): the company's base currency, its
// display symbol, its business time zone and its first day of week, read and
// saved as one unit for the Generic Business profile page.
//
// All rules live in the SQL (spgenericregional_save): the base-currency lock
// once money is recorded, the GHC -> GHS identifier correction, time zone
// validation (through the shared spcompany_settimezone) and the history rows.
// This file only sends parameters and maps rows, like CompanyTimeService.
//
// Generic only. Poultry, Water, Hotel and Restaurant keep using
// /api/Water/farm-settings and /api/CompanyTime exactly as before.

using Npgsql;

namespace PoultryFarmAPIWeb.Business
{
    public class GenericRegionalSettingsModel
    {
        public string FarmId { get; set; } = "";
        public string CurrencyCode { get; set; } = "GHS";
        public string CurrencySymbol { get; set; } = "GH₵";
        public bool ShowCurrencySymbol { get; set; } = true;
        public string TimeZoneId { get; set; } = "Africa/Accra";
        public bool TimeZoneConfirmed { get; set; }
        /// <summary>0 = Sunday .. 6 = Saturday; 1 (Monday) when never set.</summary>
        public int FirstDayOfWeek { get; set; } = 1;
        /// <summary>Today for this company, yyyy-MM-dd.</summary>
        public string BusinessDate { get; set; } = "";
        /// <summary>The company's wall clock now, yyyy-MM-ddTHH:mm:ss (no offset: it is local).</summary>
        public string CompanyLocalNow { get; set; } = "";
        public int UtcOffsetMinutes { get; set; }
        /// <summary>True once financial records exist: the base currency can no longer change.</summary>
        public bool CurrencyLocked { get; set; }
        /// <summary>True when setup amounts (prices, opening balances) exist: changing currency keeps them as typed.</summary>
        public bool HasSetupAmounts { get; set; }
        public List<GenericFinancialActivityItem> Activity { get; set; } = new();
    }

    public class GenericFinancialActivityItem
    {
        public string Category { get; set; } = "";
        public string Source { get; set; } = "";
        public long Records { get; set; }
    }

    public class GenericRegionalSettingsSaveRequest
    {
        public string CurrencyCode { get; set; } = "";
        public string? CurrencySymbol { get; set; }
        public bool ShowCurrencySymbol { get; set; } = true;
        public string? TimeZoneId { get; set; }
        public int? FirstDayOfWeek { get; set; }
        public string? Note { get; set; }
    }

    public class GenericRegionalHistoryItem
    {
        public long Id { get; set; }
        public string ChangeKind { get; set; } = "";
        public string? OldValue { get; set; }
        public string? NewValue { get; set; }
        public string? Note { get; set; }
        public string? ChangedBy { get; set; }
        public DateTime ChangedAtUtc { get; set; }
    }

    public interface IGenericRegionalSettingsService
    {
        Task<GenericRegionalSettingsModel?> GetAsync(string farmId);
        Task SaveAsync(string farmId, GenericRegionalSettingsSaveRequest req, string? changedBy);
        Task<IReadOnlyList<GenericRegionalHistoryItem>> GetHistoryAsync(string farmId, int take);
    }

    public class GenericRegionalSettingsService : IGenericRegionalSettingsService
    {
        private readonly string _cs;
        public GenericRegionalSettingsService(string cs) => _cs = cs;

        public async Task<GenericRegionalSettingsModel?> GetAsync(string farmId)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            GenericRegionalSettingsModel? m = null;
            await using (var cmd = new NpgsqlCommand("SELECT * FROM spgenericregional_get(p_farmid => @F::text)", c))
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
                        // Strings, not DateTime: a date-only value must not pick up a
                        // time or a zone on its way to the browser.
                        BusinessDate = r.GetDateTime(r.GetOrdinal("businessdate")).ToString("yyyy-MM-dd"),
                        CompanyLocalNow = r.GetDateTime(r.GetOrdinal("companylocalnow")).ToString("yyyy-MM-dd'T'HH:mm:ss"),
                        UtcOffsetMinutes = r.GetInt32(r.GetOrdinal("utcoffsetminutes")),
                        CurrencyLocked = r.GetBoolean(r.GetOrdinal("currencylocked")),
                        HasSetupAmounts = r.GetBoolean(r.GetOrdinal("hassetupamounts")),
                    };
                }
            }
            if (m is null) return null;

            await using (var cmd = new NpgsqlCommand("SELECT * FROM fngenericcompany_financialactivity(p_farmid => @F::text)", c))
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
                "SELECT spgenericregional_save(p_farmid => @F::text, p_currencycode => @Code::text, " +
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
                "SELECT genericregionalsettingshistoryid, changekind, oldvalue, newvalue, note, changedby, changedatutc " +
                "FROM genericregionalsettingshistory WHERE lower(farmid) = lower(@F) " +
                "ORDER BY changedatutc DESC, genericregionalsettingshistoryid DESC LIMIT @Take", c);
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
