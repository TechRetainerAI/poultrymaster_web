-- =============================================================================
-- 637  Generic Driver Returns — per-product, per-customer reconciliation + expenses
--
-- Tables:
--   GenericDriverReturns            – return header linked to a vehicle loading
--   GenericDriverReturnItems        – per-product reconciliation (sold/returned/damaged)
--   GenericDriverReturnCustomerSales – per-customer payment breakdown
--   GenericDeliveryExpenses          – itemized delivery expenses
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. GenericDriverReturns (header)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericDriverReturns (
    GenericDriverReturnId   SERIAL PRIMARY KEY,
    FarmId                  TEXT NOT NULL,
    GenericVehicleLoadingId INT NOT NULL REFERENCES GenericVehicleLoadings(GenericVehicleLoadingId),
    ReturnDate              TIMESTAMP NOT NULL DEFAULT NOW(),
    -- Totals (computed from items)
    TotalQuantitySold       DECIMAL(14,4) DEFAULT 0,
    TotalQuantityReturned   DECIMAL(14,4) DEFAULT 0,
    TotalQuantityDamaged    DECIMAL(14,4) DEFAULT 0,
    TotalQuantityShort      DECIMAL(14,4) DEFAULT 0,
    -- Cash collection
    CashCollected           DECIMAL(14,2) DEFAULT 0,
    MoMoCollected           DECIMAL(14,2) DEFAULT 0,
    BankCollected           DECIMAL(14,2) DEFAULT 0,
    CreditSalesAmount       DECIMAL(14,2) DEFAULT 0,
    CashReturnedByDriver    DECIMAL(14,2) DEFAULT 0,
    ApprovedDeliveryExpenses DECIMAL(14,2) DEFAULT 0,
    -- Reconciliation
    TotalExpectedCash       DECIMAL(14,2) DEFAULT 0,
    TotalAccountedFor       DECIMAL(14,2) DEFAULT 0,
    ShortageAmount          DECIMAL(14,2) DEFAULT 0,
    OverageAmount           DECIMAL(14,2) DEFAULT 0,
    -- Posting
    SalesPostingMode        VARCHAR(20) DEFAULT 'Detailed', -- Detailed, OneCustomer, Summary
    PrimaryCustomerId       INT,
    -- Status
    Status                  VARCHAR(20) NOT NULL DEFAULT 'Draft',
    Notes                   VARCHAR(1000),
    CreatedBy               TEXT,
    CreatedAt               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ApprovedBy              TEXT,
    ApprovedAt              TIMESTAMPTZ,
    CancelledBy             TEXT,
    CancelledAt             TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_genericdriverreturns_farm ON GenericDriverReturns(FarmId, ReturnDate);
CREATE INDEX IF NOT EXISTS ix_genericdriverreturns_loading ON GenericDriverReturns(GenericVehicleLoadingId);

-- ---------------------------------------------------------------------------
-- 2. GenericDriverReturnItems (per-product reconciliation)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericDriverReturnItems (
    GenericDriverReturnItemId SERIAL PRIMARY KEY,
    GenericDriverReturnId   INT NOT NULL REFERENCES GenericDriverReturns(GenericDriverReturnId) ON DELETE CASCADE,
    FarmId                  TEXT NOT NULL,
    GenericProductId        INT NOT NULL,
    ProductName             VARCHAR(200),
    QuantityLoaded          DECIMAL(14,4) DEFAULT 0,
    QuantitySold            DECIMAL(14,4) DEFAULT 0,
    QuantityReturned        DECIMAL(14,4) DEFAULT 0,
    QuantityDamaged         DECIMAL(14,4) DEFAULT 0,
    UnitPrice               DECIMAL(14,4) DEFAULT 0,
    ExpectedSales           DECIMAL(14,2) GENERATED ALWAYS AS (QuantitySold * UnitPrice) STORED,
    Notes                   VARCHAR(500)
);

-- ---------------------------------------------------------------------------
-- 3. GenericDriverReturnCustomerSales (per-customer breakdown)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericDriverReturnCustomerSales (
    GenericDriverReturnCustomerSaleId SERIAL PRIMARY KEY,
    GenericDriverReturnId   INT NOT NULL REFERENCES GenericDriverReturns(GenericDriverReturnId) ON DELETE CASCADE,
    FarmId                  TEXT NOT NULL,
    GenericCustomerId       INT,
    CustomerLabel           VARCHAR(200),
    TotalAmount             DECIMAL(14,2) DEFAULT 0,
    CashPaid                DECIMAL(14,2) DEFAULT 0,
    MoMoPaid                DECIMAL(14,2) DEFAULT 0,
    BankPaid                DECIMAL(14,2) DEFAULT 0,
    CreditAmount            DECIMAL(14,2) DEFAULT 0,
    Notes                   VARCHAR(500),
    GeneratedSaleId         INT,  -- populated on approval
    Items                   JSONB  -- [{genericProductId, quantity, unitPrice}]
);

-- ---------------------------------------------------------------------------
-- 4. GenericDeliveryExpenses (itemized)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericDeliveryExpenses (
    GenericDeliveryExpenseId SERIAL PRIMARY KEY,
    FarmId                  TEXT NOT NULL,
    GenericDriverReturnId   INT REFERENCES GenericDriverReturns(GenericDriverReturnId),
    GenericVehicleLoadingId INT REFERENCES GenericVehicleLoadings(GenericVehicleLoadingId),
    ExpenseCategory         VARCHAR(40) DEFAULT 'Other', -- Fuel,ChopMoney,LoadingBoys,Toll,Repair,PhoneCredit,Other
    Amount                  DECIMAL(14,2) NOT NULL DEFAULT 0,
    Description             VARCHAR(500),
    IsApproved              BOOLEAN DEFAULT TRUE,
    Notes                   VARCHAR(500),
    CreatedBy               TEXT,
    CreatedAt               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_genericdeliveryexpenses_return ON GenericDeliveryExpenses(GenericDriverReturnId);

-- =============================================================================
-- STORED PROCEDURES
-- =============================================================================

-- ---------------------------------------------------------------------------
-- List all driver returns
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdriverreturn_getall(p_farmid TEXT, p_status TEXT DEFAULT NULL, p_fromdate DATE DEFAULT NULL, p_todate DATE DEFAULT NULL)
RETURNS TABLE(
    GenericDriverReturnId INT, FarmId TEXT, GenericVehicleLoadingId INT,
    ReturnDate TIMESTAMP,
    TotalQuantitySold DECIMAL, TotalQuantityReturned DECIMAL,
    TotalQuantityDamaged DECIMAL, TotalQuantityShort DECIMAL,
    CashCollected DECIMAL, MoMoCollected DECIMAL, BankCollected DECIMAL,
    CreditSalesAmount DECIMAL, CashReturnedByDriver DECIMAL, ApprovedDeliveryExpenses DECIMAL,
    TotalExpectedCash DECIMAL, TotalAccountedFor DECIMAL,
    ShortageAmount DECIMAL, OverageAmount DECIMAL,
    SalesPostingMode VARCHAR, Status VARCHAR, Notes VARCHAR,
    CreatedBy TEXT, CreatedAt TIMESTAMPTZ, ApprovedBy TEXT, ApprovedAt TIMESTAMPTZ,
    DriverName VARCHAR, VehicleName VARCHAR, RouteName VARCHAR, LoadDate TIMESTAMP
) LANGUAGE sql STABLE AS $$
    SELECT r.GenericDriverReturnId, r.FarmId, r.GenericVehicleLoadingId,
           r.ReturnDate,
           r.TotalQuantitySold, r.TotalQuantityReturned,
           r.TotalQuantityDamaged, r.TotalQuantityShort,
           r.CashCollected, r.MoMoCollected, r.BankCollected,
           r.CreditSalesAmount, r.CashReturnedByDriver, r.ApprovedDeliveryExpenses,
           r.TotalExpectedCash, r.TotalAccountedFor,
           r.ShortageAmount, r.OverageAmount,
           r.SalesPostingMode, r.Status, r.Notes,
           r.CreatedBy, r.CreatedAt, r.ApprovedBy, r.ApprovedAt,
           l.DriverName, l.VehicleName, l.RouteName, l.LoadDate
    FROM GenericDriverReturns r
    JOIN GenericVehicleLoadings l ON l.GenericVehicleLoadingId = r.GenericVehicleLoadingId
    WHERE lower(r.FarmId) = lower(p_farmid)
      AND (p_status IS NULL OR r.Status = p_status)
      AND (p_fromdate IS NULL OR r.ReturnDate::date >= p_fromdate)
      AND (p_todate IS NULL OR r.ReturnDate::date <= p_todate)
    ORDER BY r.ReturnDate DESC, r.GenericDriverReturnId DESC;
$$;

-- ---------------------------------------------------------------------------
-- Get return items
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdriverreturn_getitems(p_farmid TEXT, p_id INT)
RETURNS TABLE(
    GenericDriverReturnItemId INT, GenericDriverReturnId INT,
    GenericProductId INT, ProductName VARCHAR,
    QuantityLoaded DECIMAL, QuantitySold DECIMAL, QuantityReturned DECIMAL, QuantityDamaged DECIMAL,
    UnitPrice DECIMAL, ExpectedSales DECIMAL, Notes VARCHAR
) LANGUAGE sql STABLE AS $$
    SELECT i.GenericDriverReturnItemId, i.GenericDriverReturnId,
           i.GenericProductId, COALESCE(i.ProductName, p.ProductName),
           i.QuantityLoaded, i.QuantitySold, i.QuantityReturned, i.QuantityDamaged,
           i.UnitPrice, i.ExpectedSales, i.Notes
    FROM GenericDriverReturnItems i
    LEFT JOIN GenericProducts p ON p.GenericProductId = i.GenericProductId AND lower(p.FarmId) = lower(i.FarmId)
    WHERE i.GenericDriverReturnId = p_id AND lower(i.FarmId) = lower(p_farmid)
    ORDER BY i.GenericDriverReturnItemId;
$$;

-- ---------------------------------------------------------------------------
-- Get customer sales for a return
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdriverreturn_getcustomersales(p_farmid TEXT, p_id INT)
RETURNS TABLE(
    GenericDriverReturnCustomerSaleId INT, GenericDriverReturnId INT,
    GenericCustomerId INT, CustomerLabel VARCHAR,
    TotalAmount DECIMAL, CashPaid DECIMAL, MoMoPaid DECIMAL, BankPaid DECIMAL, CreditAmount DECIMAL,
    Notes VARCHAR, GeneratedSaleId INT, Items JSONB
) LANGUAGE sql STABLE AS $$
    SELECT cs.GenericDriverReturnCustomerSaleId, cs.GenericDriverReturnId,
           cs.GenericCustomerId, COALESCE(cs.CustomerLabel, c.CustomerName),
           cs.TotalAmount, cs.CashPaid, cs.MoMoPaid, cs.BankPaid, cs.CreditAmount,
           cs.Notes, cs.GeneratedSaleId, cs.Items
    FROM GenericDriverReturnCustomerSales cs
    LEFT JOIN GenericCustomers c ON c.GenericCustomerId = cs.GenericCustomerId AND lower(c.FarmId) = lower(cs.FarmId)
    WHERE cs.GenericDriverReturnId = p_id AND lower(cs.FarmId) = lower(p_farmid)
    ORDER BY cs.GenericDriverReturnCustomerSaleId;
$$;

-- ---------------------------------------------------------------------------
-- Get expenses for a return
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdeliveryexpense_getbyreturn(p_farmid TEXT, p_returnid INT)
RETURNS TABLE(
    GenericDeliveryExpenseId INT, GenericDriverReturnId INT, GenericVehicleLoadingId INT,
    ExpenseCategory VARCHAR, Amount DECIMAL, Description VARCHAR,
    IsApproved BOOLEAN, Notes VARCHAR, CreatedBy TEXT, CreatedAt TIMESTAMPTZ
) LANGUAGE sql STABLE AS $$
    SELECT e.GenericDeliveryExpenseId, e.GenericDriverReturnId, e.GenericVehicleLoadingId,
           e.ExpenseCategory, e.Amount, e.Description,
           e.IsApproved, e.Notes, e.CreatedBy, e.CreatedAt
    FROM GenericDeliveryExpenses e
    WHERE (e.GenericDriverReturnId = p_returnid OR e.GenericVehicleLoadingId IN (
        SELECT r.GenericVehicleLoadingId FROM GenericDriverReturns r WHERE r.GenericDriverReturnId = p_returnid
    ))
    AND lower(e.FarmId) = lower(p_farmid)
    ORDER BY e.GenericDeliveryExpenseId;
$$;

-- ---------------------------------------------------------------------------
-- Create driver return with items, customer sales, and expenses
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdriverreturn_create(
    p_farmid TEXT, p_loadingid INT, p_returndate TIMESTAMP,
    p_cashcollected DECIMAL, p_momocollected DECIMAL, p_bankcollected DECIMAL,
    p_creditsalesamount DECIMAL, p_cashreturnedbydriver DECIMAL,
    p_salespostingmode VARCHAR, p_primarycustomerid INT,
    p_notes VARCHAR, p_createdby TEXT,
    p_items JSONB, p_customersales JSONB, p_expenses JSONB
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_id INT;
    v_totalsold DECIMAL := 0; v_totalreturned DECIMAL := 0;
    v_totaldamaged DECIMAL := 0; v_totalshort DECIMAL := 0;
    v_expectedcash DECIMAL := 0; v_totalexpenses DECIMAL := 0;
    v_totalaccounted DECIMAL; v_shortage DECIMAL; v_overage DECIMAL;
    v_openingcash DECIMAL := 0;
BEGIN
    -- Get opening cash from loading
    SELECT l.OpeningCashWithDriver INTO v_openingcash
    FROM GenericVehicleLoadings l WHERE l.GenericVehicleLoadingId = p_loadingid AND lower(l.FarmId) = lower(p_farmid);

    -- Calculate totals from items
    SELECT COALESCE(SUM((it."quantitySold")::numeric), 0),
           COALESCE(SUM((it."quantityReturned")::numeric), 0),
           COALESCE(SUM((it."quantityDamaged")::numeric), 0),
           COALESCE(SUM(GREATEST((it."quantityLoaded")::numeric - (it."quantitySold")::numeric - (it."quantityReturned")::numeric - (it."quantityDamaged")::numeric, 0)), 0),
           COALESCE(SUM((it."quantitySold")::numeric * (it."unitPrice")::numeric), 0)
    INTO v_totalsold, v_totalreturned, v_totaldamaged, v_totalshort, v_expectedcash
    FROM jsonb_to_recordset(p_items) AS it(
        "genericProductId" int, "productName" text, "quantityLoaded" numeric,
        "quantitySold" numeric, "quantityReturned" numeric, "quantityDamaged" numeric,
        "unitPrice" numeric, "notes" text
    );

    -- Calculate expenses
    SELECT COALESCE(SUM((ex."amount")::numeric), 0) INTO v_totalexpenses
    FROM jsonb_to_recordset(p_expenses) AS ex("expenseCategory" text, "amount" numeric, "description" text, "notes" text);

    -- Reconciliation
    v_totalaccounted := COALESCE(p_cashcollected, 0) + COALESCE(p_momocollected, 0) + COALESCE(p_bankcollected, 0)
                       + COALESCE(p_creditsalesamount, 0) + COALESCE(p_cashreturnedbydriver, 0) + v_totalexpenses;
    v_shortage := GREATEST((v_expectedcash + v_openingcash) - v_totalaccounted, 0);
    v_overage := GREATEST(v_totalaccounted - (v_expectedcash + v_openingcash), 0);

    -- Insert header
    INSERT INTO GenericDriverReturns (
        FarmId, GenericVehicleLoadingId, ReturnDate,
        TotalQuantitySold, TotalQuantityReturned, TotalQuantityDamaged, TotalQuantityShort,
        CashCollected, MoMoCollected, BankCollected, CreditSalesAmount,
        CashReturnedByDriver, ApprovedDeliveryExpenses,
        TotalExpectedCash, TotalAccountedFor, ShortageAmount, OverageAmount,
        SalesPostingMode, PrimaryCustomerId, Notes, CreatedBy
    ) VALUES (
        p_farmid, p_loadingid, COALESCE(p_returndate, NOW()),
        v_totalsold, v_totalreturned, v_totaldamaged, v_totalshort,
        COALESCE(p_cashcollected, 0), COALESCE(p_momocollected, 0), COALESCE(p_bankcollected, 0), COALESCE(p_creditsalesamount, 0),
        COALESCE(p_cashreturnedbydriver, 0), v_totalexpenses,
        v_expectedcash + v_openingcash, v_totalaccounted, v_shortage, v_overage,
        COALESCE(p_salespostingmode, 'Detailed'), p_primarycustomerid, p_notes, p_createdby
    ) RETURNING GenericDriverReturnId INTO v_id;

    -- Insert items
    INSERT INTO GenericDriverReturnItems (GenericDriverReturnId, FarmId, GenericProductId, ProductName,
        QuantityLoaded, QuantitySold, QuantityReturned, QuantityDamaged, UnitPrice, Notes)
    SELECT v_id, p_farmid, (it."genericProductId")::int, it."productName",
           (it."quantityLoaded")::numeric, (it."quantitySold")::numeric,
           (it."quantityReturned")::numeric, (it."quantityDamaged")::numeric,
           (it."unitPrice")::numeric, it."notes"
    FROM jsonb_to_recordset(p_items) AS it(
        "genericProductId" int, "productName" text, "quantityLoaded" numeric,
        "quantitySold" numeric, "quantityReturned" numeric, "quantityDamaged" numeric,
        "unitPrice" numeric, "notes" text
    );

    -- Insert customer sales
    IF p_customersales IS NOT NULL AND jsonb_array_length(p_customersales) > 0 THEN
        INSERT INTO GenericDriverReturnCustomerSales (GenericDriverReturnId, FarmId,
            GenericCustomerId, CustomerLabel, TotalAmount, CashPaid, MoMoPaid, BankPaid, CreditAmount, Notes, Items)
        SELECT v_id, p_farmid,
               (cs."genericCustomerId")::int, cs."customerLabel",
               (cs."totalAmount")::numeric, (cs."cashPaid")::numeric,
               (cs."moMoPaid")::numeric, (cs."bankPaid")::numeric,
               (cs."creditAmount")::numeric, cs."notes", (cs."items")::jsonb
        FROM jsonb_to_recordset(p_customersales) AS cs(
            "genericCustomerId" int, "customerLabel" text,
            "totalAmount" numeric, "cashPaid" numeric, "moMoPaid" numeric,
            "bankPaid" numeric, "creditAmount" numeric, "notes" text, "items" jsonb
        );
    END IF;

    -- Insert expenses
    IF p_expenses IS NOT NULL AND jsonb_array_length(p_expenses) > 0 THEN
        INSERT INTO GenericDeliveryExpenses (FarmId, GenericDriverReturnId, GenericVehicleLoadingId,
            ExpenseCategory, Amount, Description, Notes, CreatedBy)
        SELECT p_farmid, v_id, p_loadingid,
               COALESCE(ex."expenseCategory", 'Other'), (ex."amount")::numeric,
               ex."description", ex."notes", p_createdby
        FROM jsonb_to_recordset(p_expenses) AS ex(
            "expenseCategory" text, "amount" numeric, "description" text, "notes" text
        );
    END IF;

    RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- Approve + Reconcile driver return (single atomic step)
-- Restores returned stock, marks loading as Reconciled
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdriverreturn_approvereconcile(
    p_farmid TEXT, p_id INT, p_approvedby TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_return RECORD; v_loadingid INT;
BEGIN
    SELECT * INTO v_return FROM GenericDriverReturns WHERE GenericDriverReturnId = p_id AND lower(FarmId) = lower(p_farmid);
    IF v_return IS NULL THEN RAISE EXCEPTION 'Driver return not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_return.Status <> 'Draft' THEN RAISE EXCEPTION 'Return can only be approved from Draft.' USING ERRCODE = 'P0001'; END IF;

    v_loadingid := v_return.GenericVehicleLoadingId;

    -- Restore returned + damaged stock
    INSERT INTO GenericStockMovements (FarmId, GenericProductId, MovementDate, MovementType, Quantity, UnitCost, ReferenceType, ReferenceId, Reason, CreatedBy, ApprovedBy, ApprovedAt)
    SELECT p_farmid, i.GenericProductId, v_return.ReturnDate, 'ReturnIn',
           i.QuantityReturned + i.QuantityDamaged,
           i.UnitPrice,
           'DriverReturn', p_id,
           'Driver return — ' || COALESCE(i.ProductName, '') || ' (returned: ' || i.QuantityReturned || ', damaged: ' || i.QuantityDamaged || ')',
           p_approvedby, p_approvedby, NOW()
    FROM GenericDriverReturnItems i
    WHERE i.GenericDriverReturnId = p_id AND (i.QuantityReturned > 0 OR i.QuantityDamaged > 0);

    UPDATE GenericProducts p SET CurrentStock = p.CurrentStock + x.qty, UpdatedAt = NOW()
    FROM (SELECT i.GenericProductId, SUM(i.QuantityReturned) AS qty
          FROM GenericDriverReturnItems i WHERE i.GenericDriverReturnId = p_id
          GROUP BY i.GenericProductId HAVING SUM(i.QuantityReturned) > 0) x
    WHERE x.GenericProductId = p.GenericProductId AND p.TrackInventory = TRUE AND lower(p.FarmId) = lower(p_farmid);

    -- Mark return approved
    UPDATE GenericDriverReturns SET Status = 'Approved', ApprovedBy = p_approvedby, ApprovedAt = NOW()
    WHERE GenericDriverReturnId = p_id AND lower(FarmId) = lower(p_farmid);

    -- Mark loading as Reconciled
    UPDATE GenericVehicleLoadings SET Status = 'Reconciled'
    WHERE GenericVehicleLoadingId = v_loadingid AND lower(FarmId) = lower(p_farmid);
END;
$$;

-- ---------------------------------------------------------------------------
-- Cancel driver return
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdriverreturn_cancel(p_farmid TEXT, p_id INT, p_cancelledby TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    UPDATE GenericDriverReturns SET Status = 'Cancelled', CancelledBy = p_cancelledby, CancelledAt = NOW()
    WHERE GenericDriverReturnId = p_id AND lower(FarmId) = lower(p_farmid) AND Status = 'Draft';
END;
$$;

-- ---------------------------------------------------------------------------
-- Reverse approved driver return (undo reconciliation)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdriverreturn_reverse(p_farmid TEXT, p_id INT, p_reversedby TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_return RECORD;
BEGIN
    SELECT * INTO v_return FROM GenericDriverReturns WHERE GenericDriverReturnId = p_id AND lower(FarmId) = lower(p_farmid);
    IF v_return IS NULL THEN RAISE EXCEPTION 'Return not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_return.Status <> 'Approved' THEN RAISE EXCEPTION 'Only approved returns can be reversed.' USING ERRCODE = 'P0001'; END IF;

    -- Reverse returned stock (take it back out)
    INSERT INTO GenericStockMovements (FarmId, GenericProductId, MovementDate, MovementType, Quantity, UnitCost, ReferenceType, ReferenceId, Reason, CreatedBy, ApprovedBy, ApprovedAt)
    SELECT p_farmid, i.GenericProductId, NOW(), 'AdjustmentOut',
           -(i.QuantityReturned),
           i.UnitPrice,
           'DriverReturn', p_id,
           'Reverse driver return — stock adjustment',
           p_reversedby, p_reversedby, NOW()
    FROM GenericDriverReturnItems i
    WHERE i.GenericDriverReturnId = p_id AND i.QuantityReturned > 0;

    UPDATE GenericProducts p SET CurrentStock = p.CurrentStock - x.qty, UpdatedAt = NOW()
    FROM (SELECT i.GenericProductId, SUM(i.QuantityReturned) AS qty
          FROM GenericDriverReturnItems i WHERE i.GenericDriverReturnId = p_id
          GROUP BY i.GenericProductId HAVING SUM(i.QuantityReturned) > 0) x
    WHERE x.GenericProductId = p.GenericProductId AND p.TrackInventory = TRUE AND lower(p.FarmId) = lower(p_farmid);

    -- Revert return to Draft
    UPDATE GenericDriverReturns SET Status = 'Draft', ApprovedBy = NULL, ApprovedAt = NULL
    WHERE GenericDriverReturnId = p_id AND lower(FarmId) = lower(p_farmid);

    -- Revert loading to Loaded
    UPDATE GenericVehicleLoadings SET Status = 'Loaded'
    WHERE GenericVehicleLoadingId = v_return.GenericVehicleLoadingId AND lower(FarmId) = lower(p_farmid);
END;
$$;

-- ---------------------------------------------------------------------------
-- List all delivery expenses
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdeliveryexpense_listall(p_farmid TEXT, p_fromdate DATE DEFAULT NULL, p_todate DATE DEFAULT NULL)
RETURNS TABLE(
    GenericDeliveryExpenseId INT, GenericDriverReturnId INT, GenericVehicleLoadingId INT,
    ExpenseCategory VARCHAR, Amount DECIMAL, Description VARCHAR,
    IsApproved BOOLEAN, Notes VARCHAR, CreatedBy TEXT, CreatedAt TIMESTAMPTZ,
    ReturnDate TIMESTAMP, ReturnStatus VARCHAR, DriverName VARCHAR, VehicleName VARCHAR
) LANGUAGE sql STABLE AS $$
    SELECT e.GenericDeliveryExpenseId, e.GenericDriverReturnId, e.GenericVehicleLoadingId,
           e.ExpenseCategory, e.Amount, e.Description,
           e.IsApproved, e.Notes, e.CreatedBy, e.CreatedAt,
           r.ReturnDate, r.Status, l.DriverName, l.VehicleName
    FROM GenericDeliveryExpenses e
    LEFT JOIN GenericDriverReturns r ON r.GenericDriverReturnId = e.GenericDriverReturnId
    LEFT JOIN GenericVehicleLoadings l ON l.GenericVehicleLoadingId = COALESCE(e.GenericVehicleLoadingId, r.GenericVehicleLoadingId)
    WHERE lower(e.FarmId) = lower(p_farmid)
      AND (p_fromdate IS NULL OR e.CreatedAt::date >= p_fromdate)
      AND (p_todate IS NULL OR e.CreatedAt::date <= p_todate)
    ORDER BY e.CreatedAt DESC;
$$;
