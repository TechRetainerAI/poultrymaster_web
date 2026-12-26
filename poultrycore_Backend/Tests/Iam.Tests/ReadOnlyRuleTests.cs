using PoultryFarmAPIWeb.Filters;
using Xunit;

namespace Iam.Tests;

/// <summary>
/// 734_Enock read-only employees: which requests count as a change. Read-only
/// bites wherever a view-only staff member is refused, plus every export, and
/// never on the handful of writes that change no business record.
/// </summary>
public class ReadOnlyRuleTests
{
    private static bool Change(string template, string verb) =>
        IamPermissionMap.IsReadOnlyChange(IamPermissionMap.Normalize(template), verb);

    [Theory]
    [InlineData("api/generic-company/{farmId}/sales", "GET")]
    [InlineData("api/generic-company/{farmId}/sales/{id:int}", "GET")]
    [InlineData("api/Sale", "GET")]
    [InlineData("api/Water/sales", "HEAD")]
    public void ReadsAreAllowed(string template, string verb) => Assert.False(Change(template, verb));

    [Theory]
    [InlineData("api/generic-company/{farmId}/sales", "POST")]
    [InlineData("api/generic-company/{farmId}/sales/{id:int}", "PUT")]
    [InlineData("api/generic-company/{farmId}/sales/{id:int}", "PATCH")]
    [InlineData("api/generic-company/{farmId}/sales/{id:int}", "DELETE")]
    [InlineData("api/generic-company/{farmId}/expenses/{id:int}/approve", "POST")]
    [InlineData("api/generic-company/{farmId}/sales/{saleId:int}/reverse", "POST")]
    [InlineData("api/Sale", "POST")]
    public void WritesAreRefused(string template, string verb) => Assert.True(Change(template, verb));

    [Theory]
    [InlineData("api/generic-company/{farmId}/sales/export", "GET")]
    [InlineData("api/Water/reports/export-csv", "GET")]
    public void ExportsAreRefusedEvenAsGet(string template, string verb) => Assert.True(Change(template, verb));

    [Theory]
    [InlineData("api/Iam/employees/{userId}/suspend", "POST")]
    [InlineData("api/Iam/users/{userId}/page-access", "PUT")]
    [InlineData("api/LoginAlerts/recipients", "POST")]
    [InlineData("api/Email/daily-closing", "POST")]
    [InlineData("api/Announcements", "POST")]
    public void ExemptRouteWritesAreStillChanges(string template, string verb) => Assert.True(Change(template, verb));

    [Theory]
    [InlineData("api/Chat/threads/{threadId}/messages", "POST")]
    [InlineData("api/Iam/sessions/{sessionId}", "DELETE")]
    [InlineData("api/Iam/sessions/revoke-all", "POST")]
    [InlineData("api/Announcements/{id:int}/receipt", "POST")]
    [InlineData("api/AuditLogs", "POST")]
    [InlineData("api/UserQuickLinks", "POST")]
    [InlineData("api/poultry/products/ensure-defaults", "POST")]
    [InlineData("api/generic-company/{farmId}/inventory-tracking/identifiers/check", "POST")]
    public void HarmlessWritesAreAllowed(string template, string verb) => Assert.False(Change(template, verb));

    [Fact]
    public void AllowListMatchesWholeSegmentsOnly()
    {
        // "chat" must not open "chatbot-settings"-style siblings.
        Assert.True(IamPermissionMap.IsReadOnlyChange("chatbot-settings", "POST"));
        Assert.True(IamPermissionMap.IsReadOnlyChange("userquicklinksadmin", "POST"));
    }
}
