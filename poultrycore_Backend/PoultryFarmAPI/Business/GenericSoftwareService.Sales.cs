// Generic SaaS / software company, Group 4 (migration 738): leads and demos, resellers and their
// commission, the win-back list and quotes. Same way of working as GenericSoftwareService.cs: every
// rule is in the spgenericsoftware_* functions. Money moves only in BillQuote (one normal Generic
// sale) and PayCommission (one normal Generic expense), both inside the database.

using System.Text.Json;

namespace PoultryFarmAPIWeb.Business
{
    public partial interface IGenericSoftwareService
    {
        Task<string> SalesLookupsAsync(string farmId);
        Task<string> ListLeadsAsync(string farmId, int days);
        Task<string> GetLeadAsync(string farmId, int id);
        Task<int> SaveLeadAsync(string farmId, int? id, JsonElement data, string? by);
        Task<int> NoteLeadAsync(string farmId, int id, JsonElement data, string? by);
        Task<int> SaveDemoAsync(string farmId, int id, JsonElement data, string? by);
        Task<int> SaveClientDemoAsync(string farmId, int customerId, JsonElement data, string? by);
        Task ActOnLeadAsync(string farmId, int id, string action, JsonElement data, string? by);
        Task DeleteLeadAsync(string farmId, int id);

        Task<string> ListResellersAsync(string farmId);
        Task<int> SaveResellerAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeleteResellerAsync(string farmId, int id);
        Task<int> SaveCommissionAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeleteCommissionAsync(string farmId, int id);
        Task<int> PayCommissionAsync(string farmId, int id, JsonElement data, string? by);

        Task<string> ListLeaversAsync(string farmId);
        Task<int> SaveLeaverAsync(string farmId, int? id, JsonElement data, string? by);

        Task<string> ListQuotesAsync(string farmId);
        Task<string> GetQuoteAsync(string farmId, int id);
        Task<int> SaveQuoteAsync(string farmId, int? id, JsonElement data, string? by);
        Task ActOnQuoteAsync(string farmId, int id, string action, JsonElement data, string? by);
        Task<int> NewQuoteVersionAsync(string farmId, int id, string? by);
        Task DeleteQuoteAsync(string farmId, int id);
        Task<int> QuoteProjectAsync(string farmId, int id, JsonElement data, string? by);
        Task<string> BillQuoteAsync(string farmId, int id, string? by);
        Task<string> ClientSalesAsync(string farmId, int customerId);
    }

    public partial class GenericSoftwareService
    {
        // ---- Leads and demos ----
        public Task<string> SalesLookupsAsync(string farmId) => JsonAsync("sales_lookups", farmId);
        public Task<string> ListLeadsAsync(string farmId, int days) => JsonAsync("lead_list", farmId, I("d", days));
        public Task<string> GetLeadAsync(string farmId, int id) => JsonAsync("lead_get", farmId, I("i", id));
        public Task<int> SaveLeadAsync(string farmId, int? id, JsonElement data, string? by) => IntAsync("lead_save", farmId, I("i", id), J("d", data), T("b", by));
        public Task<int> NoteLeadAsync(string farmId, int id, JsonElement data, string? by) => IntAsync("lead_note", farmId, I("i", id), J("d", data), T("b", by));
        public Task<int> SaveDemoAsync(string farmId, int id, JsonElement data, string? by) => IntAsync("lead_demo", farmId, I("i", id), J("d", data), T("b", by));
        public Task<int> SaveClientDemoAsync(string farmId, int customerId, JsonElement data, string? by) => IntAsync("client_demo", farmId, I("i", customerId), J("d", data), T("b", by));
        public Task ActOnLeadAsync(string farmId, int id, string action, JsonElement data, string? by) => CallAsync("lead_act", farmId, I("i", id), T("a", action), J("d", data), T("b", by));
        public Task DeleteLeadAsync(string farmId, int id) => CallAsync("lead_delete", farmId, I("i", id));

        // ---- Resellers and commission ----
        public Task<string> ListResellersAsync(string farmId) => JsonAsync("reseller_list", farmId);
        public Task<int> SaveResellerAsync(string farmId, int? id, JsonElement data, string? by) => IntAsync("reseller_save", farmId, I("i", id), J("d", data), T("b", by));
        public Task DeleteResellerAsync(string farmId, int id) => CallAsync("reseller_delete", farmId, I("i", id));
        public Task<int> SaveCommissionAsync(string farmId, int? id, JsonElement data, string? by) => IntAsync("commission_save", farmId, I("i", id), J("d", data), T("b", by));
        public Task DeleteCommissionAsync(string farmId, int id) => CallAsync("commission_delete", farmId, I("i", id));
        public Task<int> PayCommissionAsync(string farmId, int id, JsonElement data, string? by) => IntAsync("commission_pay", farmId, I("i", id), J("d", data), T("b", by));

        // ---- Win-back list ----
        public Task<string> ListLeaversAsync(string farmId) => JsonAsync("leaver_list", farmId);
        public Task<int> SaveLeaverAsync(string farmId, int? id, JsonElement data, string? by) => IntAsync("leaver_save", farmId, I("i", id), J("d", data), T("b", by));

        // ---- Quotes ----
        public Task<string> ListQuotesAsync(string farmId) => JsonAsync("quote_list", farmId);
        public Task<string> GetQuoteAsync(string farmId, int id) => JsonAsync("quote_get", farmId, I("i", id));
        public Task<int> SaveQuoteAsync(string farmId, int? id, JsonElement data, string? by) => IntAsync("quote_save", farmId, I("i", id), J("d", data), T("b", by));
        public Task ActOnQuoteAsync(string farmId, int id, string action, JsonElement data, string? by) => CallAsync("quote_act", farmId, I("i", id), T("a", action), J("d", data), T("b", by));
        public Task<int> NewQuoteVersionAsync(string farmId, int id, string? by) => IntAsync("quote_newversion", farmId, I("i", id), T("b", by));
        public Task DeleteQuoteAsync(string farmId, int id) => CallAsync("quote_delete", farmId, I("i", id));
        public Task<int> QuoteProjectAsync(string farmId, int id, JsonElement data, string? by) => IntAsync("quote_project", farmId, I("i", id), J("d", data), T("b", by));
        public Task<string> BillQuoteAsync(string farmId, int id, string? by) => JsonAsync("quote_bill", farmId, I("i", id), T("b", by));
        public Task<string> ClientSalesAsync(string farmId, int customerId) => JsonAsync("client_sales", farmId, I("i", customerId));
    }
}
