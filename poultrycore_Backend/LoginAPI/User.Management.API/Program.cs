using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;
using Microsoft.OpenApi.Models;
using User.Management.Data;
using Stripe;
using System.Configuration;
using System.Text;
using User.Management.API;
using User.Management.API.Models;
using User.Management.Data.Models;
using User.Management.Service.Models;
using User.Management.Service.Services;
using SubscriptionService = User.Management.Service.Services.SubscriptionService;

// PostgreSQL: table columns are `timestamp without time zone`. Without this
// switch Npgsql 6+ refuses DateTime values whose Kind is Utc for those columns.
AppContext.SetSwitch("Npgsql.EnableLegacyTimestampBehavior", true);

var builder = WebApplication.CreateBuilder(args);

// Optional appsettings.Local.json — gitignored overlay for local-dev secrets
// (e.g. EmailConfiguration.Password = Gmail App Password). Loaded after the
// committed Development overlay so it wins. Not loaded in containerized
// Cloud Run since the file is never shipped; prod uses env vars.
// Development-only: in Cloud Run (Production) this must NOT load, or it would
// override the real env-var secrets (it previously shadowed the Resend key).
if (builder.Environment.IsDevelopment())
    builder.Configuration.AddJsonFile("appsettings.Local.json", optional: true, reloadOnChange: true);

// For Entity Framework
var configuration = builder.Configuration;
var connectionString = configuration.GetConnectionString("ConnStr");
if (string.IsNullOrWhiteSpace(connectionString))
{
    throw new InvalidOperationException(
        "Connection string 'ConnStr' is missing or empty. Set ConnectionStrings__ConnStr on Cloud Run to your Cloud SQL SQL Server connection string (or use User Secrets locally).");
}
// Main address first; if it doesn't answer, the fallback (a local Cloud SQL
// proxy on 127.0.0.1:5433 in Development). See Helpers/DbConnectionFallback.cs.
connectionString = PoultryCore.Db.DbConnectionFallback.Resolve(configuration, "ConnStr", builder.Environment.IsDevelopment());

builder.Services.AddDbContext<ApplicationDbContext>(options =>
    options.UseNpgsql(connectionString, sql =>
        sql.EnableRetryOnFailure(
            maxRetryCount: 3,
            maxRetryDelay: TimeSpan.FromSeconds(10),
            errorCodesToAdd: null)));
// Lowercase identifier mapping is done explicitly in
// ApplicationDbContext.OnModelCreating — a naming convention cannot override the
// table names IdentityDbContext pins with ToTable().

//configure stripe
StripeConfiguration.ApiKey = builder.Configuration.GetValue<string>("StripeSettings:PrivateKey");
builder.Services.Configure<StripeSettings>(builder.Configuration.GetSection("StripeSettings"));
builder.Services.Configure<PaystackSettings>(opts =>
{
	builder.Configuration.GetSection("PaystackSettings").Bind(opts);
	// Cloud Run / Linux: use PaystackSettings__SecretKey (double underscore). Colons in env names are awkward.
	// Flat names are easier in some consoles:
	if (string.IsNullOrWhiteSpace(opts.SecretKey))
		opts.SecretKey = (builder.Configuration["PAYSTACK_SECRET_KEY"] ?? "").Trim();
	if (string.IsNullOrWhiteSpace(opts.PublicKey))
		opts.PublicKey = (builder.Configuration["PAYSTACK_PUBLIC_KEY"] ?? "").Trim();
	opts.SecretKey = opts.SecretKey.Trim();
	opts.PublicKey = opts.PublicKey.Trim();
});
builder.Services.Configure<FarmSubscriptionOptions>(builder.Configuration.GetSection("FarmSubscription"));

// Cloud Run / reverse proxies
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    options.KnownNetworks.Clear();
    options.KnownProxies.Clear();
});

