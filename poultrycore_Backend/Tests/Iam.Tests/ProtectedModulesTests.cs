using System.Reflection;
using System.Security.Claims;
using System.Text;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.Routing;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;
using Xunit;

namespace Iam.Tests;

/// <summary>
/// Iam:ProtectedModules = "generic": a Generic company's data needs a sign-in
/// and an active membership, reads included. Every other company type stays
/// exactly as it was, and page keys on reads stay in shadow.
/// </summary>
public class ProtectedModulesTests
{
    private const string Own = "api/generic-company/{farmId}/cash-flow", Query = "api/Generic/employee-loans", Shared = "api/Sale";

    private sealed class NobodyReadOnly : IReadOnlyAccessService
    {
        public Task<IReadOnlySet<string>> GetReadOnlyFarmsAsync(string userId) => Task.FromResult<IReadOnlySet<string>>(new HashSet<string>());
        public Task<List<ReadOnlyStateRow>> GetStatesAsync(string callerId) => throw new NotSupportedException();
        public Task<ReadOnlyChangeRow> SetAsync(string c, string u, string f, bool r, string? reason) => throw new NotSupportedException();
        public Task<List<ReadOnlyChangeRow>> SetAllAsync(string c, string u, bool r, string? reason) => throw new NotSupportedException();
    }

    /// <summary>"u" owns "mine", works at "works" without any page key, is suspended at "paused". All Generic, except "poultry-*".</summary>
    public class FakeIam : DispatchProxy
    {
        protected override object? Invoke(MethodInfo? m, object?[]? args) => m!.Name switch
        {
            nameof(IIamService.GetMembershipAsync) => Task.FromResult((string?)args![1] switch { "mine" => "owner", "works" => "active", "paused" => "suspended", "gone" => "terminated", _ => null }),
            nameof(IIamService.GetModuleForFarmAsync) => Task.FromResult<string?>(((string?)args![0])?.StartsWith("poultry") == true ? "poultry" : "generic"),
            nameof(IIamService.HasPermissionAsync) => Task.FromResult(false),
            nameof(IIamService.GetTokensValidFromAsync) => Task.FromResult<DateTime?>(null),
            nameof(IIamService.TouchSessionAsync) => Task.CompletedTask,
            nameof(IIamService.GetCatalogKeysAsync) => Task.FromResult<IReadOnlySet<string>>(new HashSet<string>()),
            _ => throw new InvalidOperationException($"IIamService.{m.Name} should not be called here."),
        };
    }

    private static async Task<int?> Status(string template, string? user = "u", string? route = null, string? query = null, string? body = null,
        string method = "GET", string modules = "generic", bool allowAnonymous = false)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Iam:ProtectedModules"] = modules }).Build();
        var filter = new IamEnforcementFilter(DispatchProxy.Create<IIamService, FakeIam>(), new NobodyReadOnly(), NullLogger<IamEnforcementFilter>.Instance, config);
        var http = new DefaultHttpContext();
        if (user is not null) http.User = new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim(ClaimTypes.NameIdentifier, user) }, "test"));
        http.Request.Method = method;
        if (query is not null) http.Request.QueryString = new QueryString(query);
        if (body is not null) { http.Request.ContentType = "application/json"; http.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes(body)); }
        var data = new RouteData();
        if (route is not null) data.Values["farmId"] = route;
        var action = new ActionDescriptor
        {
            AttributeRouteInfo = new AttributeRouteInfo { Template = template },
            EndpointMetadata = allowAnonymous ? new List<object> { new AllowAnonymousAttribute() } : new List<object>(),
        };
        var ctx = new AuthorizationFilterContext(new ActionContext(http, data, action), new List<IFilterMetadata>());
        await filter.OnAuthorizationAsync(ctx);
        return (ctx.Result as ObjectResult)?.StatusCode;
    }

    [Theory]
    [InlineData("other", 403)]
    [InlineData("paused", 403)]
    [InlineData("gone", 403)]
    [InlineData("mine", null)]
    [InlineData("works", null)]   // no page key, but a member: the read stays in shadow
    public async Task ReadsNeedMembership(string farm, int? expected)
    {
        Assert.Equal(expected, await Status(Own, route: farm));
        Assert.Equal(expected, await Status(Query, query: $"?farmId={farm}"));
        Assert.Equal(expected, await Status(Shared, query: $"?farmId={farm}"));
        Assert.Null(await Status(Own, route: farm, modules: ""));   // switched off: as before
    }

    [Theory]
    [InlineData("GET")]
    [InlineData("POST")]
    public async Task NoSignInIsRefused(string method)
    {
        Assert.Equal(401, await Status(Own, user: null, route: "mine", method: method));
        Assert.Equal(401, await Status(Shared, user: null, query: "?farmId=mine", method: method));
        Assert.Null(await Status(Own, user: null, route: "mine", method: method, modules: ""));
        Assert.Null(await Status(Own, user: null, route: "mine", method: method, allowAnonymous: true));
    }

    [Theory]
    [InlineData("api/Sale")]
    [InlineData("api/ProductionRecord")]
    [InlineData("api/Water/cash-flow")]
    [InlineData("api/Poultry/profit-loss")]
    public async Task OtherModulesAreUntouched(string template)
    {
        foreach (var method in new[] { "GET", "POST" })
        {
            Assert.Null(await Status(template, user: null, query: "?farmId=poultry-1", method: method));
            Assert.Null(await Status(template, query: "?farmId=poultry-1", method: method));
            Assert.Null(await Status(template, user: null, method: method));
        }
    }

    [Fact]
    public async Task EveryNamedCompanyIsChecked()
    {
        Assert.Equal(403, await Status(Own, route: "other", query: "?farmId=mine"));
        Assert.Equal(403, await Status(Query, query: "?farmId=mine&farmId=other"));
        Assert.Equal(403, await Status(Query, query: "?farmId=mine", body: "{\"farmId\":\"other\"}", method: "POST"));
        Assert.Equal(403, await Status(Query, body: "{\"farmId\":\"other\"}", method: "POST"));
        Assert.Equal(403, await Status(Query, body: "{}", method: "POST"));
        Assert.Null(await Status(Query, body: "{\"farmId\":\"mine\"}", method: "POST"));
    }
}
