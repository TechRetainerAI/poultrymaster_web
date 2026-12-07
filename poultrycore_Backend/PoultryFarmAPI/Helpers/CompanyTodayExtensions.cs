// The company's business date, for controllers that default a report's "to"
// date when the caller sent none (regional settings, migration 587).
//
// DateTime.Today is the SERVER's day (UTC on Cloud Run), which for a company in
// New York is already tomorrow every evening. This asks fncompany_businessdate
// (through ICompanyTimeService), the one definition of "today" for a company.
// Falls back to the UTC date only if that call fails, which is what the old
// code effectively did.

using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;

namespace PoultryFarmAPIWeb.Helpers
{
    public static class CompanyTodayExtensions
    {
        public static async Task<DateTime> CompanyTodayAsync(this ControllerBase controller, string farmId)
        {
            try
            {
                var svc = controller.HttpContext?.RequestServices?.GetService(typeof(ICompanyTimeService)) as ICompanyTimeService;
                if (svc is not null && !string.IsNullOrWhiteSpace(farmId))
                    return (await svc.GetBusinessDateAsync(farmId)).Date;
            }
            catch
            {
                // fall through to UTC
            }
            return DateTime.UtcNow.Date;
        }
    }
}