// CORS Configuration: Allow Next.js frontend
builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowOrigin", corsBuilder =>
    {
        var allowedOrigins = new List<string>
        {
            "http://localhost:3000",
            "https://localhost:3000",
            "http://localhost:3001",
            "https://localhost:3001",
            "https://localhost:7278"  // WebApp if needed
        };

        // Get production frontend URL from configuration
        var frontendBaseUrl = configuration["FrontendApp:BaseUrl"];
        if (!string.IsNullOrEmpty(frontendBaseUrl) && !allowedOrigins.Contains(frontendBaseUrl))
        {
            allowedOrigins.Add(frontendBaseUrl);
        }

        // Get additional allowed origins from configuration
        var additionalOrigins = configuration.GetSection("AllowedOrigins").Get<string[]>();
        if (additionalOrigins != null && additionalOrigins.Length > 0)
        {
            foreach (var origin in additionalOrigins)
            {
                if (!string.IsNullOrEmpty(origin) && !allowedOrigins.Contains(origin))
                {
                    allowedOrigins.Add(origin);
                }
            }
        }

        // Use flexible origin checking to allow both configured origins and ngrok domains
        corsBuilder
            .SetIsOriginAllowed(origin =>
            {
                if (string.IsNullOrEmpty(origin))
                    return false;

                // Allow localhost in any environment
                if (origin.StartsWith("http://localhost:") || origin.StartsWith("https://localhost:"))
                    return true;

                // Allow configured origins
                if (allowedOrigins.Contains(origin))
                    return true;

                // Allow ngrok domains (useful for testing even in production)
                // This allows temporary ngrok URLs for testing without code changes
                if (origin.Contains(".ngrok-free.app") || 
                    origin.Contains(".ngrok.io") || 
                    origin.Contains(".ngrok-free.dev") ||
                    origin.Contains(".ngrok.app"))
                    return true;

                // Production web app + Render / legacy hostnames (align with Farm API)
                if (origin.Contains("poultrymaster.com", StringComparison.OrdinalIgnoreCase) ||
                    origin.Contains("techretainer.com", StringComparison.OrdinalIgnoreCase) ||
                    origin.Contains(".onrender.com", StringComparison.OrdinalIgnoreCase))
                    return true;

                // Google Cloud Run frontends (separate admin / registry sites on *.run.app)
                if (origin.Contains(".run.app", StringComparison.OrdinalIgnoreCase))
                    return true;

                return false;
            })
            .AllowAnyHeader()
            .AllowAnyMethod()
            .AllowCredentials();
    });
});

builder.Services.AddTransient<UserProfileDAL>(provider => new UserProfileDAL(connectionString));
builder.Services.AddScoped<IUserProfileService, UserProfileService>();

// If UserProfileDAL needs a connection string directly
builder.Services.AddScoped<IUserProfileDAL>(provider =>
{
    //var config = provider.GetRequiredService<IConfiguration>();
    return new UserProfileDAL(connectionString);
});

// Configure Identity with simple password requirements
builder.Services.AddIdentity<ApplicationUser, IdentityRole>(options =>
{
    // Simple password requirements - minimal restrictions for easy account creation
    options.Password.RequireDigit = false;
    options.Password.RequireNonAlphanumeric = false;
    options.Password.RequireUppercase = false;
    options.Password.RequireLowercase = false;
    options.Password.RequiredLength = 4;
    options.Password.RequiredUniqueChars = 1;
    
    // Account lockout policy
    options.Lockout.DefaultLockoutTimeSpan = TimeSpan.FromMinutes(15);
    options.Lockout.MaxFailedAccessAttempts = 5;
    options.Lockout.AllowedForNewUsers = true;
    
    // Other identity options
    options.Tokens.ProviderMap["Email"] = new TokenProviderDescriptor(typeof(EmailTokenProvider<ApplicationUser>));
}).AddEntityFrameworkStores<ApplicationDbContext>()
    .AddDefaultTokenProviders();



