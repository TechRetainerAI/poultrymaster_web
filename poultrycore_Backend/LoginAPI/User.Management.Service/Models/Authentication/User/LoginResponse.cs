using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;
using System.Linq;
using System.Text;
using System.Threading.Tasks;

namespace User.Management.Service.Models.Authentication.User
{
    public class LoginResponse
    {
        public TokenType AccessToken { get; set; }
        public TokenType RefreshToken { get; set; }

        //Newly added
        public string UserId { get; set; } // Required for OTP verification
        public string Username { get; set; }

        public bool IsStaff { get; set; }       // 👈 Added: tells if user is staff
        public string FarmId { get; set; }      // 👈 Added: tells which farm user belongs to
        public string FarmName { get; set; }
        public string? BusinessOfficeName { get; set; }  // Prompt 2 — owner's HQ name
        public string? OrganizationCode { get; set; }     // Prompt 3 — owner's org code
        public bool IsSubscriber { get; set; }
        public bool IsAdmin { get; set; }
        public string? AdminTitle { get; set; }
        public Dictionary<string, bool>? Permissions { get; set; }
        public Dictionary<string, bool>? FeaturePermissions { get; set; }

        /// <summary>Idle limit of this session in minutes (0 = none, e.g. the mobile app).</summary>
        public int SessionIdleMinutes { get; set; }
        /// <summary>How long before the idle limit the web app warns.</summary>
        public int SessionWarningSeconds { get; set; }
    }

    public class Otp
    {
        public string UserId { get; set; }
        public string UserName { get; set; }
        [Required]
        public string OtpCode { get; set; }
    }
}
