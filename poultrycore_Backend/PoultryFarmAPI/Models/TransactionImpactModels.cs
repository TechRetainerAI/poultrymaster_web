// =============================================================================
// Transaction Impact Explorer (628-634) -- response shapes.
//
// One result per transaction, read-only. Every effect carries WHICH kind of
// number it is (direct / projected / related / position), because the point of
// the feature is that "what this sale posted", "what was paid later" and "what
// is still owed today" are different numbers and must never be mixed.
//
// The rows come straight from fnti_<type>_impact (the ti_effect composite);
// the service only filters them by permission, removes duplicates and derives
// the clearly labelled gross-profit figure. Wording is produced by the one
// explainer in the web app (lib/transaction-impact/explain.ts).
// =============================================================================

namespace PoultryFarmAPIWeb.Models
{
    public class TransactionImpactEffect
    {
        public string Kind { get; set; } = "";          // header | direct | projected | related | position | audit | diagnostic | derived
        public string Section { get; set; } = "";       // financial | inventory | operational | administrative
        public string Effect { get; set; } = "";        // canonical code: revenue, cash_in, inventory_qty ...
        public string? Label { get; set; }
        public decimal? Amount { get; set; }
        public decimal? Quantity { get; set; }
        public string? Unit { get; set; }
        public string Direction { get; set; } = "none"; // increase | decrease | none
        /// <summary>Business date of THIS effect (company-local wall clock, not UTC).</summary>
        public DateTime? EffectiveDate { get; set; }
        public string? SourceType { get; set; }
        public string? SourceId { get; set; }
        public string? SourceRef { get; set; }
        public string? Relationship { get; set; }
        public string Verification { get; set; } = "verified";
        /// <summary>Set when a figure was withheld for lack of permission; Amount/Label are then blank.</summary>
        public bool Restricted { get; set; }
        public string? Sensitivity { get; set; }
        public string? Detail { get; set; }
        public string? Party { get; set; }
        public string? Status { get; set; }
        public string? Actor { get; set; }
        /// <summary>True when the source record has its own impact view (a "View impact" link).</summary>
        public bool CanOpenImpact { get; set; }
        public int Seq { get; set; }
    }

    public class TransactionImpactHeader
    {
        public string Family { get; set; } = "";
        public string Type { get; set; } = "";
        public string TypeLabel { get; set; } = "";
        public string Id { get; set; } = "";
        public string? Reference { get; set; }
        public string? Description { get; set; }
        public DateTime? BusinessDate { get; set; }
        public decimal? Amount { get; set; }
        public string? Party { get; set; }
        public string? Status { get; set; }
        public string? CreatedBy { get; set; }
        public bool IsProjection { get; set; }
    }

    public class TransactionImpactResult
    {
        public string FarmId { get; set; } = "";
        public TransactionImpactHeader Transaction { get; set; } = new();
        /// <summary>Null = today's position; otherwise positions and related activity are cut at this date.</summary>
        public DateTime? AsOf { get; set; }
        public List<TransactionImpactEffect> Direct { get; set; } = new();
        public List<TransactionImpactEffect> Projected { get; set; } = new();
        public List<TransactionImpactEffect> Related { get; set; } = new();
        public List<TransactionImpactEffect> Positions { get; set; } = new();
        public List<TransactionImpactEffect> Audit { get; set; } = new();
        public List<TransactionImpactEffect> Diagnostics { get; set; } = new();
        /// <summary>Figures computed FROM verified effects (gross profit). Never postings.</summary>
        public List<TransactionImpactEffect> Derived { get; set; } = new();
        /// <summary>Which sensitive groups were withheld: cost | bank | payroll.</summary>
        public List<string> RestrictedGroups { get; set; } = new();
        /// <summary>Overall: verified | partial | no_direct | unverifiable | historical_gap | projected.</summary>
        public string Verification { get; set; } = "verified";
    }

    public class TransactionImpactType
    {
        public string Type { get; set; } = "";
        public string Label { get; set; } = "";
        public string Resource { get; set; } = "";
        public string Section { get; set; } = "";
    }

    public class TransactionImpactSearchRow
    {
        public string Type { get; set; } = "";
        public string TypeLabel { get; set; } = "";
        public string Id { get; set; } = "";
        public string? Reference { get; set; }
        public DateTime? BusinessDate { get; set; }
        public string? Description { get; set; }
        public string? Party { get; set; }
        public decimal? Amount { get; set; }
        public string? Status { get; set; }
    }

    public class TransactionImpactSearchResult
    {
        public List<TransactionImpactSearchRow> Rows { get; set; } = new();
        public long Total { get; set; }
        public int Page { get; set; }
        public int PageSize { get; set; }
    }
}