builder.Services.Configure<DataProtectionTokenProviderOptions>(options =>
{
    // Set the expiration time for the OTP
    options.TokenLifespan = TimeSpan.FromMinutes(5); // Adjust the time span as needed
});


//Add Config for Required Email
builder.Services.Configure<IdentityOptions>(
    opts => opts.SignIn.RequireConfirmedEmail = true
    );

// Cloud Run: set JWT__Secret (non-empty, >= 32 bytes for HS256). Empty → IDX10703.
var jwtSecret = configuration["JWT:Secret"]?.Trim();
if (string.IsNullOrWhiteSpace(jwtSecret))
{
    throw new InvalidOperationException(
        "JWT:Secret is not configured. In Cloud Run → Login service → Variables, set JWT__Secret to your signing key.");
}

var jwtKeyBytes = Encoding.UTF8.GetBytes(jwtSecret);
if (jwtKeyBytes.Length < 32)
{
    throw new InvalidOperationException(
        "JWT:Secret is too short: use at least 32 characters for HS256.");
}

// Adding Authentication
builder.Services.AddAuthentication(options =>
{
    options.DefaultAuthenticateScheme = JwtBearerDefaults.AuthenticationScheme;
    options.DefaultChallengeScheme = JwtBearerDefaults.AuthenticationScheme;
    options.DefaultScheme = JwtBearerDefaults.AuthenticationScheme;
}).AddJwtBearer(options =>
{
    // Map JWT short names (e.g. "email") to ClaimTypes.* so FindFirstValue(ClaimTypes.Email) works.
    options.MapInboundClaims = true;
    options.SaveToken = true;
    options.RequireHttpsMetadata = false;
    options.TokenValidationParameters = new TokenValidationParameters()
    {
        ValidateIssuer = true,
        ValidateAudience = true,
        ValidateLifetime = true,
        ValidateIssuerSigningKey = true,
        ClockSkew = TimeSpan.Zero,

        ValidAudience = configuration["JWT:ValidAudience"],
        ValidIssuer = configuration["JWT:ValidIssuer"],

        //new
        // Use a custom validator to allow multiple audiences
        AudienceValidator = (audiences, securityToken, validationParameters) =>
        {
            // Define the allowed audiences
            var allowedAudiences = new List<string>
                {
                    configuration["JWT:ValidAudience"], // loginapi issuing token
                    "https://localhost:7190"  // PoultryAPI
                };

            // Check if any of the token's audiences match one of the allowed values
            return audiences != null && audiences.Any(a => allowedAudiences.Contains(a));
        },



        IssuerSigningKey = new SymmetricSecurityKey(jwtKeyBytes)
    };
    // Sessions (migration 637): every authenticated request checks its session
    // is still alive, and 401s say why (token_expired vs session_ended).
    options.Events = User.Management.API.Helpers.SessionGuard.Events();
});

builder.Services.AddMemoryCache();
builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<User.Management.Data.SessionDAL>(_ => new User.Management.Data.SessionDAL(connectionString));
// Login alert emails (migration 639): the sign-in queues them, this worker sends them.
builder.Services.AddSingleton(_ => new User.Management.Data.NotificationOutboxDAL(connectionString));
builder.Services.AddHostedService<User.Management.API.Helpers.LoginAlertWorker>();
builder.Services.AddScoped<User.Management.API.Helpers.SessionGuard>();
builder.Services.AddRateLimiter(User.Management.API.Helpers.SessionRateLimits.Add);

// Register IHttpClientFactory
builder.Services.AddHttpClient();

builder.Services.AddTransient<ISubscriptionDAL>(provider => new SubscriptionDAL(connectionString));
builder.Services.AddTransient<ISubscriptionService, SubscriptionService>();

builder.Services.Configure<DataProtectionTokenProviderOptions>(options =>
{
    options.TokenLifespan = TimeSpan.FromHours(3); // Set token lifespan as needed
});


//Add Email Configs
var emailConfig = configuration.GetSection("EmailConfiguration").Get<EmailConfiguration>();
builder.Services.AddSingleton(emailConfig);

