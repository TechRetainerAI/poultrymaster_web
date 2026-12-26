using System.Reflection;
using System.Security.Claims;
using System.Text;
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
/// 734_Enock: the filter refuses a read-only employee's change at the company
/// the request is for, wherever that company is named (query, route, JSON
/// body, a JSON list, a form), refuses when no company can be found, and lets
/// the same person change a company where they are not read-only.
///
/// Every case uses an IAM-exempt route (Email), so a request read-only lets
/// through returns straight after the exempt check and nothing else in the
/// filter runs -- the IIamService stub throws if it is ever called.
/// </summary>
public class ReadOnlyFilterTests
{
    private const string User = "user-1";
    private const string ReadOnlyFarm = "farm-ro";
    private const string NormalFarm = "farm-ok";

    private sealed class FakeReadOnly : IReadOnlyAccessService
    {
        public Task<IReadOnlySet<string>> GetReadOnlyFarmsAsync(string userId) =>
            Task.FromResult<IReadOnlySet<string>>(userId == User
                ? new HashSet<string>(new[] { ReadOnlyFarm }, StringComparer.OrdinalIgnoreCase)
                : new HashSet<string>());
        public Task<List<ReadOnlyStateRow>> GetStatesAsync(string callerId) => throw new NotSupportedException();
        public Task<ReadOnlyChangeRow> SetAsync(string c, string u, string f, bool r, string? reason) => throw new NotSupportedException();
        public Task<List<ReadOnlyChangeRow>> SetAllAsync(string c, string u, bool r, string? reason) => throw new NotSupportedException();
    }

    /// <summary>An IIamService that fails the test if the filter ever reaches it.</summary>
    public class ThrowingIam : DispatchProxy
    {
        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args) =>
            throw new InvalidOperationException($"IIamService.{targetMethod?.Name} should not be called here.");
    }

    private static IamEnforcementFilter Filter() => new(
        DispatchProxy.Create<IIamService, ThrowingIam>(),
        new FakeReadOnly(),
        NullLogger<IamEnforcementFilter>.Instance,
        new ConfigurationBuilder().Build());

    private static AuthorizationFilterContext Context(
        string method, string template, string? query = null, string? routeFarm = null,
        string? json = null, Dictionary<string, string>? form = null, string user = User)
    {
        var http = new DefaultHttpContext();
        http.User = new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim(ClaimTypes.NameIdentifier, user) }, "test"));
        http.Request.Method = method;
        if (query is not null) http.Request.QueryString = new QueryString(query);
        if (json is not null)
        {
            var bytes = Encoding.UTF8.GetBytes(json);
            http.Request.ContentType = "application/json";
            http.Request.ContentLength = bytes.Length;
            http.Request.Body = new MemoryStream(bytes);
        }
        if (form is not null)
        {
            var body = string.Join("&", form.Select(kv => $"{Uri.EscapeDataString(kv.Key)}={Uri.EscapeDataString(kv.Value)}"));
            var bytes = Encoding.UTF8.GetBytes(body);
            http.Request.ContentType = "application/x-www-form-urlencoded";
            http.Request.ContentLength = bytes.Length;
            http.Request.Body = new MemoryStream(bytes);
        }

        var routeData = new RouteData();
        if (routeFarm is not null) routeData.Values["farmId"] = routeFarm;
        var action = new ActionDescriptor { AttributeRouteInfo = new AttributeRouteInfo { Template = template } };
        return new AuthorizationFilterContext(new ActionContext(http, routeData, action), new List<IFilterMetadata>());
    }

    private static bool RefusedAsReadOnly(AuthorizationFilterContext ctx) =>
        ctx.Result is ObjectResult { StatusCode: 403 } r && r.Value?.ToString()?.Contains("read_only") == true;

    private const string EmailRoute = "api/Email/daily-closing";

    [Theory]
    [InlineData("?farmId=farm-ro", true)]
    [InlineData("?farmId=FARM-RO", true)]
    [InlineData("?farmId=farm-ok", false)]
    public async Task CompanyInQuery(string query, bool refused)
    {
        var ctx = Context("POST", EmailRoute, query: query);
        await Filter().OnAuthorizationAsync(ctx);
        Assert.Equal(refused, RefusedAsReadOnly(ctx));
    }

    [Fact]
    public async Task CompanyInRoute()
    {
        var ctx = Context("POST", EmailRoute, routeFarm: ReadOnlyFarm);
        await Filter().OnAuthorizationAsync(ctx);
        Assert.True(RefusedAsReadOnly(ctx));
    }

    [Theory]
    [InlineData("{\"farmId\":\"farm-ro\",\"amount\":5}", true)]
    [InlineData("{\"FarmId\":\"farm-ro\"}", true)]
    [InlineData("[{\"farmId\":\"farm-ro\"},{\"farmId\":\"farm-ro\"}]", true)]
    [InlineData("{\"farmId\":\"farm-ok\"}", false)]
    [InlineData("{\"amount\":5}", true)]       // no company named: refused, the safe side
    [InlineData("not json", true)]
    public async Task CompanyInJsonBody(string json, bool refused)
    {
        var ctx = Context("POST", EmailRoute, json: json);
        await Filter().OnAuthorizationAsync(ctx);
        Assert.Equal(refused, RefusedAsReadOnly(ctx));
    }

    [Fact]
    public async Task BodyIsRewoundForModelBinding()
    {
        const string json = "{\"farmId\":\"farm-ok\",\"amount\":5}";
        var ctx = Context("POST", EmailRoute, json: json);
        await Filter().OnAuthorizationAsync(ctx);
        Assert.False(RefusedAsReadOnly(ctx));
        using var reader = new StreamReader(ctx.HttpContext.Request.Body);
        Assert.Equal(json, await reader.ReadToEndAsync());
    }

    [Fact]
    public async Task CompanyInForm()
    {
        var ctx = Context("POST", EmailRoute, form: new() { ["farmId"] = ReadOnlyFarm, ["note"] = "x" });
        await Filter().OnAuthorizationAsync(ctx);
        Assert.True(RefusedAsReadOnly(ctx));
    }

    [Fact]
    public async Task ReadsAreNeverRefused()
    {
        var ctx = Context("GET", "api/Chat/threads", query: "?farmId=farm-ro");
        await Filter().OnAuthorizationAsync(ctx);
        Assert.Null(ctx.Result);
    }

    [Fact]
    public async Task SomeoneWhoIsNotReadOnlyIsUntouched()
    {
        var ctx = Context("POST", EmailRoute, query: "?farmId=farm-ro", user: "someone-else");
        await Filter().OnAuthorizationAsync(ctx);
        Assert.Null(ctx.Result);
    }
}
