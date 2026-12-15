using System.Collections.Concurrent;
using System.Data;
using Npgsql;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Business
{
    public class AuditLogService : IAuditLogService
    {
        private readonly string _connectionString;

        /// <summary>
        /// PostgreSQL identifiers are case-sensitive, so a legacy database may hold the table as
        /// "Auditlogs" / "AuditLogs" while this code wants auditlogs.
        /// Resolved name comes from the pg_class catalog (case-insensitive match, schema public), so the
        /// value embedded in the SQL below can only ever be a real table name read back from the catalog —
        /// never caller input — which is what keeps the string interpolation injection-safe.
        /// </summary>
        private static readonly ConcurrentDictionary<string, string> _auditTableByDb = new();

        public AuditLogService(string connectionString)
        {
            _connectionString = connectionString;
        }

        private static string CellString(NpgsqlDataReader reader, int ordinal) =>
            reader.IsDBNull(ordinal) ? string.Empty : reader.GetValue(ordinal)?.ToString() ?? string.Empty;

        private static string? CellStringNullable(NpgsqlDataReader reader, int ordinal) =>
            reader.IsDBNull(ordinal) ? null : reader.GetValue(ordinal)?.ToString();

        private static DateTime CellDateTime(NpgsqlDataReader reader, int ordinal)
        {
            if (reader.IsDBNull(ordinal))
                return default;
            var v = reader.GetValue(ordinal);
            if (v is DateTime dt)
                return dt;
            return DateTime.TryParse(v?.ToString(), System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.RoundtripKind, out var parsed)
                ? parsed
                : default;
        }

        private async Task<string> ResolveAuditLogsTableNameAsync(NpgsqlConnection conn)
        {
            if (conn.State != ConnectionState.Open)
                await conn.OpenAsync();

            var cacheKey = $"{conn.DataSource}\u001f{conn.Database}";
            if (_auditTableByDb.TryGetValue(cacheKey, out var cached))
                return cached;

            // Prefer the lowercase table when multiple casing variants exist (e.g.
            // auditlogs AND "AuditLogs"). ORDER BY c.relname DESC puts lowercase first
            // because lowercase letters sort after uppercase in PostgreSQL's default C
            // collation. This avoids hitting a legacy PascalCase table that may be
            // missing columns the code expects.
            string qualifiedName;
            string rawRelname;
            using (var resolveCmd = new NpgsqlCommand(@"
                SELECT quote_ident(n.nspname) || '.' || quote_ident(c.relname), c.relname
                FROM pg_class c
                JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = 'public'
                  AND c.relkind IN ('r','p')
                  AND lower(c.relname) = lower(@Name)
                ORDER BY c.relname DESC
                LIMIT 1;", conn))
            {
                resolveCmd.Parameters.AddWithValue("@Name", "auditlogs");

                using var rdr = await resolveCmd.ExecuteReaderAsync();
                if (!await rdr.ReadAsync())
                {
                    throw new InvalidOperationException(
                        "No audit log table found in schema public. Run Migrations/007_AddAuditLogsFarmId.sql or database/create-audit-logs-table.sql. " +
                        "If the table exists under a different letter case, rename it to lowercase auditlogs.");
                }

                qualifiedName = rdr.GetString(0);
                rawRelname = rdr.GetString(1);
            }

            // Ensure required columns exist with correct types (older schemas may lack some).
            try
            {
                var cols = new (string name, string type)[] {
                    ("userid", "TEXT"), ("username", "TEXT"), ("farmid", "TEXT"),
                    ("action", "TEXT"), ("resource", "TEXT"), ("resourceid", "TEXT"),
                    ("details", "TEXT"), ("ipaddress", "TEXT"), ("useragent", "TEXT"),
                    ("timestamp", "TIMESTAMPTZ DEFAULT NOW()"), ("status", "TEXT"),
                    ("data", "TEXT"),
                    // 639 (login activity). Added here too so reads work before the migration.
                    ("eventtype", "VARCHAR(40)"), ("orgownerid", "VARCHAR(450)"), ("sessionid", "VARCHAR(100)"),
                };
                foreach (var (colName, colType) in cols)
                {
                    using var chkCmd = new NpgsqlCommand(@"
                        SELECT 1 FROM information_schema.columns
                        WHERE table_schema = 'public'
                          AND table_name = @TableName
                          AND lower(column_name) = @ColName
                        LIMIT 1;", conn);
                    chkCmd.Parameters.AddWithValue("@TableName", rawRelname);
                    chkCmd.Parameters.AddWithValue("@ColName", colName);
                    var exists = await chkCmd.ExecuteScalarAsync();
                    if (exists == null)
                    {
                        using var addCmd = new NpgsqlCommand(
                            $"ALTER TABLE {qualifiedName} ADD COLUMN {colName} {colType} NULL;", conn);
                        await addCmd.ExecuteNonQueryAsync();
                    }
                }
            }
            catch { /* best-effort */ }

            _auditTableByDb[cacheKey] = qualifiedName;
            return qualifiedName;
        }

        /// <summary>Try to find a column by name (case-insensitive). Returns -1 if not present.</summary>
        private static int Col(NpgsqlDataReader reader, string name)
        {
            try { return reader.GetOrdinal(name); }
            catch (IndexOutOfRangeException) { return -1; }
        }

        private static AuditLogModel MapRow(NpgsqlDataReader reader)
        {
            var statusVal = Col(reader, "status") >= 0 ? CellString(reader, Col(reader, "status")) : "";
            return new AuditLogModel
            {
                Id = reader["id"]?.ToString() ?? string.Empty,
                UserId = Col(reader, "userid") >= 0 ? CellString(reader, Col(reader, "userid")) : string.Empty,
                UserName = Col(reader, "username") >= 0 ? CellString(reader, Col(reader, "username")) : string.Empty,
                FarmId = Col(reader, "farmid") >= 0 ? CellString(reader, Col(reader, "farmid")) : string.Empty,
                Action = Col(reader, "action") >= 0 ? CellString(reader, Col(reader, "action")) : string.Empty,
                Resource = Col(reader, "resource") >= 0 ? CellString(reader, Col(reader, "resource")) : string.Empty,
                ResourceId = Col(reader, "resourceid") >= 0 ? CellStringNullable(reader, Col(reader, "resourceid")) : null,
                Details = Col(reader, "details") >= 0 ? CellStringNullable(reader, Col(reader, "details")) : null,
                IpAddress = Col(reader, "ipaddress") >= 0 ? CellStringNullable(reader, Col(reader, "ipaddress")) : null,
                UserAgent = Col(reader, "useragent") >= 0 ? CellStringNullable(reader, Col(reader, "useragent")) : null,
                // Stored as UTC without a zone; say so, or browsers read it as local time.
                Timestamp = Col(reader, "timestamp") >= 0 ? DateTime.SpecifyKind(CellDateTime(reader, Col(reader, "timestamp")), DateTimeKind.Utc) : default,
                Status = string.IsNullOrEmpty(statusVal) ? "Success" : statusVal,
                Data = Col(reader, "data") >= 0 ? CellStringNullable(reader, Col(reader, "data")) : null,
                EventType = Col(reader, "eventtype") >= 0 ? CellStringNullable(reader, Col(reader, "eventtype")) : null,
                CompanyName = Col(reader, "companyname") >= 0 ? CellStringNullable(reader, Col(reader, "companyname")) : null,
            };
        }

        public async Task<List<AuditLogModel>> GetAllAsync(string? userId, string? farmId, string? status, DateTime? startDate, DateTime? endDate, int page, int pageSize)
        {
            var results = new List<AuditLogModel>();

            using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();

            var table = await ResolveAuditLogsTableNameAsync(conn);

            // FarmId: Migrations/007_AddAuditLogsFarmId.sql. Table name: resolved from the catalog above.
            // Cast timestamp column to timestamptz to handle both text and timestamp column types.
            using var cmd = new NpgsqlCommand($@"
                SELECT *
                FROM {table}
                WHERE (@UserId::text IS NULL OR userid::text = @UserId::text)
                  AND (@FarmId::text IS NULL OR farmid::text = @FarmId::text)
                  AND (@Status::text IS NULL OR status::text = @Status::text)
                  AND (@StartDate::timestamptz IS NULL OR ""timestamp""::timestamptz >= @StartDate::timestamptz)
                  AND (@EndDate::timestamptz IS NULL OR ""timestamp""::timestamptz <= @EndDate::timestamptz)
                ORDER BY ""timestamp""::timestamptz DESC
                OFFSET @Offset::int LIMIT @PageSize::int;", conn);

            cmd.Parameters.AddWithValue("@UserId", (object?)userId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@FarmId", (object?)farmId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Status", (object?)status ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@StartDate", (object?)startDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@EndDate", (object?)endDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Offset", Math.Max(0, (page - 1) * pageSize));
            cmd.Parameters.AddWithValue("@PageSize", Math.Max(1, pageSize));

            using var reader = await cmd.ExecuteReaderAsync();
            while (await reader.ReadAsync())
                results.Add(MapRow(reader));

            return results;
        }

        /// <summary>
        /// Recent rows across all farms (developer / platform dashboards). Caller must authorize SystemAdmin or PlatformOwner.
        /// </summary>
        public async Task<List<AuditLogModel>> GetPlatformRecentAsync(int take)
        {
            var cap = Math.Clamp(take, 1, 2000);
            var results = new List<AuditLogModel>();

            using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            var table = await ResolveAuditLogsTableNameAsync(conn);

            using var cmd = new NpgsqlCommand($@"
                SELECT *
                FROM {table}
                ORDER BY timestamp DESC
                LIMIT @Take::int;", conn);
            cmd.Parameters.AddWithValue("@Take", cap);

            using var reader = await cmd.ExecuteReaderAsync();
            while (await reader.ReadAsync())
                results.Add(MapRow(reader));

            return results;
        }

        public async Task<AuditLogModel?> GetByIdAsync(string id)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            var table = await ResolveAuditLogsTableNameAsync(conn);
            // lower(...) on both sides reproduces SQL Server's case-insensitive match on the GUID text
            // (SQL Server rendered uniqueidentifier uppercase; PostgreSQL renders uuid lowercase).
            using var cmd = new NpgsqlCommand($@"
                SELECT *
                FROM {table}
                WHERE lower(id::text) = lower(@Id);", conn);
            cmd.Parameters.AddWithValue("@Id", id);
            using var reader = await cmd.ExecuteReaderAsync();
            if (await reader.ReadAsync())
                return MapRow(reader);
            return null;
        }

        public async Task<string> InsertAsync(AuditLogModel log)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            var table = await ResolveAuditLogsTableNameAsync(conn);
            // PostgreSQL has no table variables: RETURNING hands the generated id straight back to ExecuteScalar.
            using var cmd = new NpgsqlCommand($@"
                INSERT INTO {table} (userid, username, farmid, action, resource, resourceid, details, data, ipaddress, useragent, timestamp, status)
                VALUES (@UserId::text, @UserName, @FarmId::text, @Action, @Resource, @ResourceId, @Details, @Data, @IpAddress, @UserAgent, @Timestamp, @Status::text)
                RETURNING id::text;", conn);

            cmd.Parameters.AddWithValue("@UserId", log.UserId);
            cmd.Parameters.AddWithValue("@UserName", (object?)log.UserName ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@FarmId", (object?)log.FarmId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Action", log.Action);
            cmd.Parameters.AddWithValue("@Resource", (object?)log.Resource ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@ResourceId", (object?)log.ResourceId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Details", (object?)log.Details ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Data", (object?)log.Data ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@IpAddress", (object?)log.IpAddress ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@UserAgent", (object?)log.UserAgent ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Timestamp", log.Timestamp);
            cmd.Parameters.AddWithValue("@Status", log.Status);

            var id = await cmd.ExecuteScalarAsync();
            return id?.ToString() ?? string.Empty;
        }

        public async Task<List<AuditLogModel>> QueryAsync(AuditLogQuery q)
        {
            var results = new List<AuditLogModel>();
            using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            var table = await ResolveAuditLogsTableNameAsync(conn);

            // Two scopes, never mixed up:
            //   ordinary activity  -> this company's rows (farmid), eventtype NULL, as before;
            //   security events    -> this ORGANISATION's rows (orgownerid), only when the
            //                         controller has checked the caller may see them.
            // A security row is never returned through the farmid branch, so a caller
            // without login-activity permission cannot reach one by any filter.
            var wantActivity = q.EventType is null or "activity";
            var wantSecurity = q.SecurityOrgOwnerId is not null && q.EventType is not "activity";
            var oneType = q.EventType is not (null or "activity" or "security") ? q.EventType : null;
            if (oneType is not null) wantActivity = false;

            using var cmd = new NpgsqlCommand($@"
                SELECT a.*, co.name AS companyname
                FROM {table} a
                LEFT JOIN LATERAL (SELECT f.name FROM farms f WHERE f.id = a.farmid OR f.farmid = a.farmid LIMIT 1) co
                       ON a.eventtype IS NOT NULL
                WHERE (
                        (@WantActivity AND a.farmid::text = @FarmId::text AND a.eventtype IS NULL)
                     OR (@WantSecurity AND a.orgownerid = @Org::text AND a.eventtype IS NOT NULL
                         AND (@OneType::text IS NULL OR a.eventtype = @OneType::text))
                      )
                  AND (@UserId::text IS NULL OR a.userid::text = @UserId::text)
                  AND (@Status::text IS NULL OR a.status::text = @Status::text)
                  AND (@StartDate::timestamp IS NULL OR a.""timestamp""::timestamp >= @StartDate::timestamp)
                  AND (@EndDate::timestamp IS NULL OR a.""timestamp""::timestamp < @EndDate::timestamp)
                ORDER BY a.""timestamp""::timestamp DESC
                OFFSET @Offset::int LIMIT @PageSize::int;", conn);

            cmd.Parameters.AddWithValue("@WantActivity", wantActivity);
            cmd.Parameters.AddWithValue("@WantSecurity", wantSecurity);
            cmd.Parameters.AddWithValue("@FarmId", q.FarmId);
            cmd.Parameters.AddWithValue("@Org", (object?)q.SecurityOrgOwnerId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@OneType", (object?)oneType ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@UserId", (object?)q.UserId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Status", (object?)q.Status ?? DBNull.Value);
            // The column holds UTC wall-clock time without a zone.
            cmd.Parameters.AddWithValue("@StartDate", q.StartUtc is { } s0 ? DateTime.SpecifyKind(s0.ToUniversalTime(), DateTimeKind.Unspecified) : DBNull.Value);
            cmd.Parameters.AddWithValue("@EndDate", q.EndUtc is { } e0 ? DateTime.SpecifyKind(e0.ToUniversalTime(), DateTimeKind.Unspecified) : DBNull.Value);
            cmd.Parameters.AddWithValue("@Offset", Math.Max(0, (q.Page - 1) * q.PageSize));
            cmd.Parameters.AddWithValue("@PageSize", Math.Clamp(q.PageSize, 1, 5000));

            using var reader = await cmd.ExecuteReaderAsync();
            while (await reader.ReadAsync())
                results.Add(MapRow(reader));
            return results;
        }

        public async Task<string?> GetOrgOwnerAsync(string farmId)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand(
                "SELECT NULLIF(f.owneruserid, '') FROM farms f WHERE f.id = @F OR f.farmid = @F LIMIT 1", conn);
            cmd.Parameters.AddWithValue("@F", farmId);
            await conn.OpenAsync();
            var v = await cmd.ExecuteScalarAsync();
            return v is null or DBNull ? null : v.ToString();
        }

        public async Task<DateTime?> GetLoginRecordingSinceAsync(string orgOwnerId)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            var table = await ResolveAuditLogsTableNameAsync(conn);
            using var cmd = new NpgsqlCommand(
                $"SELECT min(\"timestamp\") FROM {table} WHERE orgownerid = @O AND eventtype = 'USER_LOGIN_SUCCESS'", conn);
            cmd.Parameters.AddWithValue("@O", orgOwnerId);
            var v = await cmd.ExecuteScalarAsync();
            return v is DateTime d ? DateTime.SpecifyKind(d, DateTimeKind.Utc) : null;
        }

        public async Task<string?> GetSecurityOrgOfAsync(string id)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            var table = await ResolveAuditLogsTableNameAsync(conn);
            using var cmd = new NpgsqlCommand(
                $"SELECT CASE WHEN eventtype IS NULL THEN NULL ELSE COALESCE(orgownerid, '') END FROM {table} WHERE lower(id::text) = lower(@Id)", conn);
            cmd.Parameters.AddWithValue("@Id", id);
            var v = await cmd.ExecuteScalarAsync();
            return v is null or DBNull ? null : v.ToString();
        }

        public async Task<(string Database, int RowCount)> GetDebugInfoAsync()
        {
            using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            var dbName = conn.Database;
            var table = await ResolveAuditLogsTableNameAsync(conn);
            using var cmd = new NpgsqlCommand($"SELECT COUNT(1)::int FROM {table}", conn);
            int count = 0;
            try { count = Convert.ToInt32(await cmd.ExecuteScalarAsync()); }
            catch { count = -1; }
            return (dbName, count);
        }
    }
}


