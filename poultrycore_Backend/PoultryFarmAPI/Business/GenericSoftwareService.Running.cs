// Generic SaaS / software company, Group 5 (migration 739): hosting and domains, the outage log,
// reports and the overview. Same way of working as GenericSoftwareService.cs: every rule is in the
// spgenericsoftware_* functions. Money moves only in PayHosting: one normal Generic expense, made
// inside the database.

using System.Text.Json;

namespace PoultryFarmAPIWeb.Business
{
    public partial interface IGenericSoftwareService
    {
        Task<string> ListHostingAsync(string farmId);
        Task<string> GetHostingAsync(string farmId, int id);
        Task<int> SaveHostingAsync(string farmId, int? id, JsonElement data, string? by);
        Task ActOnHostingAsync(string farmId, int id, string action, JsonElement data, string? by);
        Task DeleteHostingAsync(string farmId, int id);
        Task<int> PayHostingAsync(string farmId, int id, JsonElement data, string? by);
        Task LinkHostingAsync(string farmId, int id, JsonElement data, string? by);
        Task<int> SellHostingAsync(string farmId, int id, JsonElement data, string? by);
        Task<string> HostingSalesAsync(string farmId, int? id);
        Task<int> CheckBackupAsync(string farmId, int id, JsonElement data, string? by);

        Task<string> OutageLookupsAsync(string farmId);
        Task<string> ListOutagesAsync(string farmId, int days);
        Task<string> GetOutageAsync(string farmId, int id);
        Task<int> SaveOutageAsync(string farmId, int? id, JsonElement data, string? by);
        Task UpdateOutageAsync(string farmId, int id, JsonElement data, string? by);
        Task LinkOutageTicketAsync(string farmId, int id, int ticketId, bool linked);
        Task DeleteOutageAsync(string farmId, int id);

        Task<string> RunningAsync(string farmId, string kind, int id);
        Task<string> ReportAsync(string farmId, string name, DateOnly from, DateOnly to);
        Task<string> OverviewAsync(string farmId);
        Task<string> OverviewWorkAsync(string farmId);
        Task<string> OverviewHostingAsync(string farmId);
    }

    public partial class GenericSoftwareService
    {
        // ---- Hosting and domains ----
        public Task<string> ListHostingAsync(string farmId) => JsonAsync("hosting_list", farmId);
        public Task<string> GetHostingAsync(string farmId, int id) => JsonAsync("hosting_get", farmId, I("i", id));
        public Task<int> SaveHostingAsync(string farmId, int? id, JsonElement data, string? by) => IntAsync("hosting_save", farmId, I("i", id), J("d", data), T("b", by));
        public Task ActOnHostingAsync(string farmId, int id, string action, JsonElement data, string? by) => CallAsync("hosting_act", farmId, I("i", id), T("a", action), J("d", data), T("b", by));
        public Task DeleteHostingAsync(string farmId, int id) => CallAsync("hosting_delete", farmId, I("i", id));
        public Task LinkHostingAsync(string farmId, int id, JsonElement data, string? by) => CallAsync("hosting_link", farmId, I("i", id), J("d", data), T("b", by));
        public Task<int> SellHostingAsync(string farmId, int id, JsonElement data, string? by) => IntAsync("hosting_sell", farmId, I("i", id), J("d", data), T("b", by));
        public Task<string> HostingSalesAsync(string farmId, int? id) => JsonAsync("hosting_sales", farmId, I("i", id));
        public Task<int> PayHostingAsync(string farmId, int id, JsonElement data, string? by) => IntAsync("hosting_pay", farmId, I("i", id), J("d", data), T("b", by));
        public Task<int> CheckBackupAsync(string farmId, int id, JsonElement data, string? by) => IntAsync("hosting_check", farmId, I("i", id), J("d", data), T("b", by));

        // ---- Outage log ----
        public Task<string> OutageLookupsAsync(string farmId) => JsonAsync("outage_lookups", farmId);
        public Task<string> ListOutagesAsync(string farmId, int days) => JsonAsync("outage_list", farmId, I("d", days));
        public Task<string> GetOutageAsync(string farmId, int id) => JsonAsync("outage_get", farmId, I("i", id));
        public Task<int> SaveOutageAsync(string farmId, int? id, JsonElement data, string? by) => IntAsync("outage_save", farmId, I("i", id), J("d", data), T("b", by));
        public Task UpdateOutageAsync(string farmId, int id, JsonElement data, string? by) => CallAsync("outage_update", farmId, I("i", id), J("d", data), T("b", by));
        public Task LinkOutageTicketAsync(string farmId, int id, int ticketId, bool linked) => CallAsync("outage_ticket", farmId, I("i", id), I("t", ticketId), B("l", linked));
        public Task DeleteOutageAsync(string farmId, int id) => CallAsync("outage_delete", farmId, I("i", id));

        // ---- Reports and overview ----
        public Task<string> RunningAsync(string farmId, string kind, int id) => JsonAsync("running", farmId, T("k", kind), I("i", id));
        public Task<string> ReportAsync(string farmId, string name, DateOnly from, DateOnly to) => JsonAsync("report", farmId, T("n", name), D("a", from), D("z", to));
        public Task<string> OverviewAsync(string farmId) => JsonAsync("overview", farmId);
        public Task<string> OverviewWorkAsync(string farmId) => JsonAsync("overview_work", farmId);
        public Task<string> OverviewHostingAsync(string farmId) => JsonAsync("overview_hosting", farmId);
    }
}
