// Generic Employee Management, phase 2 (migration 758): tasks with approval, code links, pictures of the work and
// blocked tags. "own" = asked from My day, where a person only reaches their own tasks. userId and admin come from
// the login, never from the page; the database decides who may do what.

using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    public partial interface IGenericSoftwareService
    {
        Task<int> SaveTaskAsync(string farmId, int? id, JsonElement data, string? by, string? userId, bool admin);
        Task MoveTaskAsync(string farmId, int id, string? stage, string? by, string? userId, bool admin, bool own);
        Task BlockTaskAsync(string farmId, int id, string? tag, string? note, string? by, string? userId, bool own);
        Task AttachToTaskAsync(string farmId, int id, string kind, JsonElement data, string? by, string? userId, bool admin, bool own);
        Task DecideTaskAsync(string farmId, int id, string action, JsonElement data, string? by, string? userId, bool admin);
        Task DeleteTaskAsync(string farmId, int id, string? userId, bool admin);
        Task<string> TaskRightsAsync(string farmId, string? userId, bool admin);
        Task<string> MyTasksAsync(string farmId, string? userId, bool admin);
        Task<string> MyTaskAsync(string farmId, string? userId, int id);
        Task<int> StartOwnTaskAsync(string farmId, string? userId, JsonElement data, string? by);
        Task SendTaskReportAsync(string farmId, int id, JsonElement data, string? by, string? userId, bool admin);
        // 760: the team's tasks
        Task<string> TeamTasksAsync(string farmId, string? userId, bool admin);
        Task<string> TeamTaskAsync(string farmId, string? userId, int id, bool admin);
        Task<int> SaveTeamTaskAsync(string farmId, int? id, JsonElement data, string? by, string? userId, bool admin);
        Task DecideTeamTaskAsync(string farmId, int id, string action, JsonElement data, string? by, string? userId, bool admin);
        Task<int> CommentTeamTaskAsync(string farmId, int id, JsonElement data, string? by, string? userId, bool admin);
        Task DeleteTeamTaskAsync(string farmId, int id, string? userId, bool admin);
        Task<string> TaskReportsAsync(string farmId, string? userId, bool admin, int days);
        // 761: who sees what, and the board
        /// <summary>Refuses (P0001) a task this login may not see.</summary>
        Task CheckTaskSeenAsync(string farmId, string? userId, int id, bool admin);
        Task<string> TaskListAsync(string farmId, string? userId, bool admin, int days);
        Task<string> TaskWorkLookupsAsync(string farmId, string? userId, bool admin);
        Task<string> TaskBoardAsync(string farmId, string? userId, bool admin, int days);
        Task MoveTeamTaskAsync(string farmId, int id, string? stage, string? by, string? userId, bool admin);
        Task TickMyTaskAsync(string farmId, int id, int line, bool done, string? userId);
        Task<int> CommentMyTaskAsync(string farmId, int id, JsonElement data, string? by, string? userId);
    }

    public partial class GenericSoftwareService
    {
        public Task<int> SaveTaskAsync(string farmId, int? id, JsonElement data, string? by, string? userId, bool admin) =>
            IntAsync("task_save", farmId, I("i", id), J("d", data), T("b", by), T("u", userId), B("a", admin));
        public Task MoveTaskAsync(string farmId, int id, string? stage, string? by, string? userId, bool admin, bool own) =>
            CallAsync("task_move", farmId, I("i", id), T("s", stage), T("b", by), T("u", userId), B("a", admin), B("o", own));
        public Task BlockTaskAsync(string farmId, int id, string? tag, string? note, string? by, string? userId, bool own) =>
            CallAsync("task_block", farmId, I("i", id), T("t", tag), T("n", note), T("b", by), T("u", userId), B("o", own));
        public Task AttachToTaskAsync(string farmId, int id, string kind, JsonElement data, string? by, string? userId, bool admin, bool own) =>
            CallAsync("task_attach", farmId, I("i", id), T("k", kind), J("d", data), T("b", by), T("u", userId), B("a", admin), B("o", own));
        public Task DecideTaskAsync(string farmId, int id, string action, JsonElement data, string? by, string? userId, bool admin) =>
            CallAsync("task_decide", farmId, I("i", id), T("w", action), J("d", data), T("b", by), T("u", userId), B("a", admin));
        public Task DeleteTaskAsync(string farmId, int id, string? userId, bool admin) => CallAsync("task_delete", farmId, I("i", id), T("u", userId), B("a", admin));
        public Task<string> TaskRightsAsync(string farmId, string? userId, bool admin) => JsonAsync("task_rights", farmId, T("u", userId), B("a", admin));
        public Task<string> MyTasksAsync(string farmId, string? userId, bool admin) => JsonAsync("task_mine", farmId, T("u", userId), B("a", admin));
        public Task<string> MyTaskAsync(string farmId, string? userId, int id) => JsonAsync("task_mineone", farmId, T("u", userId), I("i", id));
        public Task<int> StartOwnTaskAsync(string farmId, string? userId, JsonElement data, string? by) => IntAsync("task_start", farmId, T("u", userId), J("d", data), T("b", by));
        public Task SendTaskReportAsync(string farmId, int id, JsonElement data, string? by, string? userId, bool admin) =>
            CallAsync("task_report", farmId, I("i", id), J("d", data), T("b", by), T("u", userId), B("a", admin));
        public Task<string> TeamTasksAsync(string farmId, string? userId, bool admin) => JsonAsync("team_work", farmId, T("u", userId), B("a", admin));
        public Task<string> TeamTaskAsync(string farmId, string? userId, int id, bool admin) => JsonAsync("team_one", farmId, T("u", userId), I("i", id), B("a", admin));
        public Task<int> SaveTeamTaskAsync(string farmId, int? id, JsonElement data, string? by, string? userId, bool admin) =>
            IntAsync("team_save", farmId, I("i", id), J("d", data), T("b", by), T("u", userId), B("a", admin));
        public Task DecideTeamTaskAsync(string farmId, int id, string action, JsonElement data, string? by, string? userId, bool admin) =>
            CallAsync("team_decide", farmId, I("i", id), T("w", action), J("d", data), T("b", by), T("u", userId), B("a", admin));
        public Task<int> CommentTeamTaskAsync(string farmId, int id, JsonElement data, string? by, string? userId, bool admin) =>
            IntAsync("team_comment", farmId, I("i", id), J("d", data), T("b", by), T("u", userId), B("a", admin));
        public Task DeleteTeamTaskAsync(string farmId, int id, string? userId, bool admin) => CallAsync("team_delete", farmId, I("i", id), T("u", userId), B("a", admin));
        public Task<string> TaskReportsAsync(string farmId, string? userId, bool admin, int days) => JsonAsync("team_reports", farmId, T("u", userId), B("a", admin), I("n", days));
        public Task CheckTaskSeenAsync(string farmId, string? userId, int id, bool admin) => CallAsync("task_seen", farmId, T("u", userId), I("i", id), B("a", admin));
        public Task<string> TaskListAsync(string farmId, string? userId, bool admin, int days) => JsonAsync("task_list", farmId, T("u", userId), B("a", admin), I("n", days));
        public Task<string> TaskWorkLookupsAsync(string farmId, string? userId, bool admin) => JsonAsync("task_worklookups", farmId, T("u", userId), B("a", admin));
        public Task<string> TaskBoardAsync(string farmId, string? userId, bool admin, int days) => JsonAsync("task_board", farmId, T("u", userId), B("a", admin), I("n", days));
        public Task MoveTeamTaskAsync(string farmId, int id, string? stage, string? by, string? userId, bool admin) =>
            CallAsync("team_move", farmId, I("i", id), T("s", stage), T("b", by), T("u", userId), B("a", admin));
        public Task TickMyTaskAsync(string farmId, int id, int line, bool done, string? userId) => CallAsync("task_minetick", farmId, I("i", id), I("l", line), B("d", done), T("u", userId));
        public Task<int> CommentMyTaskAsync(string farmId, int id, JsonElement data, string? by, string? userId) => IntAsync("task_minecomment", farmId, I("i", id), J("d", data), T("b", by), T("u", userId));
    }
}
