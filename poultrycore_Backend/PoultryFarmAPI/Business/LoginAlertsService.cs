using Npgsql;

namespace PoultryFarmAPIWeb.Business
{
    public class LoginAlertSettingsModel
    {
        public bool Enabled { get; set; }
        public bool NotifyOwner { get; set; } = true;
        public bool IncludeIp { get; set; }
        public string? OwnerEmail { get; set; }
        public bool OwnerEmailConfirmed { get; set; }
        public DateTime? UpdatedAt { get; set; }
        public string? UpdatedBy { get; set; }
        public DateTime? RecordingSince { get; set; }
        /// <summary>Set by the controller: may the caller change these settings.</summary>
        public bool CanManage { get; set; }
        public List<LoginAlertRecipientModel> Recipients { get; set; } = new();
    }

    public class LoginAlertRecipientModel
    {
        public long Id { get; set; }
        public string Email { get; set; } = "";
        public DateTime AddedAt { get; set; }
        public string? AddedBy { get; set; }
        public DateTime? VerifiedAt { get; set; }
        public bool Pending { get; set; }
    }

    public class LoginAlertSettingsSaveRequest
    {
        public bool Enabled { get; set; }
        public bool NotifyOwner { get; set; } = true;
        public bool IncludeIp { get; set; }
    }

    public class LoginAlertRecipientAddRequest
    {
        public string Email { get; set; } = "";
    }

    /// <summary>Login alert settings for one organisation (migration 639). The controller checks permission first.</summary>
    public interface ILoginAlertsService
    {
        Task<LoginAlertSettingsModel> GetAsync(string ownerUserId);
        Task SaveAsync(string ownerUserId, string actorId, LoginAlertSettingsSaveRequest request);
        Task<long> AddRecipientAsync(string ownerUserId, string actorId, string email);
        Task RemoveRecipientAsync(string ownerUserId, string actorId, long recipientId);
        Task ResendVerificationAsync(string ownerUserId, string actorId, long recipientId);
    }

    public class LoginAlertsService : ILoginAlertsService
    {
        private readonly string _connectionString;
        public LoginAlertsService(string connectionString) => _connectionString = connectionString;

        private static DateTime? Utc(NpgsqlDataReader r, int i) =>
            r.IsDBNull(i) ? null : DateTime.SpecifyKind(r.GetDateTime(i), DateTimeKind.Utc);

        public async Task<LoginAlertSettingsModel> GetAsync(string ownerUserId)
        {
            var model = new LoginAlertSettingsModel();
            await using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            await using (var cmd = new NpgsqlCommand("SELECT * FROM fnloginalerts_get(@O::text)", conn))
            {
                cmd.Parameters.AddWithValue("@O", ownerUserId);
                await using var r = await cmd.ExecuteReaderAsync();
                if (await r.ReadAsync())
                {
                    model.Enabled = r.GetBoolean(0);
                    model.NotifyOwner = r.GetBoolean(1);
                    model.IncludeIp = r.GetBoolean(2);
                    model.OwnerEmail = r.IsDBNull(3) ? null : r.GetString(3);
                    model.OwnerEmailConfirmed = r.GetBoolean(4);
                    model.UpdatedAt = Utc(r, 5);
                    model.UpdatedBy = r.IsDBNull(6) ? null : r.GetString(6);
                    model.RecordingSince = Utc(r, 7);
                }
            }
            await using (var cmd = new NpgsqlCommand("SELECT * FROM fnloginalerts_recipients(@O::text)", conn))
            {
                cmd.Parameters.AddWithValue("@O", ownerUserId);
                await using var r = await cmd.ExecuteReaderAsync();
                while (await r.ReadAsync())
                {
                    model.Recipients.Add(new LoginAlertRecipientModel
                    {
                        Id = r.GetInt64(0),
                        Email = r.GetString(1),
                        AddedAt = Utc(r, 2) ?? default,
                        AddedBy = r.IsDBNull(3) ? null : r.GetString(3),
                        VerifiedAt = Utc(r, 4),
                        Pending = r.GetBoolean(5),
                    });
                }
            }
            return model;
        }

        public async Task SaveAsync(string ownerUserId, string actorId, LoginAlertSettingsSaveRequest request)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand(
                "SELECT sploginalerts_save(@O::text, @A::text, @E::boolean, @N::boolean, @I::boolean)", conn);
            cmd.Parameters.AddWithValue("@O", ownerUserId);
            cmd.Parameters.AddWithValue("@A", actorId);
            cmd.Parameters.AddWithValue("@E", request.Enabled);
            cmd.Parameters.AddWithValue("@N", request.NotifyOwner);
            cmd.Parameters.AddWithValue("@I", request.IncludeIp);
            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task<long> AddRecipientAsync(string ownerUserId, string actorId, string email)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand("SELECT sploginalerts_addrecipient(@O::text, @A::text, @E::text)", conn);
            cmd.Parameters.AddWithValue("@O", ownerUserId);
            cmd.Parameters.AddWithValue("@A", actorId);
            cmd.Parameters.AddWithValue("@E", email);
            await conn.OpenAsync();
            return Convert.ToInt64(await cmd.ExecuteScalarAsync());
        }

        public async Task RemoveRecipientAsync(string ownerUserId, string actorId, long recipientId)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand("SELECT sploginalerts_removerecipient(@O::text, @A::text, @R::bigint)", conn);
            cmd.Parameters.AddWithValue("@O", ownerUserId);
            cmd.Parameters.AddWithValue("@A", actorId);
            cmd.Parameters.AddWithValue("@R", recipientId);
            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task ResendVerificationAsync(string ownerUserId, string actorId, long recipientId)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand("SELECT sploginalerts_resendverify(@O::text, @A::text, @R::bigint)", conn);
            cmd.Parameters.AddWithValue("@O", ownerUserId);
            cmd.Parameters.AddWithValue("@A", actorId);
            cmd.Parameters.AddWithValue("@R", recipientId);
            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }
    }
}
