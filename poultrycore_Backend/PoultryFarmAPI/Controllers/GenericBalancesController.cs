using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Filters;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Controllers
{
    /// <summary>
    /// Generic Customer Balances -- the payment allocation control page
    /// (migration 244, the one migration 222 promised and nobody wrote).
    ///
    /// Why the extra /balances segment
    /// -------------------------------
    /// api/generic-company/{farmId}/customer-payments ALREADY EXISTS on
    /// GenericCustomerController and means something different: a
    /// GenericCustomerPaymentModel document with a Draft/Approved/Cancelled
    /// lifecycle. Mounting these endpoints on the same routes would be an
    /// ambiguous-route exception at startup, and quietly changing that
    /// controller's response shape would break the existing page. So the balance
    /// endpoints live one segment down, and lib/api/balances.ts points the
    /// generic module at that prefix.
    ///
    /// Both sides. Migration 248 gave GenericExpenses the AmountPaid/DueDate/
    /// PaymentStatus columns it never had and joined it to GenericPurchases behind
    /// one fngenericpayables union, so the payable half finally exists.
    /// </summary>
    [ApiController]
    [Route("api/generic-company/{farmId}/balances")]
    [RequireCompanyType("Generic")]
    [RequireGenericModule("EnableCustomerBalances", "EnableSupplierBalances")]
    public class GenericBalancesController : ControllerBase
    {
        private readonly IGenericBalanceService _svc;
        private readonly IGenericCompanyService _companies;

        public GenericBalancesController(IGenericBalanceService svc, IGenericCompanyService companies)
        {
            _svc = svc;
            _companies = companies;
        }

        // ------------------------------------------------------ customer balances

        [HttpGet("customer-balances")]
        public async Task<ActionResult<IEnumerable<PartyBalanceRow>>> GetCustomerBalances(
            string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to,
            [FromQuery] int? customerId, [FromQuery] string? status,
            [FromQuery] decimal? minBalance, [FromQuery] string? search)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            return Ok(await _svc.GetCustomerBalances(new BalanceQuery
            {
                FarmId = farmId,
                From = from,
                To = to,
                PartyId = customerId,
                Status = status,
                MinBalance = minBalance,
                Search = search,
            }));
        }

        [HttpGet("customer-balances/summary")]
        public async Task<ActionResult<BalanceSummary>> GetCustomerSummary(string farmId)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _svc.GetCustomerSummary(farmId));
        }

        /// <summary>
        /// The approved invoices behind a customer's balance. Named open-sales to
        /// match the poultry and water routes -- for a Generic subscription
        /// business every one of them is an invoice, but the shape is identical.
        /// </summary>
        [HttpGet("customer-balances/{customerId:int}/open-sales")]
        public async Task<ActionResult<IEnumerable<OpenDocumentRow>>> GetOpenInvoices(
            string farmId, int customerId,
            [FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] string? status)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _svc.GetOpenInvoices(farmId, customerId, from, to, status));
        }

        // -------------------------------------------------------------- payments

        [HttpGet("customer-payments")]
        public async Task<ActionResult<IEnumerable<PaymentHistoryRow>>> GetPayments(
            string farmId, [FromQuery] int? customerId, [FromQuery] int? saleId,
            [FromQuery] DateTime? from, [FromQuery] DateTime? to)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _svc.GetCustomerPayments(farmId, customerId, saleId, from, to));
        }

        [HttpGet("customer-payments/{paymentId:int}")]
        public async Task<ActionResult> GetPayment(string farmId, int paymentId)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            var payments = await _svc.GetCustomerPayments(farmId, null, null, null, null);
            var payment = payments.FirstOrDefault(p => p.PaymentId == paymentId.ToString());
            if (payment is null) return NotFound();

            var allocations = await _svc.GetCustomerPaymentAllocations(farmId, paymentId);
            return Ok(new { payment, allocations });
        }

        /// <summary>
        /// One payment, N allocations, one cash movement -- and one SQL function
        /// call, so it either lands completely or not at all.
        /// </summary>
        [HttpPost("customer-payments")]
        public async Task<ActionResult> RecordPayment(string farmId, [FromBody] RecordPaymentRequest r)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            r.FarmId = farmId;
            if (r.PartyId is null or 0) return BadRequest("A customer is required to receive a payment.");
            // 488 (Poultry 367): a payment need not be applied in full -- what is
            // left is kept as the customer's credit, and a payment applied to
            // nothing is an advance. The database checks the allocations.
            try
            {
                var paymentId = await _svc.RecordCustomerPayment(r);
                return Ok(new { paymentId });
            }
            catch (Npgsql.PostgresException ex) when (ex.SqlState == "P0001")
            {
                return BadRequest(new { message = ex.MessageText });
            }
        }

        // 488: customer debt -- owed without a sale (Poultry 369). Recording or
        // reversing one is the owner's / an admin's call, as on Poultry.
        [HttpGet("customer-debts")]
        public async Task<ActionResult<IEnumerable<CustomerDebtRow>>> GetCustomerDebts(string farmId, [FromQuery] int? customerId)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _svc.GetCustomerDebts(farmId, customerId));
        }

        [HttpPost("customer-debts")]
        [SetupAdminOnly]
        public async Task<ActionResult> CreateCustomerDebt(string farmId, [FromBody] CustomerDebtRequest r)
        {
            if (r is null) return BadRequest(new { message = "Nothing was sent." });
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            r.FarmId = farmId;
            if (string.IsNullOrWhiteSpace(r.Description)) return BadRequest(new { message = "Describe what the debt is for." });
            r.CreatedBy = User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? r.CreatedBy;
            try
            {
                return Content(await _svc.CreateCustomerDebt(r), "application/json");
            }
            catch (Npgsql.PostgresException ex) when (ex.SqlState == "P0001")
            {
                return BadRequest(new { message = ex.MessageText });
            }
        }

        [HttpPost("customer-debts/{debtId:int}/reverse")]
        [SetupAdminOnly]
        public async Task<ActionResult> ReverseCustomerDebt(string farmId, int debtId, [FromBody] CustomerDebtReverseRequest r)
        {
            if (r is null) return BadRequest(new { message = "Nothing was sent." });
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            r.FarmId = farmId;
            if (string.IsNullOrWhiteSpace(r.Reason)) return BadRequest(new { message = "Give a reason for reversing the debt." });
            r.ReversedBy = User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? r.ReversedBy;
            try
            {
                return Ok(new { debtId = await _svc.ReverseCustomerDebt(debtId, r) });
            }
            catch (Npgsql.PostgresException ex) when (ex.SqlState == "P0001")
            {
                return BadRequest(new { message = ex.MessageText });
            }
        }

        /// <summary>
        /// Append-only: the payment and its allocations are marked Reversed and
        /// every row is kept. Nothing is deleted, so the history stays readable.
        /// </summary>
        [HttpPost("customer-payments/{paymentId:int}/reverse")]
        public async Task<IActionResult> ReversePayment(
            string farmId, int paymentId, [FromBody] ReversePaymentRequest r)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            r.FarmId = farmId;
            await _svc.ReverseCustomerPayment(farmId, paymentId, r.Reason, r.ReversedBy);
            return NoContent();
        }

        // ------------------------------------------------------------ statements

        [HttpGet("customers/{customerId:int}/statement")]
        public async Task<ActionResult<IEnumerable<StatementLine>>> GetStatement(
            string farmId, int customerId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _svc.GetCustomerStatement(farmId, customerId, from, to));
        }

        // ------------------------------------------------------ supplier balances

        [HttpGet("supplier-balances")]
        public async Task<ActionResult<IEnumerable<PartyBalanceRow>>> GetSupplierBalances(
            string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to,
            [FromQuery] int? supplierId, [FromQuery] string? status,
            [FromQuery] decimal? minBalance, [FromQuery] string? search)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            return Ok(await _svc.GetSupplierBalances(new BalanceQuery
            {
                FarmId = farmId,
                From = from,
                To = to,
                PartyId = supplierId,
                Status = status,
                MinBalance = minBalance,
                Search = search,
            }));
        }

        [HttpGet("supplier-balances/summary")]
        public async Task<ActionResult<BalanceSummary>> GetSupplierSummary(string farmId)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _svc.GetSupplierSummary(farmId));
        }

        /// <summary>
        /// The unpaid bills behind a supplier's balance -- purchases AND expenses,
        /// which is why every row carries its document type. Named open-purchases
        /// to match the poultry and water routes the shared page already calls.
        /// </summary>
        [HttpGet("supplier-balances/{supplierId:int}/open-purchases")]
        public async Task<ActionResult<IEnumerable<OpenDocumentRow>>> GetOpenBills(
            string farmId, int supplierId,
            [FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] string? status)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _svc.GetOpenBills(farmId, supplierId, from, to, status));
        }

        [HttpGet("supplier-payments")]
        public async Task<ActionResult<IEnumerable<PaymentHistoryRow>>> GetSupplierPayments(
            string farmId, [FromQuery] int? supplierId, [FromQuery] string? documentType,
            [FromQuery] int? documentId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _svc.GetSupplierPayments(farmId, supplierId, documentType, documentId, from, to));
        }

        [HttpGet("supplier-payments/{paymentId:int}")]
        public async Task<ActionResult> GetSupplierPayment(string farmId, int paymentId)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            var payments = await _svc.GetSupplierPayments(farmId, null, null, null, null, null);
            var payment = payments.FirstOrDefault(p => p.PaymentId == paymentId.ToString());
            if (payment is null) return NotFound();

            var allocations = await _svc.GetSupplierPaymentAllocations(farmId, paymentId);
            return Ok(new { payment, allocations });
        }

        /// <summary>
        /// One payment spread across any mix of purchases and expenses, and one
        /// SQL call, so it either lands completely or not at all.
        /// </summary>
        [HttpPost("supplier-payments")]
        public async Task<ActionResult> RecordSupplierPayment(string farmId, [FromBody] RecordPaymentRequest r)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            r.FarmId = farmId;
            if (r.PartyId is null or 0) return BadRequest("A supplier is required to make a payment.");
            // 449: a payment applied to less than its amount (or to nothing) keeps
            // the rest as the supplier's credit -- an advance, as on Poultry.
            // 535: or, with RemainderAsOldDebt, it pays an earlier debt (an expense on
            // P&L). Keeping that off P&L is the owner's / an admin's call, as on Poultry.
            if (r.RemainderAsOldDebt && r.ExcludeFromPL)
            {
                var me = User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
                if (string.IsNullOrWhiteSpace(me) || !await SetupAdminOnlyAttribute.IsSetupAdminAsync(HttpContext, me))
                    return StatusCode(403, new { message = "Only the account owner or an admin can keep a payment off Profit & Loss." });
            }

            try
            {
                var paymentId = await _svc.RecordSupplierPayment(r);
                return Ok(new { paymentId });
            }
            catch (Npgsql.PostgresException ex) when (ex.SqlState == "P0001")
            {
                return BadRequest(new { message = ex.MessageText });
            }
        }

        [HttpPost("supplier-payments/{paymentId:int}/reverse")]
        public async Task<IActionResult> ReverseSupplierPayment(
            string farmId, int paymentId, [FromBody] ReversePaymentRequest r)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            r.FarmId = farmId;
            await _svc.ReverseSupplierPayment(farmId, paymentId, r.Reason, r.ReversedBy);
            return NoContent();
        }

        [HttpGet("suppliers/{supplierId:int}/statement")]
        public async Task<ActionResult<IEnumerable<StatementLine>>> GetSupplierStatement(
            string farmId, int supplierId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _svc.GetSupplierStatement(farmId, supplierId, from, to));
        }

        // ----------------------------------------------------------------- audit

        /// <summary>
        /// Returns NOTHING when the books are healthy. Any row means an invoice's
        /// AmountPaid disagrees with the allocations posted against it.
        /// </summary>
        [HttpGet("audit")]
        public async Task<ActionResult<IEnumerable<BalanceAuditRow>>> Audit(string farmId)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _svc.Audit(farmId));
        }
    }
}
