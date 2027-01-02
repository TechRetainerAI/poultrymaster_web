// Generic Employee Management, phase 2 (migration 758). The board's own routes stay in GenericSoftwareController.Work.cs.
//   board/{id}/attached/{kind}, board/{id}/decision/{act}  on the Tasks page (Projects permission)
//   team-tasks/...                                              the team's tasks and task reports (760): the owner, admins, team leads
//   my-tasks/...                                                on My day: every member, own tasks only
// Who is a manager is decided by the database from the login: the owner, an admin, or the lead of that software.

using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    public partial class GenericSoftwareController
    {
        private async Task<bool> IsAdminAsync() =>
            UserId() is { Length: > 0 } id && await SetupAdminOnlyAttribute.IsSetupAdminAsync(HttpContext, id);

        /// <summary>761: with Tasks on, the board's own routes answer only about tasks this login may see.</summary>
        private async Task<T> Seen<T>(string farmId, int id, Func<Task<T>> go)
        {
            await _svc.CheckTaskSeenAsync(farmId, UserId(), id, await IsAdminAsync());
            return await go();
        }
        private Task Seen(string farmId, int id, Func<Task> go) => Seen(farmId, id, async () => { await go(); return true; });

        [HttpPut("board/{id:int}/attached/{kind}")]
        public Task<ActionResult> Attach(string farmId, int id, string kind, [FromBody] JsonElement body) =>
            Do(farmId, () => Seen(farmId, id, async () => await _svc.AttachToTaskAsync(farmId, id, kind, body, By(), UserId(), await IsAdminAsync(), own: false)));

        [HttpPut("board/{id:int}/decision/{act}")]
        public Task<ActionResult> Decide(string farmId, int id, string act, [FromBody] JsonElement body) =>
            Do(farmId, async () => await _svc.DecideTaskAsync(farmId, id, act, body, By(), UserId(), await IsAdminAsync()));

        // ---- My day ----
        [HttpGet("my-tasks")]
        public Task<ActionResult> MyTasks(string farmId) => Read(farmId, async () => await _svc.MyTasksAsync(farmId, UserId(), await IsAdminAsync()));

        [HttpGet("my-tasks/rights")]
        public Task<ActionResult> TaskRights(string farmId) => Read(farmId, async () => await _svc.TaskRightsAsync(farmId, UserId(), await IsAdminAsync()));

        [HttpPost("my-tasks")]
        public Task<ActionResult> StartOwnTask(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.StartOwnTaskAsync(farmId, UserId(), body, By()));

        [HttpGet("my-tasks/{id:int}")]
        public Task<ActionResult> MyTask(string farmId, int id) => Read(farmId, () => _svc.MyTaskAsync(farmId, UserId(), id), "That is not one of your tasks.");

        [HttpPut("my-tasks/{id:int}/stage")]
        public Task<ActionResult> MoveMyTask(string farmId, int id, [FromBody] GenericSoftwareItemMoveRequest r) =>
            Do(farmId, async () => await _svc.MoveTaskAsync(farmId, id, r.Stage, By(), UserId(), await IsAdminAsync(), own: true));

        [HttpPut("my-tasks/{id:int}/block")]
        public Task<ActionResult> BlockMyTask(string farmId, int id, [FromBody] GenericSoftwareBlockRequest r) => Do(farmId, () => _svc.BlockTaskAsync(farmId, id, r.Tag, r.Reason, By(), UserId(), own: true));

        [HttpPut("my-tasks/{id:int}/attached/{kind}")]
        public Task<ActionResult> AttachToMyTask(string farmId, int id, string kind, [FromBody] JsonElement body) =>
            Do(farmId, async () => await _svc.AttachToTaskAsync(farmId, id, kind, body, By(), UserId(), await IsAdminAsync(), own: true));

        /// <summary>The task report (760); it also hands the task in.</summary>
        [HttpPut("my-tasks/{id:int}/report")]
        public Task<ActionResult> SendTaskReport(string farmId, int id, [FromBody] JsonElement body) =>
            Do(farmId, async () => await _svc.SendTaskReportAsync(farmId, id, body, By(), UserId(), await IsAdminAsync()));

        [HttpPut("my-tasks/{id:int}/tick")]
        public Task<ActionResult> TickMyTask(string farmId, int id, [FromBody] GenericSoftwareTickRequest r) => Do(farmId, () => _svc.TickMyTaskAsync(farmId, id, r.Line, r.Done, UserId()));

        [HttpPut("my-tasks/{id:int}/comments")]
        public Task<ActionResult> CommentMyTask(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.CommentMyTaskAsync(farmId, id, body, By(), UserId()));

        // ---- The team's tasks (760). The database refuses everybody who does not look after the task. The board and the
        // task reports (761) answer everybody, with only what they may see. ----
        private const string NoTeam = "Only the owner, an admin, or a team lead can open this.";

        /// <summary>The task board (761): everybody's own tasks and those of their group; the owner, admins and leads see more.</summary>
        [HttpGet("team-tasks/board")]
        public Task<ActionResult> TaskBoard(string farmId, [FromQuery] int days = 14) => Read(farmId, async () => await _svc.TaskBoardAsync(farmId, UserId(), await IsAdminAsync(), days));

        [HttpPut("team-tasks/{id:int}/stage")]
        public Task<ActionResult> MoveTeamTask(string farmId, int id, [FromBody] GenericSoftwareItemMoveRequest r) =>
            Do(farmId, async () => await _svc.MoveTeamTaskAsync(farmId, id, r.Stage, By(), UserId(), await IsAdminAsync()));

        [HttpGet("team-tasks")]
        public Task<ActionResult> TeamTasks(string farmId) => Read(farmId, async () => await _svc.TeamTasksAsync(farmId, UserId(), await IsAdminAsync()), NoTeam);

        [HttpGet("team-tasks/reports")]
        public Task<ActionResult> TaskReports(string farmId, [FromQuery] int days = 30) => Read(farmId, async () => await _svc.TaskReportsAsync(farmId, UserId(), await IsAdminAsync(), days), NoTeam);

        [HttpGet("team-tasks/{id:int}")]
        public Task<ActionResult> TeamTask(string farmId, int id) => Read(farmId, async () => await _svc.TeamTaskAsync(farmId, UserId(), id, await IsAdminAsync()), "That task was not found.");

        [HttpPost("team-tasks")]
        public Task<ActionResult> GiveTask(string farmId, [FromBody] JsonElement body) => Id(farmId, async () => await _svc.SaveTeamTaskAsync(farmId, null, body, By(), UserId(), await IsAdminAsync()));

        [HttpPut("team-tasks/{id:int}")]
        public Task<ActionResult> ChangeTeamTask(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, async () => await _svc.SaveTeamTaskAsync(farmId, id, body, By(), UserId(), await IsAdminAsync()));

        [HttpPut("team-tasks/{id:int}/decision/{act}")]
        public Task<ActionResult> DecideTeamTask(string farmId, int id, string act, [FromBody] JsonElement body) =>
            Do(farmId, async () => await _svc.DecideTeamTaskAsync(farmId, id, act, body, By(), UserId(), await IsAdminAsync()));

        [HttpPut("team-tasks/{id:int}/comments")]
        public Task<ActionResult> CommentTeamTask(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, async () => await _svc.CommentTeamTaskAsync(farmId, id, body, By(), UserId(), await IsAdminAsync()));

        [HttpDelete("team-tasks/{id:int}")]
        public Task<ActionResult> DeleteTeamTask(string farmId, int id) => Do(farmId, async () => await _svc.DeleteTeamTaskAsync(farmId, id, UserId(), await IsAdminAsync()));
    }
}
