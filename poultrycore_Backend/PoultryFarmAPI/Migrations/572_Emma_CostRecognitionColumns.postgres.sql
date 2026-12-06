-- =============================================================================
-- 572 Emma: Add recognitionpolicy to product list + product names & recognition
--           to purchase list SPs
-- =============================================================================

-- 1. Product list: add RecognitionPolicy column
DROP FUNCTION IF EXISTS spgenericproduct_getall(text);

CREATE FUNCTION spgenericproduct_getall(p_farmid text)
RETURNS TABLE(
    "GenericProductId" integer, "FarmId" text, "GenericProductCategoryId" integer,
    "CategoryName" text, "ProductName" text, "SKU" text, "Barcode" text,
    "Description" text, "UnitOfMeasure" text, "PurchaseUnit" text, "SalesUnit" text,
    "CostPrice" numeric, "SellingPrice" numeric, "WholesalePrice" numeric, "RetailPrice" numeric,
    "OpeningStock" numeric, "CurrentStock" numeric, "MinimumStockAlert" numeric,
    "TrackInventory" boolean, "SupplierId" integer,
    "ItemType" text, "CanSell" boolean, "CanUseInProduction" boolean, "CanUseInternally" boolean,
    "IsActive" boolean, "IsDeleted" boolean, "Notes" text,
    "ExpiryDate" date, "TrackExpiry" boolean,
    "CreatedBy" text, "CreatedAt" timestamp, "UpdatedAt" timestamp, "UpdatedBy" text,
    "ImageUrl" text,
    "RecognitionPolicy" text
)
LANGUAGE plpgsql AS $$
BEGIN
    RETURN QUERY
    SELECT
        p.genericproductid,
        p.farmid::text,
        p.genericproductcategoryid,
        c.name::text,
        p.productname::text,
        p.sku::text,
        p.barcode::text,
        p.description,
        p.unitofmeasure::text,
        p.purchaseunit,
        p.salesunit,
        p.costprice,
        p.sellingprice,
        p.wholesaleprice,
        p.retailprice,
        p.openingstock,
        p.currentstock,
        p.minimumstockalert,
        p.trackinventory,
        p.supplierid,
        COALESCE(p."ItemType", 'Product'),
        p.cansell,
        p.canuseinproduction,
        p.canuseinternally,
        p.isactive,
        p.isdeleted,
        p.notes::text,
        p.expirydate,
        p.trackexpiry,
        p.createdby,
        p.createdat,
        p.updatedat,
        p.updatedby,
        p.imageurl,
        p.recognitionpolicy
    FROM genericproducts p
    LEFT JOIN genericproductcategories c
        ON c.genericproductcategoryid = p.genericproductcategoryid AND c.farmid = p.farmid
    WHERE p.farmid = p_farmid AND p.isdeleted = FALSE
    ORDER BY p.productname;
END;
$$;

-- 2. Purchase list: add product names (comma-joined) + recognition policy
DROP FUNCTION IF EXISTS spgenericpurchase_getall(text, text);

CREATE FUNCTION spgenericpurchase_getall(p_farmid text, p_status text DEFAULT NULL)
RETURNS TABLE(
    genericpurchaseid integer, farmid text, genericsupplierid integer, suppliername text,
    purchasedate timestamp, branchid integer,
    subtotalamount numeric, discountamount numeric, taxamount numeric, totalamount numeric,
    amountpaid numeric, balance numeric, paymentstatus text, paymentmethod text,
    genericcashaccountid integer, invoicenumber text, receipturl text, receivedbystaffid integer,
    status text, notes text, createdby text, approvedby text, approvedat timestamp,
    cancelledby text, cancelledat timestamp, cancellationreason text,
    createdat timestamp, updatedat timestamp,
    purchasereversalid integer, reversalnumber text,
    correctspurchaseid integer, correctedbypurchaseid integer,
    productnames text, recognitionpolicy text
)
LANGUAGE plpgsql AS $$
BEGIN
    RETURN QUERY
    SELECT p.genericpurchaseid, p.farmid::text, p.genericsupplierid, s.suppliername::text,
           p.purchasedate, p.branchid,
           p.subtotalamount, p.discountamount, p.taxamount, p.totalamount,
           p.amountpaid, p.balance, p.paymentstatus::text, p.paymentmethod::text,
           p.genericcashaccountid, p.invoicenumber::text, p.receipturl::text, p.receivedbystaffid,
           p.status::text, p.notes::text, p.createdby::text, p.approvedby::text, p.approvedat,
           p.cancelledby::text, p.cancelledat, p.cancellationreason::text,
           p.createdat, p.updatedat,
           p.purchasereversalid, r.reversalnumber,
           p.correctspurchaseid,
           CASE WHEN p.purchasereversalid IS NOT NULL THEN fngenericpurchase_correctedby(p.farmid, p.genericpurchaseid) END,
           -- New: comma-joined product names from purchase items
           (SELECT string_agg(DISTINCT COALESCE(pr.productname, pi.description, 'Item'), ', ')
            FROM genericpurchaseitems pi
            LEFT JOIN genericproducts pr ON pr.genericproductid = pi.genericproductid AND pr.farmid = p.farmid
            WHERE pi.genericpurchaseid = p.genericpurchaseid AND pi.farmid = p.farmid
           )::text,
           -- New: recognition policy (from first item, or NULL)
           (SELECT pi2.recognitionpolicy
            FROM genericpurchaseitems pi2
            WHERE pi2.genericpurchaseid = p.genericpurchaseid AND pi2.farmid = p.farmid
            LIMIT 1
           )::text
    FROM   genericpurchases p
    LEFT   JOIN genericsuppliers s ON s.genericsupplierid = p.genericsupplierid
    LEFT   JOIN genericpurchasereversals r ON r.purchasereversalid = p.purchasereversalid
    WHERE  p.farmid = p_farmid AND p.isdeleted = FALSE
       AND (p_status IS NULL OR p.status = p_status)
    ORDER  BY p.purchasedate DESC, p.genericpurchaseid DESC;
END;
$$;
