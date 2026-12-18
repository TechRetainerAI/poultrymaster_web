namespace PoultryFarmAPIWeb.Models
{
    public class AuditLogModel
    {
        public string Id { get; set; } = string.Empty;
        public string UserId { get; set; } = string.Empty;
        public string UserName { get; set; } = string.Empty;
        public string Action { get; set; } = string.Empty;
        public string Resource { get; set; } = string.Empty;
        public string? ResourceId { get; set; }
        public string? Details { get; set; }
        /// <summary>JSON snapshot of request body / action arguments (and response when available).</summary>
        public string? Data { get; set; }
        public string? IpAddress { get; set; }
        public string? UserAgent { get; set; }
        public DateTime Timestamp { get; set; }
        public string Status { get; set; } = "Success"; // Success | Failed
        public string FarmId { get; set; } = string.Empty;
        /// <summary>
        /// NULL for ordinary activity. A security event type (migration 639):
        /// USER_LOGIN_SUCCESS, USER_LOGIN_FAILURE, USER_LOGOUT, SESSION_EXPIRED,
        /// SESSION_REVOKED, COMPANY_ACCESS_STARTED, LOGIN_ALERTS_CHANGED.
        /// </summary>
        public string? EventType { get; set; }
        /// <summary>The company's name at read time (security events; ordinary rows are the current company).</summary>
        public string? CompanyName { get; set; }
    }

    /// <summary>What the Activity Log page may ask for. Built by the controller after its permission checks.</summary>
    public class AuditLogQuery
    {
        public string FarmId { get; set; } = string.Empty;
        public string? UserId { get; set; }
        public string? Status { get; set; }
        public DateTime? StartUtc { get; set; }
        public DateTime? EndUtc { get; set; }
        /// <summary>null = everything the caller may see; "activity" = ordinary rows only; "security" = security rows only; or one event type.</summary>
        public string? EventType { get; set; }
        /// <summary>Set only when the caller may see login activity: that organisation's security rows are included.</summary>
        public string? SecurityOrgOwnerId { get; set; }
        public int Page { get; set; } = 1;
        public int PageSize { get; set; } = 200;
    }
}


