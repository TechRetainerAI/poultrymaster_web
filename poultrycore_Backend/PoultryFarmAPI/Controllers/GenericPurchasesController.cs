using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Filters;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Controllers
{
    // =========================================================================
    // Suppliers + Supplier Ledger + Supplier Payments.
    // =========================================================================
    [ApiController]
    [Route("api/generic-company/{farmId}")]
    [RequireCompanyType("Generic")]
    public class GenericSupplierController : ControllerBase
    {
        private readonly IGenericSupplierService _suppliers;
        private readonly IGenericCompanyService _companies;

        public GenericSupplierController(IGenericSupplierService suppliers, IGenericCompanyService companies)
        {
            _suppliers = suppliers;
            _companies = companies;
        }

        // ---------------------------------------------------------------------
        // Suppliers
        // ---------------------------------------------------------------------
        [HttpGet("suppliers")]
        public async Task<ActionResult<IEnumerable<GenericSupplierModel>>> GetAll(string farmId)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _suppliers.GetAllAsync(farmId));
        }

        [HttpGet("suppliers/{id:int}")]
        public async Task<ActionResult<GenericSupplierModel>> GetById(string farmId, int id)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            var s = await _suppliers.GetByIdAsync(id, farmId);
            return s is null ? NotFound() : Ok(s);
        }

        [HttpPost("suppliers")]
        public async Task<ActionResult<GenericSupplierModel>> Create(string farmId, [FromBody] GenericSupplierModel m)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            m.FarmId = farmId;
            var newId = await _suppliers.InsertAsync(m);
            var created = await _suppliers.GetByIdAsync(newId, farmId);
            return CreatedAtAction(nameof(GetById), new { farmId, id = newId }, created);
        }

        [HttpPut("suppliers/{id:int}")]
        public async Task<IActionResult> Update(string farmId, int id, [FromBody] GenericSupplierModel m)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            m.FarmId = farmId;
            m.GenericSupplierId = id;
            await _suppliers.UpdateAsync(m);
            return NoContent();
        }

        [HttpDelete("suppliers/{id:int}")]
        public async Task<IActionResult> Delete(string farmId, int id)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            await _suppliers.DeleteAsync(id, farmId);
            return NoContent();
        }

        [HttpGet("suppliers/owed")]
        public async Task<ActionResult<IEnumerable<GenericSupplierOwedRowModel>>> GetOwed(string farmId)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _suppliers.GetOwedToThemAsync(farmId));
        }

        [HttpGet("suppliers/{id:int}/ledger")]
        public async Task<ActionResult<IEnumerable<GenericSupplierLedgerEntryModel>>> GetLedger(string farmId, int id)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _suppliers.GetLedgerAsync(id, farmId));
        }

        // ---------------------------------------------------------------------
        // Supplier payments
        // ---------------------------------------------------------------------
        [HttpGet("supplier-payments")]
        public async Task<ActionResult<IEnumerable<GenericSupplierPaymentModel>>> GetPayments(string farmId, [FromQuery] string? status)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _suppliers.GetPaymentsAsync(farmId, status));
        }

        [HttpGet("supplier-payments/{id:int}")]
        public async Task<ActionResult<GenericSupplierPaymentModel>> GetPayment(string farmId, int id)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            var p = await _suppliers.GetPaymentByIdAsync(id, farmId);
            return p is null ? NotFound() : Ok(p);
        }

        [HttpPost("supplier-payments")]
        public async Task<ActionResult<GenericSupplierPaymentModel>> CreatePayment(string farmId, [FromBody] GenericSupplierPaymentModel m)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            m.FarmId = farmId;
            var newId = await _suppliers.InsertPaymentAsync(m);
            var created = await _suppliers.GetPaymentByIdAsync(newId, farmId);
            return CreatedAtAction(nameof(GetPayment), new { farmId, id = newId }, created);
        }

        [HttpPost("supplier-payments/{id:int}/approve")]
        public async Task<IActionResult> ApprovePayment(string farmId, int id, [FromQuery] string? approvedBy)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            await _suppliers.ApprovePaymentAsync(id, farmId, approvedBy);
            return NoContent();
        }

        [HttpPost("supplier-payments/{id:int}/cancel")]
        public async Task<IActionResult> CancelPayment(string farmId, int id)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            await _suppliers.CancelPaymentAsync(id, farmId);
            return NoContent();
        }

        // Combined: standalone supplier payments + initial purchase payments (474)
        [HttpGet("supplier-payments/combined")]
        public async Task<ActionResult<IEnumerable<GenericSupplierPaymentCombinedModel>>> GetCombinedPayments(
            string farmId, [FromQuery] string? status)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _suppliers.GetCombinedPaymentsAsync(farmId, status));
        }
    }

    // =========================================================================
    // Purchases (atomic approval mirror of Sale_Approve)
    // =========================================================================
    [ApiController]
    [Route("api/generic-company/{farmId}/purchases")]
    [RequireCompanyType("Generic")]
    [RequireGenericModule("EnablePurchases")]
    public class GenericPurchaseController : ControllerBase
    {
        private readonly IGenericPurchaseService _purchases;
        private readonly IGenericCompanyService _companies;

        public GenericPurchaseController(IGenericPurchaseService purchases, IGenericCompanyService companies)
        {
            _purchases = purchases;
            _companies = companies;
        }

        [HttpGet]
        public async Task<ActionResult<IEnumerable<GenericPurchaseModel>>> GetAll(string farmId, [FromQuery] string? status)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _purchases.GetAllAsync(farmId, status));
        }

        [HttpGet("{id:int}")]
        public async Task<ActionResult<GenericPurchaseModel>> GetById(string farmId, int id)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            var p = await _purchases.GetByIdAsync(id, farmId);
            return p is null ? NotFound() : Ok(p);
        }

        [HttpPost]
        public async Task<ActionResult<GenericPurchaseModel>> Create(
            string farmId, [FromBody] GenericPurchaseCreateRequest req, [FromQuery] string? createdBy)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            if (req.Items is null || req.Items.Count == 0)
                return BadRequest("Purchase must have at least one item.");

            int newId;
            try { newId = await _purchases.InsertAsync(farmId, req, createdBy); }
            catch (SaleRuleException ex) { return BadRequest(new { message = ex.Message }); }   // 520: repost link refused
            var created = await _purchases.GetByIdAsync(newId, farmId);
            return CreatedAtAction(nameof(GetById), new { farmId, id = newId }, created);
        }

        // Draft only; the database refuses an Approved or Cancelled purchase (migration 472).
        [HttpPut("{id:int}")]
        public async Task<ActionResult<GenericPurchaseModel>> Update(
            string farmId, int id, [FromBody] GenericPurchaseCreateRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            if (req.Items is null || req.Items.Count == 0)
                return BadRequest("Purchase must have at least one item.");

            req.UpdatedByForProjects = User?.Identity?.Name;
            await _purchases.UpdateAsync(id, farmId, req);
            return Ok(await _purchases.GetByIdAsync(id, farmId));
        }

        [HttpPost("{id:int}/approve")]
        public async Task<IActionResult> Approve(string farmId, int id, [FromQuery] string? approvedBy)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            await _purchases.ApproveAsync(id, farmId, approvedBy);
            return NoContent();
        }

        [HttpPost("{id:int}/cancel")]
        public async Task<IActionResult> Cancel(
            string farmId, int id,
            [FromBody] GenericPurchaseCancelRequest? body,
            [FromQuery] string? cancelledBy)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            await _purchases.CancelAsync(id, farmId, cancelledBy, body?.Reason);
            return NoContent();
        }

        // ---------------------------------------------------------- 500: reversal
        // GET {id}/reversal-preview -- what reversing the purchase would do.
        [HttpGet("{id:int}/reversal-preview")]
        public async Task<IActionResult> ReversalPreview(string farmId, int id)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Content(await _purchases.GetReversalPreviewAsync(id, farmId), "application/json");
        }

        // GET {id}/details -- 573: everything captured on the purchase.
        [HttpGet("{id:int}/details")]
        public async Task<IActionResult> Details(string farmId, int id)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            var json = await _purchases.GetDetailsAsync(id, farmId);
            return json is null ? NotFound(new { message = "Purchase not found." }) : Content(json, "application/json");
        }

        // GET {id}/reversal -- the reversal of a reversed purchase.
        [HttpGet("{id:int}/reversal")]
        public async Task<IActionResult> Reversal(string farmId, int id)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            var json = await _purchases.GetReversalAsync(id, farmId);
            return json is null ? NotFound(new { message = "This purchase has not been reversed." }) : Content(json, "application/json");
        }

        // POST {id}/reverse -- reason, what happens to each payment, the preview's
        // fingerprint (409 + stale when the purchase changed), an idempotency key.
        [HttpPost("{id:int}/reverse")]
        public async Task<IActionResult> Reverse(string farmId, int id, [FromBody] GenericPurchaseReverseRequest body)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            if (body is null) return BadRequest(new { message = "Nothing to reverse." });
            if (string.IsNullOrWhiteSpace(body.ReasonCode) && string.IsNullOrWhiteSpace(body.Reason))
                return BadRequest(new { message = "Give a reason for reversing this purchase." });
            // The person on the token, not whatever the body claims.
            var by = User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? body.UserId;
            try
            {
                var reversalId = await _purchases.ReverseAsync(id, farmId, body, by);
                var json = await _purchases.GetReversalAsync(id, farmId);
                return Ok(new
                {
                    purchaseReversalId = reversalId,
                    reversal = json is null ? (System.Text.Json.JsonElement?)null : System.Text.Json.JsonDocument.Parse(json).RootElement,
                });
            }
            catch (SaleRuleException ex) when (ex.Stale)
            {
                return Conflict(new { message = ex.Message, stale = true });
            }
            catch (SaleRuleException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
        }
    }

    // =========================================================================
    // Expenses (Approve branches on PaymentMethod: Credit → SupplierLedger,
    // anything else → CashOut from the named cash account).
    // =========================================================================
    [ApiController]
    [Route("api/generic-company/{farmId}/expenses")]
    [RequireCompanyType("Generic")]
    public class GenericExpenseRecordController : ControllerBase
    {
        private readonly IGenericExpenseRecordService _expenses;
        private readonly IGenericCompanyService _companies;

        public GenericExpenseRecordController(IGenericExpenseRecordService expenses, IGenericCompanyService companies)
        {
            _expenses = expenses;
            _companies = companies;
        }

        [HttpGet]
        public async Task<ActionResult<IEnumerable<GenericExpenseModel>>> GetAll(
            string farmId,
            [FromQuery] string? status,
            [FromQuery] DateTime? fromDate,
            [FromQuery] DateTime? toDate)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _expenses.GetAllAsync(farmId, status, fromDate, toDate));
        }

        [HttpGet("{id:int}")]
        public async Task<ActionResult<GenericExpenseModel>> GetById(string farmId, int id)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            var e = await _expenses.GetByIdAsync(id, farmId);
            return e is null ? NotFound() : Ok(e);
        }

        [HttpPost]
        public async Task<ActionResult<GenericExpenseModel>> Create(string farmId, [FromBody] GenericExpenseModel m)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            m.FarmId = farmId;
            int newId;
            try { newId = await _expenses.InsertAsync(m); }
            catch (SaleRuleException ex) { return BadRequest(new { message = ex.Message }); }   // 520: repost link refused
            var created = await _expenses.GetByIdAsync(newId, farmId);
            return CreatedAtAction(nameof(GetById), new { farmId, id = newId }, created);
        }

        [HttpPost("{id:int}/approve")]
        public async Task<IActionResult> Approve(string farmId, int id, [FromQuery] string? approvedBy)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            await _expenses.ApproveAsync(id, farmId, approvedBy);
            return NoContent();
        }

        [HttpPost("{id:int}/reject")]
        public async Task<IActionResult> Reject(
            string farmId, int id,
            [FromBody] GenericExpenseRejectRequest body,
            [FromQuery] string? approvedBy)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            await _expenses.RejectAsync(id, farmId, body.RejectionReason, approvedBy);
            return NoContent();
        }

        // 448: edit (Poultry Expenses parity).
        [HttpPut("{id:int}")]
        public async Task<IActionResult> Update(string farmId, int id, [FromBody] GenericExpenseModel m, [FromQuery] string? updatedBy)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            m.FarmId = farmId;
            await _expenses.UpdateAsync(id, m, updatedBy ?? User?.Identity?.Name);
            var updated = await _expenses.GetByIdAsync(id, farmId);
            return updated is null ? NotFound() : Ok(updated);
        }

        // 448: delete. An approved expense gives its cash back first.
        [HttpPost("{id:int}/delete")]
        public async Task<IActionResult> Delete(string farmId, int id, [FromBody] GenericExpenseDeleteRequest? body, [FromQuery] string? deletedBy)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            await _expenses.DeleteAsync(id, farmId, body?.Reason, deletedBy ?? User?.Identity?.Name);
            return NoContent();
        }

        // 614: the purchase (and its products) an expense "made by a purchase" came from.
        [HttpGet("{id:int}/purchase-products")]
        public async Task<IActionResult> PurchaseProducts(string farmId, int id)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Content(await _expenses.GetPurchaseProductsAsync(id, farmId), "application/json");
        }

        // ---------------------------------------------------------- 689: receipts
        [HttpGet("{id:int}/receipts")]
        public async Task<IActionResult> Receipts(string farmId, int id)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Content(await _expenses.GetReceiptsAsync(id, farmId), "application/json");
        }

        // PUT {id}/receipts -- replaces the expense's receipts with this ordered list
        // (the first is the main one). Allowed at any status: a receipt moves no money.
        [HttpPut("{id:int}/receipts")]
        public async Task<IActionResult> SetReceipts(string farmId, int id, [FromBody] GenericExpenseReceiptsRequest body)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            var list = (body?.Receipts ?? new List<GenericExpenseReceiptItem>())
                .Where(r => !string.IsNullOrWhiteSpace(r.Url))
                .Select(r => new { url = r.Url!.Trim(), fileName = r.FileName })
                .ToList();
            if (list.Any(r => !(r.url.StartsWith("/receipt-uploads/") || r.url.StartsWith("https://") || r.url.StartsWith("http://"))))
                return BadRequest(new { message = "A receipt must be a file uploaded through the app." });
            var by = User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? User?.Identity?.Name;
            try
            {
                var json = await _expenses.SetReceiptsAsync(id, farmId, System.Text.Json.JsonSerializer.Serialize(list), by);
                return Content(json, "application/json");
            }
            catch (Npgsql.PostgresException ex) when (ex.SqlState == "P0001")
            {
                return BadRequest(new { message = ex.MessageText });
            }
        }

        // ---------------------------------------------------------- 504: reversal
        [HttpGet("{id:int}/reversal-preview")]
        public async Task<IActionResult> ReversalPreview(string farmId, int id)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Content(await _expenses.GetReversalPreviewAsync(id, farmId), "application/json");
        }

        [HttpGet("{id:int}/reversal")]
        public async Task<IActionResult> Reversal(string farmId, int id)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            var json = await _expenses.GetReversalAsync(id, farmId);
            return json is null ? NotFound(new { message = "This expense has not been reversed." }) : Content(json, "application/json");
        }

        // POST {id}/reverse -- reason, what happens to each payment, the preview's
        // fingerprint (409 + stale when the expense changed), an idempotency key.
        [HttpPost("{id:int}/reverse")]
        public async Task<IActionResult> Reverse(string farmId, int id, [FromBody] GenericPurchaseReverseRequest body)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            if (body is null) return BadRequest(new { message = "Nothing to reverse." });
            if (string.IsNullOrWhiteSpace(body.ReasonCode) && string.IsNullOrWhiteSpace(body.Reason))
                return BadRequest(new { message = "Give a reason for reversing this expense." });
            var by = User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? body.UserId;
            try
            {
                var reversalId = await _expenses.ReverseAsync(id, farmId, body, by);
                var json = await _expenses.GetReversalAsync(id, farmId);
                return Ok(new
                {
                    purchaseReversalId = reversalId,
                    expenseReversalId = reversalId,
                    reversal = json is null ? (System.Text.Json.JsonElement?)null : System.Text.Json.JsonDocument.Parse(json).RootElement,
                });
            }
            catch (SaleRuleException ex) when (ex.Stale)
            {
                return Conflict(new { message = ex.Message, stale = true });
            }
            catch (SaleRuleException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
        }
    }

    // =========================================================================
    // Cash transfers (Approve writes a paired TransferOut + TransferIn).
    // =========================================================================
    [ApiController]
    [Route("api/generic-company/{farmId}/cash-transfers")]
    [RequireCompanyType("Generic")]
    [RequireGenericModule("EnableCashAccounts")]
    public class GenericCashTransferController : ControllerBase
    {
        private readonly IGenericCashTransferService _transfers;
        private readonly IGenericCompanyService _companies;

        public GenericCashTransferController(IGenericCashTransferService transfers, IGenericCompanyService companies)
        {
            _transfers = transfers;
            _companies = companies;
        }

        [HttpGet]
        public async Task<ActionResult<IEnumerable<GenericCashTransferModel>>> GetAll(string farmId, [FromQuery] string? status)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _transfers.GetAllAsync(farmId, status));
        }

        [HttpGet("{id:int}")]
        public async Task<ActionResult<GenericCashTransferModel>> GetById(string farmId, int id)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            var t = await _transfers.GetByIdAsync(id, farmId);
            return t is null ? NotFound() : Ok(t);
        }

        [HttpPost]
        public async Task<ActionResult<GenericCashTransferModel>> Create(string farmId, [FromBody] GenericCashTransferModel m)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            m.FarmId = farmId;
            var newId = await _transfers.InsertAsync(m);
            var created = await _transfers.GetByIdAsync(newId, farmId);
            return CreatedAtAction(nameof(GetById), new { farmId, id = newId }, created);
        }

        [HttpPost("{id:int}/approve")]
        public async Task<IActionResult> Approve(string farmId, int id, [FromQuery] string? approvedBy)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            await _transfers.ApproveAsync(id, farmId, approvedBy);
            return NoContent();
        }

        [HttpPost("{id:int}/cancel")]
        public async Task<IActionResult> Cancel(string farmId, int id)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            await _transfers.CancelAsync(id, farmId);
            return NoContent();
        }

        // Record = create + approve in one database call (Poultry's "Record
        // transfer"). A refusal leaves nothing behind, so the page can never show
        // success for a Draft that moved no money.
        [HttpPost("record")]
        public async Task<ActionResult<GenericCashTransferModel>> Record(string farmId, [FromBody] GenericCashTransferModel m, [FromQuery] string? createdBy)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            m.FarmId = farmId;
            m.CreatedBy ??= createdBy;
            var newId = await _transfers.RecordAsync(m);
            var created = await _transfers.GetByIdAsync(newId, farmId);
            return CreatedAtAction(nameof(GetById), new { farmId, id = newId }, created);
        }

        // Undo an APPROVED transfer: two opposite ledger rows, originals kept.
        [HttpPost("{id:int}/reverse")]
        public async Task<IActionResult> Reverse(string farmId, int id, [FromBody] GenericCashTransferReverseRequest body, [FromQuery] string? reversedBy)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;

            await _transfers.ReverseAsync(id, farmId, body.Reason.Trim(), reversedBy);
            return NoContent();
        }
    }
}
