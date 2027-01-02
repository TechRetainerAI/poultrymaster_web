// Generic SaaS / software company, Group 3 (migration 737): development board, sprints, releases,
// time log and change requests. Same address, company check and error messages as
// GenericSoftwareController.cs. Who may use what is in Filters/IamPermissionMap.cs: the board,
// releases and one's own hours follow Projects, the team's hours Staff, rates and costs Payroll,
// change requests Customers, and billing or taking money Sales.

using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    public class GenericSoftwareItemMoveRequest { public string? Stage { get; set; } }
    /// <summary>Both empty = take the block off. Tag: Customer, Access, Decision, Colleague, Technical or Other (758).</summary>
    public class GenericSoftwareBlockRequest { public string? Tag { get; set; } public string? Reason { get; set; } }
    public class GenericSoftwareTickRequest { public int Line { get; set; } public bool Done { get; set; } }
    public class GenericSoftwareVoteRequest { public int? CustomerId { get; set; } public bool On { get; set; } = true; public string? Note { get; set; } }
    public class GenericSoftwareJoinRequest { public int? ItemId { get; set; } public bool Linked { get; set; } = true; }
    public class GenericSoftwareSprintCloseRequest { public int? NextId { get; set; } }
    public class GenericSoftwareWeekRequest { public DateOnly Week { get; set; } public string? Note { get; set; } }

    public partial class GenericSoftwareController
    {
        // ---- Development board --------------------------------------------------------
        [HttpGet("work-lookups")]
        public Task<ActionResult> WorkLookups(string farmId) => Read(farmId, async () => await _svc.TaskWorkLookupsAsync(farmId, UserId(), await IsAdminAsync()));

        [HttpGet("board")]
        public Task<ActionResult> Items(string farmId, [FromQuery] int days = 30) => Read(farmId, async () => await _svc.TaskListAsync(farmId, UserId(), await IsAdminAsync(), days));

        [HttpGet("board/{id:int}")]
        public Task<ActionResult> Item(string farmId, int id) => Read(farmId, () => Seen(farmId, id, () => _svc.GetItemAsync(farmId, id)), "That board item was not found.");

        [HttpPost("board")]
        public Task<ActionResult> AddItem(string farmId, [FromBody] JsonElement body) => Id(farmId, async () => await _svc.SaveTaskAsync(farmId, null, body, By(), UserId(), await IsAdminAsync()));

        [HttpPut("board/{id:int}")]
        public Task<ActionResult> ChangeItem(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => Seen(farmId, id, async () => await _svc.SaveTaskAsync(farmId, id, body, By(), UserId(), await IsAdminAsync())));

        [HttpPut("board/{id:int}/stage")]
        public Task<ActionResult> MoveItem(string farmId, int id, [FromBody] GenericSoftwareItemMoveRequest r) => Do(farmId, () => Seen(farmId, id, async () => await _svc.MoveTaskAsync(farmId, id, r.Stage, By(), UserId(), await IsAdminAsync(), own: false)));

        [HttpPut("board/{id:int}/block")]
        public Task<ActionResult> BlockItem(string farmId, int id, [FromBody] GenericSoftwareBlockRequest r) => Do(farmId, () => Seen(farmId, id, () => _svc.BlockTaskAsync(farmId, id, r.Tag, r.Reason, By(), UserId(), own: false)));

        [HttpPut("board/{id:int}/tick")]
        public Task<ActionResult> TickItem(string farmId, int id, [FromBody] GenericSoftwareTickRequest r) => Do(farmId, () => Seen(farmId, id, () => _svc.TickItemAsync(farmId, id, r.Line, r.Done)));

        [HttpPut("board/{id:int}/comments")]
        public Task<ActionResult> CommentItem(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => Seen(farmId, id, () => _svc.CommentItemAsync(farmId, id, body, By())));

        [HttpPut("board/{id:int}/links")]
        public Task<ActionResult> LinkItem(string farmId, int id, [FromBody] GenericSoftwareLinkRequest r) => Do(farmId, () => Seen(farmId, id, () => _svc.LinkItemAsync(farmId, id, r.OtherId, r.Linked)));

        [HttpPut("board/{id:int}/votes")]
        public Task<ActionResult> VoteItem(string farmId, int id, [FromBody] GenericSoftwareVoteRequest r) => Do(farmId, () => Seen(farmId, id, () => _svc.VoteItemAsync(farmId, id, r.CustomerId, r.On, r.Note, By())));

        [HttpDelete("board/{id:int}")]
        public Task<ActionResult> DeleteItem(string farmId, int id) => Do(farmId, () => Seen(farmId, id, async () => await _svc.DeleteTaskAsync(farmId, id, UserId(), await IsAdminAsync())));

        // The support desk's side: the work behind one ticket (Customers permission).
        [HttpGet("tickets/{id:int}/work")]
        public Task<ActionResult> TicketWork(string farmId, int id) => Read(farmId, () => _svc.TicketWorkAsync(farmId, id), "That ticket was not found.");

        [HttpPost("tickets/{id:int}/work")]
        public Task<ActionResult> MakeItem(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.MakeItemAsync(farmId, id, body, By()));

        [HttpPut("tickets/{id:int}/work")]
        public Task<ActionResult> JoinItem(string farmId, int id, [FromBody] GenericSoftwareJoinRequest r) => Do(farmId, () => _svc.JoinItemAsync(farmId, id, r.ItemId, r.Linked, By()));

        // ---- Sprints ------------------------------------------------------------------
        [HttpGet("sprints")]
        public Task<ActionResult> Sprints(string farmId) => Read(farmId, () => _svc.ListSprintsAsync(farmId));

        [HttpPost("sprints")]
        public Task<ActionResult> AddSprint(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveSprintAsync(farmId, null, body, By()));

        [HttpPut("sprints/{id:int}")]
        public Task<ActionResult> ChangeSprint(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveSprintAsync(farmId, id, body, By()));

        [HttpPut("sprints/{id:int}/started")]
        public Task<ActionResult> StartSprint(string farmId, int id) => Do(farmId, () => _svc.StartSprintAsync(farmId, id));

        [HttpPut("sprints/{id:int}/closed")]
        public Task<ActionResult> CloseSprint(string farmId, int id, [FromBody] GenericSoftwareSprintCloseRequest r) => Do(farmId, () => _svc.CloseSprintAsync(farmId, id, r.NextId, By()));

        [HttpDelete("sprints/{id:int}")]
        public Task<ActionResult> DeleteSprint(string farmId, int id) => Do(farmId, () => _svc.DeleteSprintAsync(farmId, id));

        // ---- Releases -----------------------------------------------------------------
        [HttpGet("releases")]
        public Task<ActionResult> Releases(string farmId) => Read(farmId, () => _svc.ListReleasesAsync(farmId));

        [HttpGet("releases/{id:int}")]
        public Task<ActionResult> Release(string farmId, int id) => Read(farmId, () => _svc.GetReleaseAsync(farmId, id), "That release was not found.");

        [HttpPost("releases")]
        public Task<ActionResult> AddRelease(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveReleaseAsync(farmId, null, body, By()));

        [HttpPut("releases/{id:int}")]
        public Task<ActionResult> ChangeRelease(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveReleaseAsync(farmId, id, body, By()));

        [HttpPut("releases/{id:int}/do/{act}")]
        public Task<ActionResult> ActOnRelease(string farmId, int id, string act, [FromBody] JsonElement body) => Do(farmId, () => _svc.ActOnReleaseAsync(farmId, id, act, body, By()));

        [HttpDelete("releases/{id:int}")]
        public Task<ActionResult> DeleteRelease(string farmId, int id) => Do(farmId, () => _svc.DeleteReleaseAsync(farmId, id));

        // ---- Time log: one's own hours. The person comes from the login, never from the page. ----
        [HttpGet("time")]
        public Task<ActionResult> TimeWeek(string farmId, [FromQuery] DateOnly? day) => Read(farmId, () => _svc.TimeWeekAsync(farmId, UserId(), day));

        [HttpPost("time")]
        public Task<ActionResult> AddTime(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveTimeAsync(farmId, UserId(), null, body, By()));

        [HttpPut("time/{id:int}")]
        public Task<ActionResult> ChangeTime(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveTimeAsync(farmId, UserId(), id, body, By()));

        /// <summary>A PUT, so whoever may correct their own hours may also take a line away.</summary>
        [HttpPut("time/{id:int}/removed")]
        public Task<ActionResult> RemoveTime(string farmId, int id) => Do(farmId, () => _svc.DeleteTimeAsync(farmId, UserId(), id));

        /// <summary>Connects one's own login to a person on the Staff page (751). The login comes from the token; needs Staff.</summary>
        [HttpPut("time/me")]
        public Task<ActionResult> ConnectMe(string farmId, [FromBody] JsonElement body) =>
            Id(farmId, () => _svc.ConnectMeAsync(farmId, UserId(), body.TryGetProperty("staffId", out var s) && s.ValueKind == JsonValueKind.Number && s.TryGetInt32(out var id) ? id : null, body, By()));

        [HttpPost("time/timer/{act}")]
        public Task<ActionResult> Timer(string farmId, string act, [FromBody] JsonElement body) => Do(farmId, () => _svc.TimerAsync(farmId, UserId(), act, body, By()));

        [HttpPost("time/submitted")]
        public Task<ActionResult> SubmitWeek(string farmId, [FromBody] GenericSoftwareWeekRequest r) => Do(farmId, () => _svc.SubmitWeekAsync(farmId, UserId(), r.Week, By()));

        [HttpGet("time/team")]
        public Task<ActionResult> TeamWeek(string farmId, [FromQuery] DateOnly? day) => Read(farmId, () => _svc.TeamWeekAsync(farmId, day));

        [HttpPut("time/team/{staffId:int}/hours")]
        public Task<ActionResult> AddTeamTime(string farmId, int staffId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveTeamTimeAsync(farmId, staffId, body, By()));

        [HttpPut("time/team/{staffId:int}/do/{act}")]
        public Task<ActionResult> DecideWeek(string farmId, int staffId, string act, [FromBody] GenericSoftwareWeekRequest r) =>
            Do(farmId, async () => await _svc.DecideWeekAsync(farmId, UserId(), await SetupAdminOnlyAttribute.IsSetupAdminAsync(HttpContext, UserId() ?? ""), staffId, r.Week, act, r.Note, By()));

        [HttpGet("time/costs")]
        public Task<ActionResult> TimeCosts(string farmId, [FromQuery] DateOnly from, [FromQuery] DateOnly to) => Read(farmId, () => _svc.TimeCostsAsync(farmId, from, to));

        /// <summary>staffId 0 = the company's usual rate.</summary>
        [HttpPut("time/rates/{staffId:int}")]
        public Task<ActionResult> SaveRate(string farmId, int staffId, [FromBody] JsonElement body) => Do(farmId, () => _svc.SaveRateAsync(farmId, staffId, body, By()));

        // ---- Change requests ----------------------------------------------------------
        [HttpGet("changes")]
        public Task<ActionResult> Changes(string farmId) => Read(farmId, () => _svc.ListChangesAsync(farmId));

        [HttpGet("changes/unbilled")]
        public Task<ActionResult> UnbilledHours(string farmId) => Read(farmId, () => _svc.UnbilledHoursAsync(farmId));

        [HttpGet("changes/{id:int}")]
        public Task<ActionResult> Change(string farmId, int id) => Read(farmId, () => _svc.GetChangeAsync(farmId, id), "That change request was not found.");

        [HttpPost("changes")]
        public Task<ActionResult> AddChange(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveChangeAsync(farmId, null, body, By()));

        [HttpPut("changes/{id:int}")]
        public Task<ActionResult> ChangeChange(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveChangeAsync(farmId, id, body, By()));

        [HttpPut("changes/{id:int}/do/{act}")]
        public Task<ActionResult> ActOnChange(string farmId, int id, string act, [FromBody] JsonElement body) => Do(farmId, () => _svc.ActOnChangeAsync(farmId, id, act, body, By()));

        [HttpDelete("changes/{id:int}")]
        public Task<ActionResult> DeleteChange(string farmId, int id) => Do(farmId, () => _svc.DeleteChangeAsync(farmId, id));

        /// <summary>Makes one normal Generic sale. A second call is refused.</summary>
        [HttpPost("changes/{id:int}/bill")]
        public Task<ActionResult> BillChange(string farmId, int id) => Read(farmId, () => _svc.BillChangeAsync(farmId, id, By()));

        [HttpPost("changes/{id:int}/pay")]
        public Task<ActionResult> PayChange(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.PayChangeAsync(farmId, id, body, By()));

        [HttpGet("clients/{id:int}/work")]
        public Task<ActionResult> ClientWork(string farmId, int id) => Read(farmId, () => _svc.ClientWorkAsync(farmId, id), "That customer was not found.");
    }
}
