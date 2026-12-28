// Generic SaaS / software company, Group 3 (migration 737): development board, sprints, releases,
// time log and change requests. Same way of working as GenericSoftwareService.cs: every rule is in
// the spgenericsoftware_* functions. Money moves only in ChangeBill (one normal Generic sale) and
// ChangePay (a normal customer payment), both inside the database.

using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    public partial interface IGenericSoftwareService
    {
        Task<string> WorkLookupsAsync(string farmId);
        Task<string> ListItemsAsync(string farmId, int days);
        Task<string> GetItemAsync(string farmId, int id);
        Task<int> SaveItemAsync(string farmId, int? id, JsonElement data, string? by);
        Task MoveItemAsync(string farmId, int id, string? stage, string? by);
        Task BlockItemAsync(string farmId, int id, string? reason, string? by);
        Task TickItemAsync(string farmId, int id, int line, bool done);
        Task<int> CommentItemAsync(string farmId, int id, JsonElement data, string? by);
        Task LinkItemAsync(string farmId, int id, int otherId, bool linked);
        Task VoteItemAsync(string farmId, int id, int? customerId, bool on, string? note, string? by);
        Task DeleteItemAsync(string farmId, int id);
        Task<string> TicketWorkAsync(string farmId, int ticketId);
        Task<int> MakeItemAsync(string farmId, int ticketId, JsonElement data, string? by);
        Task JoinItemAsync(string farmId, int ticketId, int? itemId, bool linked, string? by);

        Task<string> ListSprintsAsync(string farmId);
        Task<int> SaveSprintAsync(string farmId, int? id, JsonElement data, string? by);
        Task StartSprintAsync(string farmId, int id);
        Task CloseSprintAsync(string farmId, int id, int? nextId, string? by);
        Task DeleteSprintAsync(string farmId, int id);

        Task<string> ListReleasesAsync(string farmId);
        Task<string> GetReleaseAsync(string farmId, int id);
        Task<int> SaveReleaseAsync(string farmId, int? id, JsonElement data, string? by);
        Task ActOnReleaseAsync(string farmId, int id, string action, JsonElement data, string? by);
        Task DeleteReleaseAsync(string farmId, int id);

        Task<string> TimeWeekAsync(string farmId, string? userId, DateOnly? day);
        Task<int> ConnectMeAsync(string farmId, string? userId, int? staffId, JsonElement data, string? by);
        Task<int> SaveTimeAsync(string farmId, string? userId, int? id, JsonElement data, string? by);
        Task DeleteTimeAsync(string farmId, string? userId, int id);
        Task TimerAsync(string farmId, string? userId, string action, JsonElement data, string? by);
        Task SubmitWeekAsync(string farmId, string? userId, DateOnly week, string? by);
        Task<string> TeamWeekAsync(string farmId, DateOnly? day);
        Task<int> SaveTeamTimeAsync(string farmId, int staffId, JsonElement data, string? by);
        Task DecideWeekAsync(string farmId, string? userId, bool isAdmin, int staffId, DateOnly week, string action, string? note, string? by);
        Task<string> TimeCostsAsync(string farmId, DateOnly from, DateOnly to);
        Task SaveRateAsync(string farmId, int staffId, JsonElement data, string? by);

        Task<string> ListChangesAsync(string farmId);
        Task<string> GetChangeAsync(string farmId, int id);
        Task<int> SaveChangeAsync(string farmId, int? id, JsonElement data, string? by);
        Task ActOnChangeAsync(string farmId, int id, string action, JsonElement data, string? by);
        Task DeleteChangeAsync(string farmId, int id);
        Task<string> BillChangeAsync(string farmId, int id, string? by);
        Task<int> PayChangeAsync(string farmId, int id, JsonElement data, string? by);
        Task<string> UnbilledHoursAsync(string farmId);
        Task<string> ClientWorkAsync(string farmId, int customerId);
    }

    public partial class GenericSoftwareService
    {
        private static NpgsqlParameter D(string n, DateOnly? v) => new(n, NpgsqlDbType.Date) { Value = (object?)v ?? DBNull.Value };

        // ---- Development board ----
        public Task<string> WorkLookupsAsync(string farmId) => JsonAsync("work_lookups", farmId);
        public Task<string> ListItemsAsync(string farmId, int days) => JsonAsync("item_list", farmId, I("d", days));
        public Task<string> GetItemAsync(string farmId, int id) => JsonAsync("item_get", farmId, I("i", id));
        public Task<int> SaveItemAsync(string farmId, int? id, JsonElement data, string? by) => IntAsync("item_save", farmId, I("i", id), J("d", data), T("b", by));
        public Task MoveItemAsync(string farmId, int id, string? stage, string? by) => CallAsync("item_move", farmId, I("i", id), T("s", stage), T("b", by));
        public Task BlockItemAsync(string farmId, int id, string? reason, string? by) => CallAsync("item_block", farmId, I("i", id), T("r", reason), T("b", by));
        public Task TickItemAsync(string farmId, int id, int line, bool done) => CallAsync("item_tick", farmId, I("i", id), I("l", line), B("d", done));
        public Task<int> CommentItemAsync(string farmId, int id, JsonElement data, string? by) => IntAsync("item_comment", farmId, I("i", id), J("d", data), T("b", by));
        public Task LinkItemAsync(string farmId, int id, int otherId, bool linked) => CallAsync("item_link", farmId, I("i", id), I("o", otherId), B("l", linked));
        public Task VoteItemAsync(string farmId, int id, int? customerId, bool on, string? note, string? by) => CallAsync("item_vote", farmId, I("i", id), I("c", customerId), B("o", on), T("n", note), T("b", by));
        public Task DeleteItemAsync(string farmId, int id) => CallAsync("item_delete", farmId, I("i", id));
        public Task<string> TicketWorkAsync(string farmId, int ticketId) => JsonAsync("ticket_work", farmId, I("i", ticketId));
        public Task<int> MakeItemAsync(string farmId, int ticketId, JsonElement data, string? by) => IntAsync("ticket_makeitem", farmId, I("i", ticketId), J("d", data), T("b", by));
        public Task JoinItemAsync(string farmId, int ticketId, int? itemId, bool linked, string? by) => CallAsync("ticket_joinitem", farmId, I("i", ticketId), I("o", itemId), B("l", linked), T("b", by));

        // ---- Sprints ----
        public Task<string> ListSprintsAsync(string farmId) => JsonAsync("sprint_list", farmId);
        public Task<int> SaveSprintAsync(string farmId, int? id, JsonElement data, string? by) => IntAsync("sprint_save", farmId, I("i", id), J("d", data), T("b", by));
        public Task StartSprintAsync(string farmId, int id) => CallAsync("sprint_start", farmId, I("i", id));
        public Task CloseSprintAsync(string farmId, int id, int? nextId, string? by) => CallAsync("sprint_close", farmId, I("i", id), I("n", nextId), T("b", by));
        public Task DeleteSprintAsync(string farmId, int id) => CallAsync("sprint_delete", farmId, I("i", id));

        // ---- Releases ----
        public Task<string> ListReleasesAsync(string farmId) => JsonAsync("release_list", farmId);
        public Task<string> GetReleaseAsync(string farmId, int id) => JsonAsync("release_get", farmId, I("i", id));
        public Task<int> SaveReleaseAsync(string farmId, int? id, JsonElement data, string? by) => IntAsync("release_save", farmId, I("i", id), J("d", data), T("b", by));
        public Task ActOnReleaseAsync(string farmId, int id, string action, JsonElement data, string? by) => CallAsync("release_act", farmId, I("i", id), T("a", action), J("d", data), T("b", by));
        public Task DeleteReleaseAsync(string farmId, int id) => CallAsync("release_delete", farmId, I("i", id));

        // ---- Time log ----
        public Task<int> ConnectMeAsync(string farmId, string? userId, int? staffId, JsonElement data, string? by) => IntAsync("time_me", farmId, T("u", userId), I("i", staffId), J("d", data), T("b", by));
        public Task<string> TimeWeekAsync(string farmId, string? userId, DateOnly? day) => JsonAsync("time_week", farmId, T("u", userId), D("d", day));
        public Task<int> SaveTimeAsync(string farmId, string? userId, int? id, JsonElement data, string? by) => IntAsync("time_save", farmId, T("u", userId), I("i", id), J("d", data), T("b", by));
        public Task DeleteTimeAsync(string farmId, string? userId, int id) => CallAsync("time_delete", farmId, T("u", userId), I("i", id));
        public Task TimerAsync(string farmId, string? userId, string action, JsonElement data, string? by) => CallAsync("time_timer", farmId, T("u", userId), T("a", action), J("d", data), T("b", by));
        public Task SubmitWeekAsync(string farmId, string? userId, DateOnly week, string? by) => CallAsync("time_submit", farmId, T("u", userId), D("w", week), T("b", by));
        public Task<string> TeamWeekAsync(string farmId, DateOnly? day) => JsonAsync("time_team", farmId, D("d", day));
        public Task<int> SaveTeamTimeAsync(string farmId, int staffId, JsonElement data, string? by) => IntAsync("time_teamsave", farmId, I("s", staffId), J("d", data), T("b", by));
        public Task DecideWeekAsync(string farmId, string? userId, bool isAdmin, int staffId, DateOnly week, string action, string? note, string? by) =>
            CallAsync("time_decide", farmId, T("u", userId), B("m", isAdmin), I("s", staffId), D("w", week), T("a", action), T("n", note), T("b", by));
        public Task<string> TimeCostsAsync(string farmId, DateOnly from, DateOnly to) => JsonAsync("time_costs", farmId, D("f", from), D("t", to));
        public Task SaveRateAsync(string farmId, int staffId, JsonElement data, string? by) => CallAsync("time_rate", farmId, I("s", staffId), J("d", data), T("b", by));

        // ---- Change requests ----
        public Task<string> ListChangesAsync(string farmId) => JsonAsync("change_list", farmId);
        public Task<string> GetChangeAsync(string farmId, int id) => JsonAsync("change_get", farmId, I("i", id));
        public Task<int> SaveChangeAsync(string farmId, int? id, JsonElement data, string? by) => IntAsync("change_save", farmId, I("i", id), J("d", data), T("b", by));
        public Task ActOnChangeAsync(string farmId, int id, string action, JsonElement data, string? by) => CallAsync("change_act", farmId, I("i", id), T("a", action), J("d", data), T("b", by));
        public Task DeleteChangeAsync(string farmId, int id) => CallAsync("change_delete", farmId, I("i", id));
        public Task<string> BillChangeAsync(string farmId, int id, string? by) => JsonAsync("change_bill", farmId, I("i", id), T("b", by));
        public Task<int> PayChangeAsync(string farmId, int id, JsonElement data, string? by) => IntAsync("change_pay", farmId, I("i", id), J("d", data), T("b", by));
        public Task<string> UnbilledHoursAsync(string farmId) => JsonAsync("change_unbilled", farmId);
        public Task<string> ClientWorkAsync(string farmId, int customerId) => JsonAsync("client_work", farmId, I("i", customerId));
    }
}
