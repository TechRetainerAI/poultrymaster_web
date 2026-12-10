using System.Text.Json;

namespace PoultryFarmAPIWeb.Business
{
    public interface ICurrencyConverter
    {
        /// <summary>Units of <paramref name="to"/> per 1 unit of <paramref name="from"/>,
        /// at the latest live rate. Returns 1 for same-currency, 0 if unavailable.</summary>
        Task<decimal> GetRateAsync(string from, string to);

        /// <summary>Convert an amount between currencies; returns null if no rate is available.</summary>
        Task<decimal?> ConvertAsync(decimal amount, string from, string to);

        /// <summary>Every currency the live feed can price in (ISO codes, sorted). Never hard-coded.</summary>
        Task<IReadOnlyList<string>> SupportedCurrenciesAsync();
    }

    /// <summary>
    /// Live currency conversion for platform billing (James, 2026-12-09). Rates come
    /// from the free open.er-api.com feed, cached per base currency for an hour so a
    /// pricing read is not a network round-trip. Multi-currency pricing converts the
    /// GHS base price book to whatever market the customer is on, so switching market
    /// (GH→NG→US→…) reprices without a per-country price book.
    /// </summary>
    public sealed class CurrencyConverter : ICurrencyConverter
    {
        private static readonly HttpClient _http = new()
        {
            BaseAddress = new Uri("https://open.er-api.com/"),
            Timeout = TimeSpan.FromSeconds(8),
        };
        // base currency -> (rates table, fetched-at). Shared across the process.
        private static readonly Dictionary<string, (Dictionary<string, decimal> Rates, DateTime At)> _cache
            = new(StringComparer.OrdinalIgnoreCase);
        private static readonly SemaphoreSlim _gate = new(1, 1);
        private static readonly TimeSpan _ttl = TimeSpan.FromHours(1);

        private readonly ILogger<CurrencyConverter> _log;
        public CurrencyConverter(ILogger<CurrencyConverter> log) => _log = log;

        public async Task<decimal> GetRateAsync(string from, string to)
        {
            if (string.IsNullOrWhiteSpace(from) || string.IsNullOrWhiteSpace(to)) return 0m;
            from = from.Trim().ToUpperInvariant();
            to = to.Trim().ToUpperInvariant();
            if (from == to) return 1m;

            var table = await GetTableAsync(from);
            if (table != null && table.TryGetValue(to, out var rate) && rate > 0) return rate;
            return 0m;
        }

        public async Task<decimal?> ConvertAsync(decimal amount, string from, string to)
        {
            var rate = await GetRateAsync(from, to);
            return rate > 0 ? amount * rate : (decimal?)null;
        }

        public async Task<IReadOnlyList<string>> SupportedCurrenciesAsync()
        {
            var table = await GetTableAsync("GHS");
            var set = new SortedSet<string>(StringComparer.OrdinalIgnoreCase) { "GHS" };
            if (table != null)
                foreach (var k in table.Keys) set.Add(k.ToUpperInvariant());
            return set.ToList();
        }

        private async Task<Dictionary<string, decimal>?> GetTableAsync(string baseCurrency)
        {
            lock (_cache)
            {
                if (_cache.TryGetValue(baseCurrency, out var hit) && DateTime.UtcNow - hit.At < _ttl)
                    return hit.Rates;
            }

            await _gate.WaitAsync();
            try
            {
                lock (_cache)
                {
                    if (_cache.TryGetValue(baseCurrency, out var hit) && DateTime.UtcNow - hit.At < _ttl)
                        return hit.Rates;
                }

                using var resp = await _http.GetAsync($"v6/latest/{baseCurrency}");
                var body = await resp.Content.ReadAsStringAsync();
                if (!resp.IsSuccessStatusCode)
                {
                    _log.LogWarning("FX rate fetch for {Base} returned {Status}", baseCurrency, (int)resp.StatusCode);
                    return StaleOrNull(baseCurrency);
                }

                using var doc = JsonDocument.Parse(body);
                var root = doc.RootElement;
                if (!root.TryGetProperty("result", out var res) || res.GetString() != "success"
                    || !root.TryGetProperty("rates", out var rates))
                {
                    _log.LogWarning("FX rate feed for {Base} was not usable", baseCurrency);
                    return StaleOrNull(baseCurrency);
                }

                var table = new Dictionary<string, decimal>(StringComparer.OrdinalIgnoreCase);
                foreach (var p in rates.EnumerateObject())
                    if (p.Value.ValueKind == JsonValueKind.Number && p.Value.TryGetDecimal(out var v))
                        table[p.Name] = v;

                lock (_cache) { _cache[baseCurrency] = (table, DateTime.UtcNow); }
                return table;
            }
            catch (Exception ex)
            {
                _log.LogWarning(ex, "FX rate fetch for {Base} failed", baseCurrency);
                return StaleOrNull(baseCurrency);
            }
            finally
            {
                _gate.Release();
            }
        }

        // On a feed failure, keep using the last table we had (even if past TTL)
        // rather than drop multi-currency pricing entirely.
        private static Dictionary<string, decimal>? StaleOrNull(string baseCurrency)
        {
            lock (_cache)
                return _cache.TryGetValue(baseCurrency, out var hit) ? hit.Rates : null;
        }
    }
}
