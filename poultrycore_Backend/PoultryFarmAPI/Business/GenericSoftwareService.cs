// Generic SaaS / software company, Groups 1 and 2 (migrations 735, 736): software products,
// client accounts, the support desk, onboarding, licences, agreements and their settings. Every rule lives in the
// spgenericsoftware_* Postgres functions; this class only calls them and passes their
// JSON straight through. It moves no money: plans, subscriptions and bills are only read.

using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    public partial interface IGenericSoftwareService
    {
        Task<string> GetSettingsAsync(string farmId);
        Task SaveSettingsAsync(string farmId, JsonElement data, string? by);
        Task AddOptionAsync(string farmId, string? list, string? name, string? by);
        Task<string> LookupsAsync(string farmId, string? userId);

        Task<string> ListProductsAsync(string farmId);
        Task SaveProductTeamAsync(string farmId, int id, JsonElement data, string? by);
        Task<string> ProductSalesAsync(string farmId, int? id);
        Task<string> ProductCostsAsync(string farmId, int? id);
        Task<int> BillClientProductAsync(string farmId, int customerId, int productId, JsonElement data, string? by);
        Task<string> GetProductAsync(string farmId, int id);
        Task<int> SaveProductAsync(string farmId, JsonElement data, string? by);
        Task ArchiveProductAsync(string farmId, int id, bool archived);
        Task DeleteProductAsync(string farmId, int id);
        Task<int> SavePartAsync(string farmId, int productId, string kind, JsonElement data);
        Task DeletePartAsync(string farmId, int productId, string kind, int id);
        Task SavePlanAsync(string farmId, int productId, int serviceId, JsonElement data);
        Task RemovePlanAsync(string farmId, int productId, int serviceId);

        Task<string> ListClientsAsync(string farmId);
        Task<string> GetClientAsync(string farmId, int id);
        Task<string> ClientMoneyAsync(string farmId, int id);
        Task<int> SaveClientAsync(string farmId, JsonElement data, string? by);
        Task SetHealthAsync(string farmId, int id, string? mark, string? note, string? by);
        Task<int> SaveContactAsync(string farmId, int customerId, JsonElement data);
        Task DeleteContactAsync(string farmId, int customerId, int id);
        Task SaveClientProductAsync(string farmId, int customerId, int productId, JsonElement data);
        Task DeleteClientProductAsync(string farmId, int customerId, int productId);
        Task<int> AddNoteAsync(string farmId, int customerId, JsonElement data, string? by);
        Task DeleteNoteAsync(string farmId, int customerId, int id);

        Task<string> ListTicketsAsync(string farmId, int days);
        Task<string> GetTicketAsync(string farmId, int id);
        Task<int> SaveTicketAsync(string farmId, int? id, JsonElement data, string? by);
        Task MoveTicketAsync(string farmId, int id, string? stage, string? note, string? by);
        Task<int> AddMessageAsync(string farmId, int id, JsonElement data, string? by);
        Task RateTicketAsync(string farmId, int id, int rating, string? note, string? by);
        Task LinkTicketAsync(string farmId, int id, int otherId, bool linked, string? by);
        Task MergeTicketAsync(string farmId, int id, int intoId, string? by);
        Task<int> SaveAnswerAsync(string farmId, JsonElement data);
        Task DeleteAnswerAsync(string farmId, int id);
        Task<string> ListArticlesAsync(string farmId);
        Task<int> SaveArticleAsync(string farmId, JsonElement data, string? by);
        Task DeleteArticleAsync(string farmId, int id);

        // Onboarding, licences, agreements (736)
        Task<string> GetNumbersAsync(string farmId);
        Task SaveNumbersAsync(string farmId, JsonElement data, string? by);
        Task<string> ClientLifecycleAsync(string farmId, int id);
        Task<string> ListChecklistsAsync(string farmId);
        Task<int> SaveChecklistAsync(string farmId, JsonElement data, string? by);
        Task DeleteChecklistAsync(string farmId, int id);
        Task<string> ListOnboardingsAsync(string farmId);
        Task<string> GetOnboardingAsync(string farmId, int id);
        Task<int> SaveOnboardingAsync(string farmId, int? id, JsonElement data, string? by);
        Task<int> SaveOnboardingStepAsync(string farmId, int id, JsonElement data, string? by);
        Task DeleteOnboardingStepAsync(string farmId, int id, int stepId, string? by);
        Task<int> SaveTrainingAsync(string farmId, int id, JsonElement data, string? by);
        Task DeleteTrainingAsync(string farmId, int id, int trainingId);
        Task ActOnOnboardingAsync(string farmId, int id, string action, JsonElement data, string? by);
        Task<string> ListLicencesAsync(string farmId);
        Task<string> GetLicenceAsync(string farmId, int id);
        Task<int> SaveLicenceAsync(string farmId, int? id, JsonElement data, string? by);
        Task ActOnLicenceAsync(string farmId, int id, string action, JsonElement data, string? by);
        Task<int> AddLicenceDeviceAsync(string farmId, int id, JsonElement data, string? by);
        Task RemoveLicenceDeviceAsync(string farmId, int id, int deviceId, string? by);
        Task<string> ListTemplatesAsync(string farmId, bool staff);
        Task<int> SaveTemplateAsync(string farmId, bool staff, JsonElement data, string? by);
        Task DeleteTemplateAsync(string farmId, bool staff, int id);
        Task<string> ListAgreementsAsync(string farmId, bool staff);
        Task<string> GetAgreementAsync(string farmId, bool staff, int id);
        Task<int> SaveAgreementAsync(string farmId, bool staff, int? id, JsonElement data, string? by);
        Task ActOnAgreementAsync(string farmId, bool staff, int id, string action, JsonElement data, string? by);
        Task DeleteAgreementAsync(string farmId, bool staff, int id);
    }

    public partial class GenericSoftwareService : IGenericSoftwareService
    {
        private readonly string _cs;
        // CancellationTimeout -1: drop a line that does not answer at once. Asking the server politely to stop first
        // takes about 15 seconds more when the line is dead.
        public GenericSoftwareService(string cs) => _cs = new NpgsqlConnectionStringBuilder(cs) { CancellationTimeout = -1 }.ConnectionString;

        private static NpgsqlParameter T(string n, string? v) => new(n, NpgsqlDbType.Text) { Value = (object?)v ?? DBNull.Value };
        private static NpgsqlParameter I(string n, int? v) => new(n, NpgsqlDbType.Integer) { Value = (object?)v ?? DBNull.Value };
        private static NpgsqlParameter B(string n, bool v) => new(n, NpgsqlDbType.Boolean) { Value = v };
        private static NpgsqlParameter J(string n, JsonElement v) => new(n, NpgsqlDbType.Jsonb) { Value = v.GetRawText() };

        /// <summary>SELECT fn(@farm, ...) with the parameters in order.</summary>
        private async Task<object?> CallAsync(string fn, string farmId, params NpgsqlParameter[] ps)
        {
            await using var c = new NpgsqlConnection(_cs);
            var args = string.Concat(ps.Select(p => ", @" + p.ParameterName));
            await using var cmd = new NpgsqlCommand($"SELECT spgenericsoftware_{fn}(@farm{args})", c);
            cmd.Parameters.Add(T("farm", farmId));
            cmd.Parameters.AddRange(ps);
            await OpenAliveAsync(c);
            return await cmd.ExecuteScalarAsync();
        }

        /// <summary>
        /// Opens a connection that answers. A pooled one whose line was cut (the Cloud SQL proxy, a sleeping
        /// computer) looks open, and the first command on it waits 30 seconds and fails. So ask a small question
        /// first and take another connection when nothing comes back. Nothing of the caller's was sent yet, so this
        /// is safe before a save too.
        /// </summary>
        private static async Task OpenAliveAsync(NpgsqlConnection c)
        {
            for (var tries = 1; ; tries++)
            {
                await c.OpenAsync();
                try
                {
                    await using var ping = new NpgsqlCommand("SELECT 1", c) { CommandTimeout = 4 };
                    await ping.ExecuteScalarAsync();
                    return;
                }
                catch (NpgsqlException ex) when (ex is not PostgresException && tries < 3)
                {
                    await c.CloseAsync();
                    NpgsqlConnection.ClearPool(c);   // the others waiting in the pool were most likely cut too
                }
            }
        }

        private async Task<string> JsonAsync(string fn, string farmId, params NpgsqlParameter[] ps)
        {
            var v = await CallAsync(fn, farmId, ps);
            return v is null or DBNull ? "null" : v.ToString()!;
        }

        private async Task<int> IntAsync(string fn, string farmId, params NpgsqlParameter[] ps) =>
            Convert.ToInt32(await CallAsync(fn, farmId, ps));

        // ---- Settings and lists ----
        public Task<string> GetSettingsAsync(string farmId) => JsonAsync("settings_get", farmId);
        public Task SaveSettingsAsync(string farmId, JsonElement data, string? by) => CallAsync("settings_save", farmId, J("d", data), T("b", by));
        public Task AddOptionAsync(string farmId, string? list, string? name, string? by) => CallAsync("option_add", farmId, T("l", list), T("n", name), T("b", by));
        public Task<string> LookupsAsync(string farmId, string? userId) => JsonAsync("lookups", farmId, T("u", userId));

        // ---- Software products ----
        public Task<string> ListProductsAsync(string farmId) => JsonAsync("product_list", farmId);
        public Task SaveProductTeamAsync(string farmId, int id, JsonElement data, string? by) => CallAsync("product_team", farmId, I("i", id), J("d", data), T("b", by));
        public Task<string> ProductSalesAsync(string farmId, int? id) => id is int one ? JsonAsync("product_sales", farmId, I("i", one)) : JsonAsync("products_sales", farmId);
        public Task<string> ProductCostsAsync(string farmId, int? id) => id is int one ? JsonAsync("product_costs", farmId, I("i", one)) : JsonAsync("products_costs", farmId);
        public Task<int> BillClientProductAsync(string farmId, int customerId, int productId, JsonElement data, string? by) => IntAsync("clientproduct_bill", farmId, I("c", customerId), I("p", productId), J("d", data), T("b", by));
        public Task<string> GetProductAsync(string farmId, int id) => JsonAsync("product_get", farmId, I("i", id));
        /// <summary>
        /// The form of a software also holds its team (staffIds, leadId). Both are saved in one go, so a refused team never
        /// leaves a half-saved software behind. A save without staffIds leaves the team alone.
        /// </summary>
        public async Task<int> SaveProductAsync(string farmId, JsonElement data, string? by)
        {
            if (data.ValueKind != JsonValueKind.Object || !data.TryGetProperty("staffIds", out _)) return await IntAsync("product_save", farmId, J("d", data), T("b", by));
            await using var c = new NpgsqlConnection(_cs);
            await OpenAliveAsync(c);
            await using var tx = await c.BeginTransactionAsync();
            await using var save = new NpgsqlCommand("SELECT spgenericsoftware_product_save(@farm, @d, @b)", c, tx);
            save.Parameters.AddRange(new[] { T("farm", farmId), J("d", data), T("b", by) });
            var id = Convert.ToInt32(await save.ExecuteScalarAsync());
            await using var team = new NpgsqlCommand("SELECT spgenericsoftware_product_team(@farm, @i, @d, @b)", c, tx);
            team.Parameters.AddRange(new[] { T("farm", farmId), I("i", id), J("d", data), T("b", by) });
            await team.ExecuteNonQueryAsync();
            await tx.CommitAsync();
            return id;
        }
        public Task ArchiveProductAsync(string farmId, int id, bool archived) => CallAsync("product_archive", farmId, I("i", id), B("a", archived));
        public Task DeleteProductAsync(string farmId, int id) => CallAsync("product_delete", farmId, I("i", id));
        public Task<int> SavePartAsync(string farmId, int productId, string kind, JsonElement data) => IntAsync("part_save", farmId, I("p", productId), T("k", kind), J("d", data));
        public Task DeletePartAsync(string farmId, int productId, string kind, int id) => CallAsync("part_delete", farmId, I("p", productId), T("k", kind), I("i", id));
        public Task SavePlanAsync(string farmId, int productId, int serviceId, JsonElement data) => CallAsync("plan_save", farmId, I("p", productId), I("s", serviceId), J("d", data));
        public Task RemovePlanAsync(string farmId, int productId, int serviceId) => CallAsync("plan_remove", farmId, I("p", productId), I("s", serviceId));

        // ---- Client accounts ----
        public Task<string> ListClientsAsync(string farmId) => JsonAsync("client_list", farmId);
        public Task<string> GetClientAsync(string farmId, int id) => JsonAsync("client_get", farmId, I("i", id));
        public Task<string> ClientMoneyAsync(string farmId, int id) => JsonAsync("client_money", farmId, I("i", id));
        public Task<int> SaveClientAsync(string farmId, JsonElement data, string? by) => IntAsync("client_save", farmId, J("d", data), T("b", by));
        public Task SetHealthAsync(string farmId, int id, string? mark, string? note, string? by) => CallAsync("client_health", farmId, I("i", id), T("m", mark), T("n", note), T("b", by));
        public Task<int> SaveContactAsync(string farmId, int customerId, JsonElement data) => IntAsync("contact_save", farmId, I("c", customerId), J("d", data));
        public Task DeleteContactAsync(string farmId, int customerId, int id) => CallAsync("contact_delete", farmId, I("c", customerId), I("i", id));
        public Task SaveClientProductAsync(string farmId, int customerId, int productId, JsonElement data) => CallAsync("clientproduct_save", farmId, I("c", customerId), I("p", productId), J("d", data));
        public Task DeleteClientProductAsync(string farmId, int customerId, int productId) => CallAsync("clientproduct_delete", farmId, I("c", customerId), I("p", productId));
        public Task<int> AddNoteAsync(string farmId, int customerId, JsonElement data, string? by) => IntAsync("note_add", farmId, I("c", customerId), J("d", data), T("b", by));
        public Task DeleteNoteAsync(string farmId, int customerId, int id) => CallAsync("note_delete", farmId, I("c", customerId), I("i", id));

        // ---- Support desk ----
        public Task<string> ListTicketsAsync(string farmId, int days) => JsonAsync("ticket_list", farmId, I("d", days));
        public Task<string> GetTicketAsync(string farmId, int id) => JsonAsync("ticket_get", farmId, I("i", id));
        public Task<int> SaveTicketAsync(string farmId, int? id, JsonElement data, string? by) => IntAsync("ticket_save", farmId, I("i", id), J("d", data), T("b", by));
        public Task MoveTicketAsync(string farmId, int id, string? stage, string? note, string? by) => CallAsync("ticket_move", farmId, I("i", id), T("s", stage), T("n", note), T("b", by));
        public Task<int> AddMessageAsync(string farmId, int id, JsonElement data, string? by) => IntAsync("ticket_message", farmId, I("i", id), J("d", data), T("b", by));
        public Task RateTicketAsync(string farmId, int id, int rating, string? note, string? by) => CallAsync("ticket_rate", farmId, I("i", id), I("r", rating), T("n", note), T("b", by));
        public Task LinkTicketAsync(string farmId, int id, int otherId, bool linked, string? by) => CallAsync("ticket_link", farmId, I("i", id), I("o", otherId), B("l", linked), T("b", by));
        public Task MergeTicketAsync(string farmId, int id, int intoId, string? by) => CallAsync("ticket_merge", farmId, I("i", id), I("o", intoId), T("b", by));
        public Task<int> SaveAnswerAsync(string farmId, JsonElement data) => IntAsync("answer_save", farmId, J("d", data));
        public Task DeleteAnswerAsync(string farmId, int id) => CallAsync("answer_delete", farmId, I("i", id));
        public Task<string> ListArticlesAsync(string farmId) => JsonAsync("article_list", farmId);
        public Task<int> SaveArticleAsync(string farmId, JsonElement data, string? by) => IntAsync("article_save", farmId, J("d", data), T("b", by));
        public Task DeleteArticleAsync(string farmId, int id) => CallAsync("article_delete", farmId, I("i", id));

        // ---- Onboarding, licences, agreements (736) ----
        public Task<string> GetNumbersAsync(string farmId) => JsonAsync("numbers_get", farmId);
        public Task SaveNumbersAsync(string farmId, JsonElement data, string? by) => CallAsync("numbers_save", farmId, J("d", data), T("b", by));
        public Task<string> ClientLifecycleAsync(string farmId, int id) => JsonAsync("client_lifecycle", farmId, I("i", id));

        public Task<string> ListChecklistsAsync(string farmId) => JsonAsync("checklist_list", farmId);
        public Task<int> SaveChecklistAsync(string farmId, JsonElement data, string? by) => IntAsync("checklist_save", farmId, J("d", data), T("b", by));
        public Task DeleteChecklistAsync(string farmId, int id) => CallAsync("checklist_delete", farmId, I("i", id));
        public Task<string> ListOnboardingsAsync(string farmId) => JsonAsync("onboarding_list", farmId);
        public Task<string> GetOnboardingAsync(string farmId, int id) => JsonAsync("onboarding_get", farmId, I("i", id));
        public Task<int> SaveOnboardingAsync(string farmId, int? id, JsonElement data, string? by) => IntAsync("onboarding_save", farmId, I("i", id), J("d", data), T("b", by));
        public Task<int> SaveOnboardingStepAsync(string farmId, int id, JsonElement data, string? by) => IntAsync("onboarding_step", farmId, I("i", id), J("d", data), T("b", by));
        public Task DeleteOnboardingStepAsync(string farmId, int id, int stepId, string? by) => CallAsync("onboarding_stepdelete", farmId, I("i", id), I("s", stepId), T("b", by));
        public Task<int> SaveTrainingAsync(string farmId, int id, JsonElement data, string? by) => IntAsync("onboarding_training", farmId, I("i", id), J("d", data), T("b", by));
        public Task DeleteTrainingAsync(string farmId, int id, int trainingId) => CallAsync("onboarding_trainingdelete", farmId, I("i", id), I("t", trainingId));
        public Task ActOnOnboardingAsync(string farmId, int id, string action, JsonElement data, string? by) => CallAsync("onboarding_act", farmId, I("i", id), T("a", action), J("d", data), T("b", by));

        public Task<string> ListLicencesAsync(string farmId) => JsonAsync("licence_list", farmId);
        public Task<string> GetLicenceAsync(string farmId, int id) => JsonAsync("licence_get", farmId, I("i", id));
        public Task<int> SaveLicenceAsync(string farmId, int? id, JsonElement data, string? by) => IntAsync("licence_save", farmId, I("i", id), J("d", data), T("b", by));
        public Task ActOnLicenceAsync(string farmId, int id, string action, JsonElement data, string? by) => CallAsync("licence_act", farmId, I("i", id), T("a", action), J("d", data), T("b", by));
        public Task<int> AddLicenceDeviceAsync(string farmId, int id, JsonElement data, string? by) => IntAsync("licence_device", farmId, I("i", id), J("d", data), T("b", by));
        public Task RemoveLicenceDeviceAsync(string farmId, int id, int deviceId, string? by) => CallAsync("licence_deviceremove", farmId, I("i", id), I("v", deviceId), T("b", by));

        public Task<string> ListTemplatesAsync(string farmId, bool staff) => JsonAsync("template_list", farmId, B("s", staff));
        public Task<int> SaveTemplateAsync(string farmId, bool staff, JsonElement data, string? by) => IntAsync("template_save", farmId, B("s", staff), J("d", data), T("b", by));
        public Task DeleteTemplateAsync(string farmId, bool staff, int id) => CallAsync("template_delete", farmId, B("s", staff), I("i", id));
        public Task<string> ListAgreementsAsync(string farmId, bool staff) => JsonAsync("agreement_list", farmId, B("s", staff));
        public Task<string> GetAgreementAsync(string farmId, bool staff, int id) => JsonAsync("agreement_get", farmId, B("s", staff), I("i", id));
        public Task<int> SaveAgreementAsync(string farmId, bool staff, int? id, JsonElement data, string? by) => IntAsync("agreement_save", farmId, B("s", staff), I("i", id), J("d", data), T("b", by));
        public Task ActOnAgreementAsync(string farmId, bool staff, int id, string action, JsonElement data, string? by) => CallAsync("agreement_act", farmId, B("s", staff), I("i", id), T("a", action), J("d", data), T("b", by));
        public Task DeleteAgreementAsync(string farmId, bool staff, int id) => CallAsync("agreement_delete", farmId, B("s", staff), I("i", id));
    }
}