builder.Services.AddScoped<IEmailService, EmailService>();
builder.Services.AddScoped<IUserManagement, UserManagement>();

// Register Admin Service for employee management
builder.Services.AddScoped<IAdminService, AdminService>();

// Register UserDataDAL with the connection string
builder.Services.AddScoped<IUserDataDAL>(provider => new UserDataDAL(connectionString));
// Register the service
builder.Services.AddScoped<IUserService, UserService>();

// Multi-company / Companies endpoints (GET /api/Companies/mine, POST, switch)
builder.Services.AddScoped<ICompanyDAL>(provider => new CompanyDAL(connectionString));
builder.Services.AddScoped<ICompanyService, CompanyService>();

// Audit logger — writes to the same dbo.AuditLogs table the Farm API filter
// populates. Login API doesn't have a global filter; controllers call this
// explicitly for actions that should appear in the audit trail (employee
// create is the first; 2FA toggles / profile updates can opt in later).
builder.Services.AddSingleton<IAuditLogger>(_ => new AuditLogger(connectionString));



builder.Services.AddControllers();
// Learn more about configuring Swagger/OpenAPI at https://aka.ms/aspnetcore/swashbuckle
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(option =>
{
    option.SwaggerDoc("v1", new OpenApiInfo { Title = "Auth API", Version = "v1" });
    option.AddSecurityDefinition("Bearer", new OpenApiSecurityScheme
    {
        In = ParameterLocation.Header,
        Description = "Please enter a valid token",
        Name = "Authorization",
        Type = SecuritySchemeType.Http,
        BearerFormat = "JWT",
        Scheme = "Bearer"
    });
    option.AddSecurityRequirement(new OpenApiSecurityRequirement
    {
        {
            new OpenApiSecurityScheme
            {
                Reference = new OpenApiReference
                {
                    Type=ReferenceType.SecurityScheme,
                    Id="Bearer"
                }
            },
            new string[]{}
        }
    });
});


var app = builder.Build();

app.UseForwardedHeaders();

// Must run before routing/endpoints so 404s from MapControllers are handled correctly.
app.UseStatusCodePages(async context =>
{
    var ctx = context.HttpContext;
    if (ctx.Response.StatusCode != 404)
        return;
    if (ctx.Request.Path.StartsWithSegments("/api"))
    {
        ctx.Response.ContentType = "application/json; charset=utf-8";
        await ctx.Response.WriteAsJsonAsync(new
        {
            message = "Not found",
            path = ctx.Request.Path.Value,
        });
        return;
    }
    ctx.Response.ContentType = "text/html; charset=utf-8";
    await ctx.Response.WriteAsync(
        "<html><body><h1>Page not found</h1><p>The page you are looking for does not exist. Please check the URL or visit the <a href='/'>homepage</a>.</p></body></html>");
});

// Configure the HTTP request pipeline.
if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseRouting();
// CORS must run before HTTPS redirect. On Cloud Run, TLS ends at the edge; redirecting the
// container's HTTP request (especially OPTIONS preflight) often drops CORS headers → browser error.
app.UseCors("AllowOrigin");
// Also skip in Development: the local Next.js proxy talks to the plain-HTTP
// port, and redirecting it to the self-signed HTTPS dev cert breaks fetch.
if (!app.Environment.IsProduction() && !app.Environment.IsDevelopment())
{
    app.UseHttpsRedirection();
}
app.UseAuthentication();
app.UseRateLimiter();
app.UseAuthorization();

app.MapGet("/", async (HttpContext http) =>
{
    http.Response.ContentType = "te-xt/plain; charset=utf-8";
    await http.Response.WriteAsync(
        "Welcome to Poultry Master User Management API. Use /api/Authentication, /api/Payments, etc.");
});

app.MapControllers();

await DatabaseBootstrap.ApplyAsync(app);

app.Run();
