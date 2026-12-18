-- =============================================================================
-- 693  Generic Deliveries — Water parity (/generic-deliveries)
--
-- /generic-deliveries now runs on the multi-product vehicle loadings + driver
-- returns built in 636-652, rebuilt to behave like Water's Deliveries
-- (/water-driver-returns). What changes:
--
--   Loadings
--     * reload: also changes driver / vehicle / route / assistant / load date,
--       and writes stock-ledger rows (it used to move CurrentStock with no
--       movement row, so the ledger drifted). Draft returns get the new
--       loaded quantities. Items optional (NULL = keep the lines).
--     * void: refused while the run has a Draft or Approved return.
--
--   Driver returns
--     * create: the run must be Loaded; one open (Draft/Approved) return per
--       run, except the one being replaced on edit (p_replacereturnid);
--       every product must balance (sold + returned + damaged = loaded,
--       loaded taken from the run, not the browser); no negative money;
--       expected cash = sold x price, accounted = cash + MoMo + bank + credit
--       (Water's formula -- the float is reconciled separately); expense
--       lines keep their Approved tick.
--     * approve & reconcile: idempotent; validates again; posts REAL sales:
--       sale + items, customer balance, one customer payment per method
--       (Cash / MoMo / Bank) into that method's cash account, cash-account
--       balances. Sales never move stock (it left at loading).
--         Detailed    one sale per customer row (walk-in credit goes to the
--                     General Credit Customer)
--         OneCustomer one sale to the chosen customer
--         Summary     one sale to the General Delivery Customer; any credit
--                     goes on a second sale to the General Credit Customer
--       Returned stock goes back with the loading's reference so inventory
--       cost is restored exactly. Approved delivery expenses become Approved
--       expenses (category "Delivery Expenses"). A shortage is recorded.
--       Customer-order runs (644/652) keep their order fulfilment.
--     * reverse: takes a reason; reverses every sale it posted (payments paid
--       back out of the accounts they went into, customer balances undone),
--       cancels its expenses and shortage, takes the returned stock back onto
--       the vehicle, return -> Draft (reason in Notes), run -> Loaded.
--       Also cleans up returns approved under 637-652.
--     * delete: Draft or Cancelled (an edited Draft is replaced, not kept).
--     * getall: + PrimaryCustomerId, driver / vehicle / route ids.
--
--   Default customers: GenericCustomers.DefaultCustomerType
--     (GeneralDelivery / GeneralCredit), created the first time needed.
--
--   Transaction Impact: Generic gets the 'driver-return' type.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------- columns ---
ALTER TABLE genericcustomers ADD COLUMN IF NOT EXISTS defaultcustomertype VARCHAR(30) NULL;
ALTER TABLE genericsales     ADD COLUMN IF NOT EXISTS genericdriverreturnid INTEGER NULL;
CREATE INDEX IF NOT EXISTS ix_genericsales_driverreturn ON genericsales (genericdriverreturnid) WHERE genericdriverreturnid IS NOT NULL;

-- ------------------------------------------------------ default customers ---
CREATE OR REPLACE FUNCTION fngenericcustomer_ensuredefault(p_farmid TEXT, p_type TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT; v_name TEXT;
BEGIN
    IF p_type NOT IN ('GeneralDelivery', 'GeneralCredit') THEN
        RAISE EXCEPTION 'Unknown default customer type %.', p_type USING ERRCODE = 'P0001';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('generic-defaultcustomer:' || lower(p_farmid) || ':' || p_type));
    SELECT c.genericcustomerid INTO v_id FROM genericcustomers c
    WHERE lower(c.farmid) = lower(p_farmid) AND c.defaultcustomertype = p_type AND COALESCE(c.isdeleted, FALSE) = FALSE
    ORDER BY c.genericcustomerid LIMIT 1;
    IF v_id IS NOT NULL THEN RETURN v_id; END IF;

    v_name := CASE p_type WHEN 'GeneralDelivery' THEN 'General Delivery Customer' ELSE 'General Credit Customer' END;
    INSERT INTO genericcustomers (farmid, customername, customertype, notes, defaultcustomertype, isactive, isdeleted, createdat)
    VALUES (p_farmid, v_name, 'Business',
            CASE p_type WHEN 'GeneralDelivery' THEN 'Automatic: delivery sales posted as a summary (no per-shop breakdown).'
                        ELSE 'Automatic: delivery credit not tied to a named customer.' END,
            p_type, TRUE, FALSE, (now() AT TIME ZONE 'utc'))
    RETURNING genericcustomerid INTO v_id;
    RETURN v_id;
END $$;

-- The cash account a delivery collection goes into: the first active account
-- of the method's kind, else the first active account.
CREATE OR REPLACE FUNCTION fngenericdelivery_cashaccount(p_farmid TEXT, p_method TEXT)
RETURNS INT LANGUAGE sql STABLE AS $$
    SELECT ca.genericcashaccountid
    FROM   genericcashaccounts ca
    WHERE  lower(ca.farmid) = lower(p_farmid) AND ca.isactive = TRUE
    ORDER  BY CASE
               WHEN p_method = 'Cash' AND ca.accounttype IN ('CashBox', 'Till', 'PettyCash') THEN 0
               WHEN p_method = 'MoMo' AND ca.accounttype = 'MobileMoney' THEN 0
               WHEN p_method = 'Bank' AND ca.accounttype = 'Bank' THEN 0
               ELSE 1 END,
             ca.genericcashaccountid
    LIMIT 1;
$$;

-- --------------------------------------------------- one delivery sale -------
-- Mirrors spgenericsale_approve's money postings (customer debit, a payment per
-- method with its ledger credit + cash-in) but writes NO stock movement: the
-- goods already left the warehouse when the vehicle was loaded.
-- p_items: [{genericProductId, quantity, unitPrice}]
CREATE OR REPLACE FUNCTION fngenericdelivery_postsale(
    p_farmid TEXT, p_returnid INT, p_customerid INT, p_date TIMESTAMP, p_total NUMERIC,
    p_cash NUMERIC, p_momo NUMERIC, p_bank NUMERIC, p_items JSONB, p_note TEXT, p_by TEXT
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_now     TIMESTAMP := (now() AT TIME ZONE 'utc');
    v_paid    NUMERIC := COALESCE(p_cash, 0) + COALESCE(p_momo, 0) + COALESCE(p_bank, 0);
    v_total   NUMERIC := ROUND(COALESCE(p_total, 0), 2);
    v_saleid  INT;
    v_method  TEXT;
    v_mainacc INT;
    v_bal     NUMERIC;
    v_payid   INT;
    v_acc     INT;
    v_newbal  NUMERIC;
    m         RECORD;
BEGIN
    IF v_total <= 0 AND v_paid <= 0 THEN RETURN NULL; END IF;
    IF GREATEST(v_total - v_paid, 0) > 0.004 AND p_customerid IS NULL THEN
        RAISE EXCEPTION 'A delivery sale with credit needs a customer.' USING ERRCODE = 'P0001';
    END IF;

    v_method := CASE WHEN (CASE WHEN COALESCE(p_cash, 0) > 0 THEN 1 ELSE 0 END
                         + CASE WHEN COALESCE(p_momo, 0) > 0 THEN 1 ELSE 0 END
                         + CASE WHEN COALESCE(p_bank, 0) > 0 THEN 1 ELSE 0 END) > 1 THEN 'Mixed'
                     WHEN COALESCE(p_momo, 0) > 0 THEN 'MoMo'
                     WHEN COALESCE(p_bank, 0) > 0 THEN 'Bank'
                     WHEN COALESCE(p_cash, 0) > 0 THEN 'Cash'
                     ELSE 'Credit' END;
    v_mainacc := fngenericdelivery_cashaccount(p_farmid,
                    CASE WHEN COALESCE(p_cash, 0) >= GREATEST(COALESCE(p_momo, 0), COALESCE(p_bank, 0)) THEN 'Cash'
                         WHEN COALESCE(p_momo, 0) >= COALESCE(p_bank, 0) THEN 'MoMo' ELSE 'Bank' END);
    IF v_paid > 0 AND v_mainacc IS NULL THEN
        RAISE EXCEPTION 'Add an active cash account first: delivery collections need an account to go into.' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO genericsales (farmid, saledate, genericcustomerid, salestype, subtotalamount, discountamount, taxamount,
                              totalamount, amountpaid, balance, paymentstatus, paymentmethod, genericcashaccountid,
                              status, notes, createdby, approvedby, approvedat, createdat, updatedat, isdeleted,
                              genericdriverreturnid)
    VALUES (p_farmid, p_date, p_customerid, 'DeliverySale', v_total, 0, 0,
            v_total, v_paid, GREATEST(v_total - v_paid, 0),
            CASE WHEN v_paid >= v_total THEN 'Paid' WHEN v_paid > 0 THEN 'Partial' ELSE 'Unpaid' END,
            v_method, CASE WHEN v_paid > 0 THEN v_mainacc END,
            'Approved', p_note, p_by, p_by, v_now, v_now, v_now, FALSE,
            p_returnid)
    RETURNING genericsaleid INTO v_saleid;

    -- Lines (cost from the product, so pre-cutover P&L shows cost of goods sold).
    INSERT INTO genericsaleitems (genericsaleid, farmid, itemtype, genericproductid, description, quantity, unitprice,
                                  discountamount, costamount, unitfactor)
    SELECT v_saleid, p_farmid, 'Product', x.pid, COALESCE(p.productname, 'Product #' || x.pid), x.qty, x.price,
           0, p.costprice, 1
    FROM (
        SELECT (it->>'genericProductId')::int AS pid,
               SUM(COALESCE((it->>'quantity')::numeric, 0)) AS qty,
               MAX(COALESCE((it->>'unitPrice')::numeric, 0)) AS price
        FROM   jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) it
        WHERE  COALESCE((it->>'quantity')::numeric, 0) > 0 AND (it->>'genericProductId') IS NOT NULL
        GROUP  BY 1
    ) x
    LEFT JOIN genericproducts p ON p.genericproductid = x.pid AND lower(p.farmid) = lower(p_farmid);

    -- Customer owes the whole sale ...
    IF p_customerid IS NOT NULL AND v_total > 0 THEN
        SELECT c.currentbalance + v_total INTO v_bal FROM genericcustomers c
        WHERE c.genericcustomerid = p_customerid FOR UPDATE;
        INSERT INTO genericcustomerledger (farmid, genericcustomerid, transactiondate, transactiontype, saleid,
                                           debitamount, creditamount, balanceaftertransaction, description, createdby)
        VALUES (p_farmid, p_customerid, p_date, 'SaleDebit', v_saleid, v_total, 0, v_bal,
                'Sale #' || v_saleid || ' (delivery return #' || p_returnid || ')', p_by);
        UPDATE genericcustomers SET currentbalance = v_bal, updatedat = v_now WHERE genericcustomerid = p_customerid;
    END IF;

    -- ... and pays it per method, each into its own account.
    FOR m IN
        SELECT * FROM (VALUES ('Cash', COALESCE(p_cash, 0)), ('MoMo', COALESCE(p_momo, 0)), ('Bank', COALESCE(p_bank, 0))) v(method, amount)
        WHERE v.amount > 0
    LOOP
        v_acc := fngenericdelivery_cashaccount(p_farmid, m.method);
        INSERT INTO genericcustomerpayments (farmid, genericcustomerid, paymentdate, amount, paymentmethod, genericcashaccountid,
                                             linkedsaleid, status, notes, createdby, paymentgroupid)
        VALUES (p_farmid, COALESCE(p_customerid, 0), p_date, m.amount, m.method, v_acc, v_saleid, 'Approved',
                'Delivery return #' || p_returnid || ' — payment on sale #' || v_saleid, p_by, gen_random_uuid())
        RETURNING genericcustomerpaymentid INTO v_payid;

        IF p_customerid IS NOT NULL THEN
            SELECT c.currentbalance - m.amount INTO v_bal FROM genericcustomers c
            WHERE c.genericcustomerid = p_customerid FOR UPDATE;
            INSERT INTO genericcustomerledger (farmid, genericcustomerid, transactiondate, transactiontype, paymentid,
                                               debitamount, creditamount, balanceaftertransaction, description, createdby)
            VALUES (p_farmid, p_customerid, p_date, 'PaymentCredit', v_payid, 0, m.amount, v_bal,
                    'Payment on sale #' || v_saleid || ' (delivery return #' || p_returnid || ')', p_by);
            UPDATE genericcustomers SET currentbalance = v_bal, updatedat = v_now WHERE genericcustomerid = p_customerid;
        END IF;

        SELECT ca.currentbalance + m.amount INTO v_newbal FROM genericcashaccounts ca
        WHERE ca.genericcashaccountid = v_acc FOR UPDATE;
        INSERT INTO genericcashtransactions (farmid, genericcashaccountid, transactiondate, transactiontype, sourcetype, sourceid,
                                             amount, balanceaftertransaction, description, createdby, approvedby, approvedat)
        VALUES (p_farmid, v_acc, p_date, 'CashIn', 'CustomerPayment', v_payid, m.amount, v_newbal,
                m.method || ' collected on delivery — sale #' || v_saleid || ', return #' || p_returnid, p_by, p_by, v_now);
        UPDATE genericcashaccounts SET currentbalance = v_newbal, updatedat = v_now WHERE genericcashaccountid = v_acc;
    END LOOP;

    RETURN v_saleid;
END $$;

-- ================================================================ LOADINGS ===

-- Void: also refused while a Draft / Approved return exists (Water 065).
CREATE OR REPLACE FUNCTION spgenericvehicleloading_void(p_farmid TEXT, p_id INT, p_voidedby TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_status TEXT;
BEGIN
    SELECT l.Status INTO v_status FROM GenericVehicleLoadings l
    WHERE l.GenericVehicleLoadingId = p_id AND lower(l.FarmId) = lower(p_farmid) FOR UPDATE;
    IF v_status IS NULL THEN RAISE EXCEPTION 'Loading not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_status NOT IN ('Draft', 'Loaded') THEN
        RAISE EXCEPTION 'Only Draft or Loaded deliveries can be voided (this one is %).', v_status USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM GenericDriverReturns r WHERE r.GenericVehicleLoadingId = p_id AND r.Status IN ('Draft', 'Approved')) THEN
        RAISE EXCEPTION 'This delivery already has a driver return. Cancel the return first, then void the delivery.' USING ERRCODE = 'P0001';
    END IF;

    IF v_status = 'Loaded' THEN
        INSERT INTO GenericStockMovements (FarmId, GenericProductId, MovementDate, MovementType, Quantity, UnitCost, ReferenceType, ReferenceId, Reason, CreatedBy, ApprovedBy, ApprovedAt)
        SELECT p_farmid, i.GenericProductId, (now() AT TIME ZONE 'utc'), 'TransferIn', i.QuantityLoaded, i.UnitPrice,
               'VehicleLoading', p_id, 'Void loading — stock restored — Loading #' || p_id, p_voidedby, p_voidedby, (now() AT TIME ZONE 'utc')
        FROM GenericVehicleLoadingItems i
        JOIN GenericProducts p ON p.GenericProductId = i.GenericProductId AND lower(p.FarmId) = lower(p_farmid)
        WHERE i.GenericVehicleLoadingId = p_id AND p.TrackInventory = TRUE;

        UPDATE GenericProducts p SET CurrentStock = p.CurrentStock + x.qty, UpdatedAt = NOW()
        FROM (SELECT i.GenericProductId, SUM(i.QuantityLoaded) AS qty FROM GenericVehicleLoadingItems i
              WHERE i.GenericVehicleLoadingId = p_id GROUP BY i.GenericProductId) x
        WHERE x.GenericProductId = p.GenericProductId AND p.TrackInventory = TRUE AND lower(p.FarmId) = lower(p_farmid);
    END IF;

    UPDATE GenericVehicleLoadings SET Status = 'Cancelled', VoidedBy = p_voidedby, VoidedAt = NOW()
    WHERE GenericVehicleLoadingId = p_id AND lower(FarmId) = lower(p_farmid);
END $$;

-- Reload / edit a Draft or Loaded run.
DROP FUNCTION IF EXISTS spgenericvehicleloading_reload(text, integer, jsonb, numeric, character varying, text);
CREATE OR REPLACE FUNCTION spgenericvehicleloading_reload(
    p_farmid TEXT, p_id INT, p_items JSONB, p_openingcash DECIMAL, p_notes VARCHAR, p_by TEXT,
    p_genericdriverid INT DEFAULT NULL, p_genericvehicleid INT DEFAULT NULL, p_genericrouteid INT DEFAULT NULL,
    p_driverassistantname VARCHAR DEFAULT NULL, p_loaddate TIMESTAMP DEFAULT NULL
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_l        RECORD;
    v_now      TIMESTAMP := (now() AT TIME ZONE 'utc');
    v_newitems BOOLEAN := p_items IS NOT NULL AND jsonb_typeof(p_items) = 'array' AND jsonb_array_length(p_items) > 0;
    v_bad      TEXT;
BEGIN
    SELECT * INTO v_l FROM GenericVehicleLoadings l
    WHERE l.GenericVehicleLoadingId = p_id AND lower(l.FarmId) = lower(p_farmid) FOR UPDATE;
    IF v_l IS NULL THEN RAISE EXCEPTION 'Loading not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_l.Status NOT IN ('Draft', 'Loaded') THEN
        RAISE EXCEPTION 'Only Draft or Loaded deliveries can be edited (this one is %).', v_l.Status USING ERRCODE = 'P0001';
    END IF;

    IF v_newitems THEN
        IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it("genericProductId" int, "quantityLoaded" numeric)
                   WHERE it."genericProductId" IS NULL OR COALESCE(it."quantityLoaded", 0) <= 0) THEN
            RAISE EXCEPTION 'Each line needs a product and a quantity above 0.' USING ERRCODE = 'P0001';
        END IF;
        IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it("genericProductId" int)
                   GROUP BY it."genericProductId" HAVING COUNT(*) > 1) THEN
            RAISE EXCEPTION 'Each product can only appear once per load.' USING ERRCODE = 'P0001';
        END IF;

        IF v_l.Status = 'Loaded' THEN
            -- 1. put the old load back (same reference: inventory cost is restored exactly)
            INSERT INTO GenericStockMovements (FarmId, GenericProductId, MovementDate, MovementType, Quantity, UnitCost, ReferenceType, ReferenceId, Reason, CreatedBy, ApprovedBy, ApprovedAt)
            SELECT p_farmid, i.GenericProductId, v_now, 'TransferIn', i.QuantityLoaded, i.UnitPrice,
                   'VehicleLoading', p_id, 'Loading #' || p_id || ' edited — previous load put back', p_by, p_by, v_now
            FROM GenericVehicleLoadingItems i
            JOIN GenericProducts p ON p.GenericProductId = i.GenericProductId AND lower(p.FarmId) = lower(p_farmid)
            WHERE i.GenericVehicleLoadingId = p_id AND p.TrackInventory = TRUE;

            UPDATE GenericProducts p SET CurrentStock = p.CurrentStock + x.qty, UpdatedAt = NOW()
            FROM (SELECT i.GenericProductId, SUM(i.QuantityLoaded) AS qty FROM GenericVehicleLoadingItems i
                  WHERE i.GenericVehicleLoadingId = p_id GROUP BY i.GenericProductId) x
            WHERE x.GenericProductId = p.GenericProductId AND p.TrackInventory = TRUE AND lower(p.FarmId) = lower(p_farmid);
        END IF;

        -- 2. replace the lines
        DELETE FROM GenericVehicleLoadingItems WHERE GenericVehicleLoadingId = p_id;
        INSERT INTO GenericVehicleLoadingItems (GenericVehicleLoadingId, FarmId, GenericProductId, ProductName, QuantityLoaded, Unit, UnitPrice, Notes)
        SELECT p_id, v_l.FarmId, it."genericProductId", COALESCE(it."productName", p.ProductName), it."quantityLoaded",
               COALESCE(it."unit", p.UnitOfMeasure), COALESCE(it."unitPrice", 0), it."notes"
        FROM jsonb_to_recordset(p_items) AS it("genericProductId" int, "productName" text, "quantityLoaded" numeric, "unit" text, "unitPrice" numeric, "notes" text)
        LEFT JOIN GenericProducts p ON p.GenericProductId = it."genericProductId" AND lower(p.FarmId) = lower(p_farmid);

        IF v_l.Status = 'Loaded' THEN
            -- 3. take the new load out
            SELECT string_agg(p.ProductName, ', ') INTO v_bad
            FROM (SELECT i.GenericProductId, SUM(i.QuantityLoaded) AS qty FROM GenericVehicleLoadingItems i
                  WHERE i.GenericVehicleLoadingId = p_id GROUP BY i.GenericProductId) x
            JOIN GenericProducts p ON p.GenericProductId = x.GenericProductId AND lower(p.FarmId) = lower(p_farmid)
            WHERE p.TrackInventory = TRUE AND p.CurrentStock < x.qty;
            IF v_bad IS NOT NULL THEN
                RAISE EXCEPTION 'Not enough stock for: %.', v_bad USING ERRCODE = 'P0001';
            END IF;

            INSERT INTO GenericStockMovements (FarmId, GenericProductId, MovementDate, MovementType, Quantity, UnitCost, ReferenceType, ReferenceId, Reason, CreatedBy, ApprovedBy, ApprovedAt)
            SELECT p_farmid, i.GenericProductId, v_now, 'TransferOut', -i.QuantityLoaded, i.UnitPrice,
                   'VehicleLoading', p_id, 'Loaded onto vehicle — Loading #' || p_id || ' (edited)', p_by, p_by, v_now
            FROM GenericVehicleLoadingItems i
            JOIN GenericProducts p ON p.GenericProductId = i.GenericProductId AND lower(p.FarmId) = lower(p_farmid)
            WHERE i.GenericVehicleLoadingId = p_id AND p.TrackInventory = TRUE;

            UPDATE GenericProducts p SET CurrentStock = p.CurrentStock - x.qty, UpdatedAt = NOW()
            FROM (SELECT i.GenericProductId, SUM(i.QuantityLoaded) AS qty FROM GenericVehicleLoadingItems i
                  WHERE i.GenericVehicleLoadingId = p_id GROUP BY i.GenericProductId) x
            WHERE x.GenericProductId = p.GenericProductId AND p.TrackInventory = TRUE AND lower(p.FarmId) = lower(p_farmid);
        END IF;

        -- 4. a Draft return follows the new loaded quantities / prices
        UPDATE GenericDriverReturnItems ri
        SET    QuantityLoaded = li.QuantityLoaded, UnitPrice = li.UnitPrice
        FROM   GenericDriverReturns r, GenericVehicleLoadingItems li
        WHERE  ri.GenericDriverReturnId = r.GenericDriverReturnId AND r.GenericVehicleLoadingId = p_id AND r.Status = 'Draft'
          AND  li.GenericVehicleLoadingId = p_id AND li.GenericProductId = ri.GenericProductId;
    END IF;

    UPDATE GenericVehicleLoadings l SET
        GenericDriverId       = COALESCE(p_genericdriverid, l.GenericDriverId),
        GenericVehicleId      = COALESCE(p_genericvehicleid, l.GenericVehicleId),
        GenericRouteId        = COALESCE(p_genericrouteid, l.GenericRouteId),
        DriverAssistantName   = COALESCE(p_driverassistantname, l.DriverAssistantName),
        LoadDate              = COALESCE(p_loaddate, l.LoadDate),
        OpeningCashWithDriver = COALESCE(p_openingcash, l.OpeningCashWithDriver),
        Notes                 = COALESCE(p_notes, l.Notes),
        TotalExpectedSales    = (SELECT COALESCE(SUM(i.QuantityLoaded * i.UnitPrice), 0) FROM GenericVehicleLoadingItems i WHERE i.GenericVehicleLoadingId = p_id)
    WHERE l.GenericVehicleLoadingId = p_id;

    UPDATE GenericVehicleLoadings l SET
        DriverName          = (SELECT d.drivername FROM GenericDrivers d WHERE d.genericdriverid = l.GenericDriverId),
        VehicleName         = (SELECT v.VehicleName FROM GenericVehicles v WHERE v.GenericVehicleId = l.GenericVehicleId),
        VehicleRegistration = (SELECT v.RegistrationNumber FROM GenericVehicles v WHERE v.GenericVehicleId = l.GenericVehicleId),
        RouteName           = (SELECT r.routename FROM GenericRoutes r WHERE r.genericrouteid = l.GenericRouteId)
    WHERE l.GenericVehicleLoadingId = p_id;
END $$;

-- ============================================================ DRIVER RETURNS ===

DROP FUNCTION IF EXISTS spgenericdriverreturn_getall(text, text, date, date);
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
    DriverName VARCHAR, VehicleName VARCHAR, RouteName VARCHAR, LoadDate TIMESTAMP,
    PrimaryCustomerId INT, GenericDriverId INT, GenericVehicleId INT, GenericRouteId INT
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
           l.DriverName, l.VehicleName, l.RouteName, l.LoadDate,
           r.PrimaryCustomerId, l.GenericDriverId, l.GenericVehicleId, l.GenericRouteId
    FROM GenericDriverReturns r
    JOIN GenericVehicleLoadings l ON l.GenericVehicleLoadingId = r.GenericVehicleLoadingId
    WHERE lower(r.FarmId) = lower(p_farmid)
      AND (p_status IS NULL OR r.Status = p_status)
      AND (p_fromdate IS NULL OR r.ReturnDate::date >= p_fromdate)
      AND (p_todate IS NULL OR r.ReturnDate::date <= p_todate)
    ORDER BY r.ReturnDate DESC, r.GenericDriverReturnId DESC;
$$;

-- Expenses read only the return's own lines (the old OR on the loading also
-- pulled lines of a replaced / cancelled return of the same run).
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
    WHERE e.GenericDriverReturnId = p_returnid AND lower(e.FarmId) = lower(p_farmid)
    ORDER BY e.GenericDeliveryExpenseId;
$$;

-- The ledger leaves out cancelled returns (Water 107).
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
      AND COALESCE(r.Status, '') <> 'Cancelled'
      AND (p_fromdate IS NULL OR COALESCE(r.ReturnDate, e.CreatedAt)::date >= p_fromdate)
      AND (p_todate IS NULL OR COALESCE(r.ReturnDate, e.CreatedAt)::date <= p_todate)
    ORDER BY COALESCE(r.ReturnDate, e.CreatedAt) DESC;
$$;

-- Customer-sale items arrive either as a JSON array or as a JSON string
-- holding one (the API passes the browser's string through).
CREATE OR REPLACE FUNCTION fngenericdelivery_items(p_items JSONB)
RETURNS JSONB LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE
        WHEN p_items IS NULL THEN '[]'::jsonb
        WHEN jsonb_typeof(p_items) = 'array' THEN p_items
        WHEN jsonb_typeof(p_items) = 'string' AND btrim(p_items #>> '{}') LIKE '[%' THEN (p_items #>> '{}')::jsonb
        ELSE '[]'::jsonb END;
$$;

DROP FUNCTION IF EXISTS spgenericdriverreturn_create(text, integer, timestamp without time zone, numeric, numeric, numeric,
    numeric, numeric, character varying, integer, character varying, text, jsonb, jsonb, jsonb);
CREATE OR REPLACE FUNCTION spgenericdriverreturn_create(
    p_farmid TEXT, p_loadingid INT, p_returndate TIMESTAMP,
    p_cashcollected DECIMAL, p_momocollected DECIMAL, p_bankcollected DECIMAL,
    p_creditsalesamount DECIMAL, p_cashreturnedbydriver DECIMAL,
    p_salespostingmode VARCHAR, p_primarycustomerid INT,
    p_notes VARCHAR, p_createdby TEXT,
    p_items JSONB, p_customersales JSONB, p_expenses JSONB,
    p_replacereturnid INT DEFAULT NULL
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_l RECORD;
    v_id INT;
    v_open INT;
    v_bad TEXT;
    v_totalsold DECIMAL := 0; v_totalreturned DECIMAL := 0; v_totaldamaged DECIMAL := 0;
    v_expectedcash DECIMAL := 0; v_expenses DECIMAL := 0;
    v_accounted DECIMAL;
    v_mode VARCHAR := COALESCE(NULLIF(p_salespostingmode, ''), 'OneCustomer');
BEGIN
    SELECT * INTO v_l FROM GenericVehicleLoadings l
    WHERE l.GenericVehicleLoadingId = p_loadingid AND lower(l.FarmId) = lower(p_farmid) FOR UPDATE;
    IF v_l IS NULL THEN RAISE EXCEPTION 'Delivery run not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_l.Status = 'Draft' THEN RAISE EXCEPTION 'Load the vehicle first: this delivery is still a draft.' USING ERRCODE = 'P0001'; END IF;
    IF v_l.Status = 'Cancelled' THEN RAISE EXCEPTION 'This delivery was voided.' USING ERRCODE = 'P0001'; END IF;
    IF v_l.Status = 'Reconciled' THEN RAISE EXCEPTION 'This delivery is already reconciled. Reverse it to make changes.' USING ERRCODE = 'P0001'; END IF;
    IF v_mode NOT IN ('Detailed', 'OneCustomer', 'Summary') THEN
        RAISE EXCEPTION 'SalesPostingMode must be Detailed, OneCustomer or Summary.' USING ERRCODE = 'P0001';
    END IF;

    SELECT r.GenericDriverReturnId INTO v_open FROM GenericDriverReturns r
    WHERE r.GenericVehicleLoadingId = p_loadingid AND r.Status IN ('Draft', 'Approved')
      AND r.GenericDriverReturnId <> COALESCE(p_replacereturnid, 0)
    LIMIT 1;
    IF v_open IS NOT NULL THEN
        RAISE EXCEPTION 'This delivery already has an open return (#%). Edit that one instead.', v_open USING ERRCODE = 'P0001';
    END IF;

    IF COALESCE(p_cashcollected, 0) < 0 OR COALESCE(p_momocollected, 0) < 0 OR COALESCE(p_bankcollected, 0) < 0
       OR COALESCE(p_creditsalesamount, 0) < 0 OR COALESCE(p_cashreturnedbydriver, 0) < 0 THEN
        RAISE EXCEPTION 'Money amounts cannot be negative.' USING ERRCODE = 'P0001';
    END IF;

    -- every product on the run, with what was loaded (from the run, not the browser)
    CREATE TEMP TABLE IF NOT EXISTS _gdr_items (pid int, pname text, loaded numeric, sold numeric, returned numeric, damaged numeric, price numeric, notes text) ON COMMIT DROP;
    DELETE FROM _gdr_items;
    INSERT INTO _gdr_items
    SELECT li.pid, li.pname, li.loaded,
           COALESCE(it.sold, 0), COALESCE(it.returned, 0), COALESCE(it.damaged, 0),
           COALESCE(it.price, li.price), it.notes
    FROM (SELECT i.GenericProductId AS pid, MAX(i.ProductName) AS pname, SUM(i.QuantityLoaded) AS loaded, MAX(i.UnitPrice) AS price
          FROM GenericVehicleLoadingItems i WHERE i.GenericVehicleLoadingId = p_loadingid GROUP BY i.GenericProductId) li
    LEFT JOIN (
        SELECT x."genericProductId" AS pid, SUM(COALESCE(x."quantitySold", 0)) AS sold, SUM(COALESCE(x."quantityReturned", 0)) AS returned,
               SUM(COALESCE(x."quantityDamaged", 0)) AS damaged, MAX(x."unitPrice") AS price, MAX(x."notes") AS notes
        FROM jsonb_to_recordset(COALESCE(p_items, '[]'::jsonb)) AS x("genericProductId" int, "quantitySold" numeric,
             "quantityReturned" numeric, "quantityDamaged" numeric, "unitPrice" numeric, "notes" text)
        GROUP BY x."genericProductId"
    ) it ON it.pid = li.pid;

    IF NOT EXISTS (SELECT 1 FROM _gdr_items) THEN
        RAISE EXCEPTION 'This delivery has no products loaded.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(COALESCE(p_items, '[]'::jsonb)) AS x("genericProductId" int)
               WHERE x."genericProductId" NOT IN (SELECT pid FROM _gdr_items)) THEN
        RAISE EXCEPTION 'The return lists a product that was not loaded on this delivery.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM _gdr_items WHERE sold < 0 OR returned < 0 OR damaged < 0 OR price < 0) THEN
        RAISE EXCEPTION 'Quantities and prices cannot be negative.' USING ERRCODE = 'P0001';
    END IF;
    SELECT string_agg(COALESCE(pname, 'Product #' || pid) || ' (' || trim(to_char(sold + returned + damaged, 'FM999999990.###'))
                      || ' of ' || trim(to_char(loaded, 'FM999999990.###')) || ')', ', ')
    INTO v_bad FROM _gdr_items WHERE abs(sold + returned + damaged - loaded) > 0.0005;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'Sold + returned + damaged must equal loaded for every product: %.', v_bad USING ERRCODE = 'P0001';
    END IF;

    SELECT COALESCE(SUM(sold), 0), COALESCE(SUM(returned), 0), COALESCE(SUM(damaged), 0), COALESCE(SUM(sold * price), 0)
    INTO v_totalsold, v_totalreturned, v_totaldamaged, v_expectedcash FROM _gdr_items;

    SELECT COALESCE(SUM(COALESCE(ex."amount", 0)), 0) INTO v_expenses
    FROM jsonb_to_recordset(COALESCE(p_expenses, '[]'::jsonb)) AS ex("amount" numeric, "isApproved" boolean)
    WHERE COALESCE(ex."isApproved", TRUE);

    v_accounted := COALESCE(p_cashcollected, 0) + COALESCE(p_momocollected, 0) + COALESCE(p_bankcollected, 0) + COALESCE(p_creditsalesamount, 0);

    INSERT INTO GenericDriverReturns (
        FarmId, GenericVehicleLoadingId, ReturnDate,
        TotalQuantitySold, TotalQuantityReturned, TotalQuantityDamaged, TotalQuantityShort,
        CashCollected, MoMoCollected, BankCollected, CreditSalesAmount,
        CashReturnedByDriver, ApprovedDeliveryExpenses,
        TotalExpectedCash, TotalAccountedFor, ShortageAmount, OverageAmount,
        SalesPostingMode, PrimaryCustomerId, Notes, CreatedBy
    ) VALUES (
        v_l.FarmId, p_loadingid, COALESCE(p_returndate, (now() AT TIME ZONE 'utc')),
        v_totalsold, v_totalreturned, v_totaldamaged, 0,
        COALESCE(p_cashcollected, 0), COALESCE(p_momocollected, 0), COALESCE(p_bankcollected, 0), COALESCE(p_creditsalesamount, 0),
        COALESCE(p_cashreturnedbydriver, 0), v_expenses,
        v_expectedcash, v_accounted, GREATEST(v_expectedcash - v_accounted, 0), GREATEST(v_accounted - v_expectedcash, 0),
        v_mode, CASE WHEN v_mode = 'Detailed' THEN NULL ELSE p_primarycustomerid END, p_notes, p_createdby
    ) RETURNING GenericDriverReturnId INTO v_id;

    INSERT INTO GenericDriverReturnItems (GenericDriverReturnId, FarmId, GenericProductId, ProductName,
        QuantityLoaded, QuantitySold, QuantityReturned, QuantityDamaged, UnitPrice, Notes)
    SELECT v_id, v_l.FarmId, pid, pname, loaded, sold, returned, damaged, price, notes FROM _gdr_items;

    IF p_customersales IS NOT NULL AND jsonb_typeof(p_customersales) = 'array' AND jsonb_array_length(p_customersales) > 0 THEN
        INSERT INTO GenericDriverReturnCustomerSales (GenericDriverReturnId, FarmId,
            GenericCustomerId, CustomerLabel, TotalAmount, CashPaid, MoMoPaid, BankPaid, CreditAmount, Notes, Items)
        SELECT v_id, v_l.FarmId,
               NULLIF(cs."genericCustomerId", 0), NULLIF(btrim(cs."customerLabel"), ''),
               CASE WHEN jsonb_array_length(fngenericdelivery_items(cs."items")) > 0
                    THEN (SELECT COALESCE(SUM(COALESCE((e->>'quantity')::numeric, 0) * COALESCE((e->>'unitPrice')::numeric, 0)), 0)
                          FROM jsonb_array_elements(fngenericdelivery_items(cs."items")) e)
                    ELSE COALESCE(cs."totalAmount", COALESCE(cs."cashPaid", 0) + COALESCE(cs."moMoPaid", 0) + COALESCE(cs."bankPaid", 0) + COALESCE(cs."creditAmount", 0)) END,
               COALESCE(cs."cashPaid", 0), COALESCE(cs."moMoPaid", 0), COALESCE(cs."bankPaid", 0), COALESCE(cs."creditAmount", 0),
               cs."notes", fngenericdelivery_items(cs."items")
        FROM jsonb_to_recordset(p_customersales) AS cs(
            "genericCustomerId" int, "customerLabel" text, "totalAmount" numeric, "cashPaid" numeric, "moMoPaid" numeric,
            "bankPaid" numeric, "creditAmount" numeric, "notes" text, "items" jsonb);
    END IF;

    IF p_expenses IS NOT NULL AND jsonb_typeof(p_expenses) = 'array' AND jsonb_array_length(p_expenses) > 0 THEN
        INSERT INTO GenericDeliveryExpenses (FarmId, GenericDriverReturnId, GenericVehicleLoadingId,
            ExpenseCategory, Amount, Description, IsApproved, Notes, CreatedBy)
        SELECT v_l.FarmId, v_id, p_loadingid, COALESCE(NULLIF(ex."expenseCategory", ''), 'Other'), COALESCE(ex."amount", 0),
               ex."description", COALESCE(ex."isApproved", TRUE), ex."notes", p_createdby
        FROM jsonb_to_recordset(p_expenses) AS ex("expenseCategory" text, "amount" numeric, "description" text, "isApproved" boolean, "notes" text)
        WHERE COALESCE(ex."amount", 0) > 0;
    END IF;

    RETURN v_id;
END $$;

-- -------------------------------------------------- approve & reconcile ------
CREATE OR REPLACE FUNCTION spgenericdriverreturn_approvereconcile(
    p_farmid TEXT, p_id INT, p_approvedby TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_return RECORD;
    v_loading RECORD;
    v_farm TEXT;
    v_now TIMESTAMP := (now() AT TIME ZONE 'utc');
    v_deliverytype VARCHAR;
    v_mode VARCHAR;
    v_bad TEXT;
    v_primary INT;
    v_creditcust INT;
    v_saleid INT;
    v_paid NUMERIC;
    v_items JSONB;
    v_cat INT;
    v_cs RECORD;
    v_ex RECORD;
    v_da RECORD;
BEGIN
    SELECT * INTO v_return FROM GenericDriverReturns WHERE GenericDriverReturnId = p_id AND lower(FarmId) = lower(p_farmid) FOR UPDATE;
    IF v_return IS NULL THEN RAISE EXCEPTION 'Driver return not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_return.Status = 'Approved' THEN RETURN; END IF;   -- already reconciled (idempotent)
    IF v_return.Status <> 'Draft' THEN RAISE EXCEPTION 'Only a Draft return can be approved (this one is %).', v_return.Status USING ERRCODE = 'P0001'; END IF;

    SELECT * INTO v_loading FROM GenericVehicleLoadings WHERE GenericVehicleLoadingId = v_return.GenericVehicleLoadingId FOR UPDATE;
    IF v_loading IS NULL THEN RAISE EXCEPTION 'The delivery run for this return no longer exists.' USING ERRCODE = 'P0001'; END IF;
    IF v_loading.Status <> 'Loaded' THEN
        RAISE EXCEPTION 'The delivery run is % — only a Loaded run can be reconciled.', v_loading.Status USING ERRCODE = 'P0001';
    END IF;
    v_farm := v_loading.FarmId;
    v_deliverytype := COALESCE(v_loading.DeliveryType, 'DirectSales');
    v_mode := COALESCE(v_return.SalesPostingMode, 'OneCustomer');

    -- ===================== VALIDATION =====================
    SELECT string_agg(COALESCE(i.ProductName, 'Product #' || i.GenericProductId), ', ') INTO v_bad
    FROM GenericDriverReturnItems i
    WHERE i.GenericDriverReturnId = p_id
      AND abs(i.QuantitySold + i.QuantityReturned + i.QuantityDamaged - i.QuantityLoaded) > 0.0005;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'Sold + returned + damaged must equal loaded for: %.', v_bad USING ERRCODE = 'P0001';
    END IF;
    IF v_return.CashCollected < 0 OR v_return.MoMoCollected < 0 OR v_return.BankCollected < 0 OR v_return.CreditSalesAmount < 0 THEN
        RAISE EXCEPTION 'Money amounts cannot be negative.' USING ERRCODE = 'P0001';
    END IF;
    IF v_mode = 'Detailed' AND EXISTS (SELECT 1 FROM GenericDriverReturnCustomerSales WHERE GenericDriverReturnId = p_id) THEN
        IF abs((SELECT COALESCE(SUM(CashPaid + MoMoPaid + BankPaid + CreditAmount), 0) FROM GenericDriverReturnCustomerSales WHERE GenericDriverReturnId = p_id)
               - (v_return.CashCollected + v_return.MoMoCollected + v_return.BankCollected + v_return.CreditSalesAmount)) > 0.01 THEN
            RAISE EXCEPTION 'The customer breakdown does not add up to the money collected. Fix the breakdown or post as a summary.' USING ERRCODE = 'P0001';
        END IF;
    END IF;

    -- ===================== POSTING TARGETS =====================
    IF v_mode = 'OneCustomer' THEN
        v_primary := v_return.PrimaryCustomerId;
        IF v_primary IS NULL THEN
            RAISE EXCEPTION 'Pick the customer for "Post all sales to one customer" first.' USING ERRCODE = 'P0001';
        END IF;
    ELSIF v_mode = 'Summary' THEN
        v_primary := COALESCE(v_return.PrimaryCustomerId, fngenericcustomer_ensuredefault(v_farm, 'GeneralDelivery'));
    END IF;

    -- ===================== INVENTORY =====================
    -- Unsold goods go back into stock with the LOADING's reference, so the
    -- costing engine restores the exact layers the load took out. Damaged
    -- goods do not come back (they are a delivery loss).
    INSERT INTO GenericStockMovements (FarmId, GenericProductId, MovementDate, MovementType, Quantity, UnitCost, ReferenceType, ReferenceId, Reason, CreatedBy, ApprovedBy, ApprovedAt)
    SELECT v_farm, i.GenericProductId, v_return.ReturnDate, 'ReturnIn', i.QuantityReturned, i.UnitPrice,
           'VehicleLoading', v_loading.GenericVehicleLoadingId,
           'Driver return #' || p_id || ' — returned from delivery #' || v_loading.GenericVehicleLoadingId,
           p_approvedby, p_approvedby, v_now
    FROM GenericDriverReturnItems i
    JOIN GenericProducts p ON p.GenericProductId = i.GenericProductId AND lower(p.FarmId) = lower(v_farm)
    WHERE i.GenericDriverReturnId = p_id AND i.QuantityReturned > 0 AND p.TrackInventory = TRUE;

    UPDATE GenericProducts p SET CurrentStock = p.CurrentStock + x.qty, UpdatedAt = v_now
    FROM (SELECT i.GenericProductId, SUM(i.QuantityReturned) AS qty FROM GenericDriverReturnItems i
          WHERE i.GenericDriverReturnId = p_id GROUP BY i.GenericProductId HAVING SUM(i.QuantityReturned) > 0) x
    WHERE x.GenericProductId = p.GenericProductId AND p.TrackInventory = TRUE AND lower(p.FarmId) = lower(v_farm);

    -- ===================== CUSTOMER ORDERS (644/652) =====================
    IF v_deliverytype IN ('CustomerOrder', 'Mixed') THEN
        FOR v_da IN
            SELECT da.* FROM GenericDeliveryAssignments da
            WHERE da.GenericVehicleLoadingId = v_loading.GenericVehicleLoadingId
              AND da.AssignmentStatus IN ('Assigned', 'Loaded', 'OutForDelivery')
              AND da.GeneratedSaleId IS NULL
        LOOP
            UPDATE GenericDeliveryAssignmentItems dai
            SET DeliveredQuantity = dai.AssignedQuantity, LoadedQuantity = dai.AssignedQuantity
            WHERE dai.GenericDeliveryAssignmentId = v_da.GenericDeliveryAssignmentId AND dai.DeliveredQuantity = 0;

            DECLARE v_delivered_total DECIMAL; v_order RECORD; v_advance DECIMAL;
            BEGIN
                SELECT COALESCE(SUM(dai.DeliveredQuantity * dai.UnitPrice), 0) INTO v_delivered_total
                FROM GenericDeliveryAssignmentItems dai WHERE dai.GenericDeliveryAssignmentId = v_da.GenericDeliveryAssignmentId;

                UPDATE GenericDeliveryAssignments SET AssignmentStatus = 'Delivered', DeliveryOutcome = 'Full',
                    ActualDeliveredValue = v_delivered_total, ActualDeliveryDate = v_now, FulfilledBy = p_approvedby, FulfilledAt = v_now
                WHERE GenericDeliveryAssignmentId = v_da.GenericDeliveryAssignmentId;

                UPDATE GenericCustomerOrderItems oi SET FulfilledQuantity = FulfilledQuantity + dai.DeliveredQuantity
                FROM GenericDeliveryAssignmentItems dai
                WHERE dai.GenericDeliveryAssignmentId = v_da.GenericDeliveryAssignmentId
                  AND oi.GenericCustomerOrderId = v_da.GenericCustomerOrderId
                  AND oi.GenericProductId = dai.GenericProductId AND dai.DeliveredQuantity > 0;

                SELECT * INTO v_order FROM GenericCustomerOrders WHERE GenericCustomerOrderId = v_da.GenericCustomerOrderId;
                v_advance := LEAST(COALESCE(v_order.AdvancePaymentReceived, 0), v_delivered_total);
                IF v_delivered_total > 0 THEN
                    INSERT INTO GenericSales (FarmId, SaleDate, GenericCustomerId, SalesType, SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount, AmountPaid, Balance, PaymentStatus, PaymentMethod, GenericCashAccountId, Status, Notes, CreatedBy, ApprovedBy, ApprovedAt, CreatedAt)
                    VALUES (v_farm, v_return.ReturnDate, v_order.GenericCustomerId, 'DeliverySale',
                        v_delivered_total, 0, 0, v_delivered_total, v_advance, GREATEST(v_delivered_total - v_advance, 0),
                        CASE WHEN v_delivered_total <= v_advance THEN 'Paid' ELSE 'Partial' END,
                        'Cash', fngenericdelivery_cashaccount(v_farm, 'Cash'), 'Approved',
                        'Order delivery — Order #' || v_da.GenericCustomerOrderId || ' DR#' || p_id,
                        p_approvedby, p_approvedby, v_now, v_now)
                    RETURNING GenericSaleId INTO v_saleid;
                    UPDATE GenericDeliveryAssignments SET GeneratedSaleId = v_saleid WHERE GenericDeliveryAssignmentId = v_da.GenericDeliveryAssignmentId;
                END IF;

                UPDATE GenericCustomerOrders o SET
                    OrderStatus = x.st, FulfillmentStatus = x.st,
                    FulfilledAt = CASE WHEN x.st = 'Fulfilled' THEN v_now ELSE o.FulfilledAt END,
                    UpdatedAt = v_now
                FROM (SELECT CASE WHEN COALESCE(SUM(oi.FulfilledQuantity), 0) >= COALESCE(SUM(oi.OrderedQuantity - oi.CancelledQuantity), 0)
                                  THEN 'Fulfilled' ELSE 'PartiallyFulfilled' END AS st
                      FROM GenericCustomerOrderItems oi WHERE oi.GenericCustomerOrderId = v_da.GenericCustomerOrderId) x
                WHERE o.GenericCustomerOrderId = v_da.GenericCustomerOrderId;
            END;
        END LOOP;
    END IF;

    -- ===================== DIRECT SALES =====================
    IF v_deliverytype IN ('DirectSales', 'Mixed') THEN
        IF v_mode = 'Detailed' AND EXISTS (SELECT 1 FROM GenericDriverReturnCustomerSales WHERE GenericDriverReturnId = p_id) THEN
            FOR v_cs IN SELECT * FROM GenericDriverReturnCustomerSales WHERE GenericDriverReturnId = p_id ORDER BY GenericDriverReturnCustomerSaleId LOOP
                v_paid := v_cs.CashPaid + v_cs.MoMoPaid + v_cs.BankPaid;
                -- credit with no named customer lands on the General Credit Customer
                v_creditcust := CASE WHEN v_cs.GenericCustomerId IS NOT NULL THEN v_cs.GenericCustomerId
                                     WHEN v_cs.TotalAmount - v_paid > 0.004 OR v_cs.CreditAmount > 0 THEN fngenericcustomer_ensuredefault(v_farm, 'GeneralCredit')
                                     END;
                v_saleid := fngenericdelivery_postsale(v_farm, p_id, v_creditcust, v_return.ReturnDate,
                    CASE WHEN v_cs.TotalAmount > 0 THEN v_cs.TotalAmount ELSE v_paid + v_cs.CreditAmount END,
                    v_cs.CashPaid, v_cs.MoMoPaid, v_cs.BankPaid, fngenericdelivery_items(v_cs.Items),
                    'Delivery sale — return #' || p_id || ', delivery #' || v_loading.GenericVehicleLoadingId
                        || COALESCE(' — ' || v_cs.CustomerLabel, ''),
                    p_approvedby);
                UPDATE GenericDriverReturnCustomerSales SET GeneratedSaleId = v_saleid
                WHERE GenericDriverReturnCustomerSaleId = v_cs.GenericDriverReturnCustomerSaleId;
            END LOOP;
        ELSE
            IF v_mode = 'Detailed' THEN   -- Detailed with no rows: post it as a summary
                v_primary := COALESCE(v_return.PrimaryCustomerId, fngenericcustomer_ensuredefault(v_farm, 'GeneralDelivery'));
            END IF;
            SELECT COALESCE(jsonb_agg(jsonb_build_object('genericProductId', i.GenericProductId, 'quantity', i.QuantitySold, 'unitPrice', i.UnitPrice)), '[]'::jsonb)
            INTO v_items FROM GenericDriverReturnItems i WHERE i.GenericDriverReturnId = p_id AND i.QuantitySold > 0;
            v_paid := v_return.CashCollected + v_return.MoMoCollected + v_return.BankCollected;

            IF v_mode <> 'OneCustomer' AND v_return.CreditSalesAmount > 0
               AND v_primary = fngenericcustomer_ensuredefault(v_farm, 'GeneralDelivery') THEN
                -- Summary with credit: paid part on the General Delivery customer,
                -- the credit on the General Credit customer (Water 083).
                v_creditcust := fngenericcustomer_ensuredefault(v_farm, 'GeneralCredit');
                PERFORM fngenericdelivery_postsale(v_farm, p_id, v_primary, v_return.ReturnDate, v_paid,
                    v_return.CashCollected, v_return.MoMoCollected, v_return.BankCollected, v_items,
                    'Delivery sale (summary) — return #' || p_id || ', delivery #' || v_loading.GenericVehicleLoadingId, p_approvedby);
                PERFORM fngenericdelivery_postsale(v_farm, p_id, v_creditcust, v_return.ReturnDate, v_return.CreditSalesAmount,
                    0, 0, 0, '[]'::jsonb,
                    'Delivery credit (summary) — return #' || p_id || ', delivery #' || v_loading.GenericVehicleLoadingId, p_approvedby);
            ELSE
                PERFORM fngenericdelivery_postsale(v_farm, p_id, v_primary, v_return.ReturnDate, v_paid + v_return.CreditSalesAmount,
                    v_return.CashCollected, v_return.MoMoCollected, v_return.BankCollected, v_items,
                    CASE WHEN v_mode = 'OneCustomer' THEN 'Delivery sale' ELSE 'Delivery sale (summary)' END
                        || ' — return #' || p_id || ', delivery #' || v_loading.GenericVehicleLoadingId, p_approvedby);
            END IF;
        END IF;
    END IF;

    -- ===================== DELIVERY EXPENSES =====================
    IF EXISTS (SELECT 1 FROM GenericDeliveryExpenses WHERE GenericDriverReturnId = p_id AND IsApproved AND Amount > 0) THEN
        v_cat := spgenericexpensecategory_ensurenamed(v_farm, 'Delivery Expenses',
                    'Automatic: fuel, tolls, loading boys and other costs of delivery runs.');
        FOR v_ex IN SELECT * FROM GenericDeliveryExpenses WHERE GenericDriverReturnId = p_id AND IsApproved AND Amount > 0 ORDER BY GenericDeliveryExpenseId LOOP
            INSERT INTO GenericExpenses (FarmId, ExpenseDate, GenericExpenseCategoryId, Amount, AmountPaid, Balance, Description,
                                         PaymentMethod, PaymentStatus, Status, SourceType, SourceId, Notes,
                                         CreatedBy, ApprovedBy, ApprovedAt, CreatedAt, UpdatedAt)
            VALUES (v_farm, v_return.ReturnDate, v_cat, v_ex.Amount, v_ex.Amount, 0,
                    regexp_replace(v_ex.ExpenseCategory, '([a-z])([A-Z])', '\1 \2', 'g') || ' — delivery #' || v_loading.GenericVehicleLoadingId
                        || COALESCE(' (' || v_loading.DriverName || ')', '') || COALESCE(': ' || NULLIF(btrim(v_ex.Description), ''), ''),
                    'Cash', 'Paid', 'Approved', 'DriverReturn', p_id,
                    'Paid from the driver''s float on delivery return #' || p_id || '.',
                    p_approvedby, p_approvedby, v_now, v_now, v_now);
        END LOOP;
    END IF;

    -- ===================== SHORTAGE =====================
    IF v_return.ShortageAmount > 0 THEN
        INSERT INTO GenericDriverShortages (FarmId, GenericDriverId, GenericVehicleLoadingId, GenericDriverReturnId,
            ShortageDate, ExpectedAmount, ActualAmount, ShortageAmount, Notes, CreatedBy)
        VALUES (v_farm, v_loading.GenericDriverId, v_loading.GenericVehicleLoadingId, p_id,
            v_return.ReturnDate::date, v_return.TotalExpectedCash, v_return.TotalAccountedFor, v_return.ShortageAmount,
            'Auto-created from driver return #' || p_id, p_approvedby);
    END IF;

    -- ===================== STATUS =====================
    UPDATE GenericDriverReturns SET Status = 'Approved', ApprovedBy = p_approvedby, ApprovedAt = v_now,
        CancelledBy = NULL, CancelledAt = NULL
    WHERE GenericDriverReturnId = p_id;
    UPDATE GenericVehicleLoadings SET Status = 'Reconciled' WHERE GenericVehicleLoadingId = v_loading.GenericVehicleLoadingId;
END $$;

-- ------------------------------------------------------------- reverse -------
DROP FUNCTION IF EXISTS spgenericdriverreturn_reverse(text, integer, text);
CREATE OR REPLACE FUNCTION spgenericdriverreturn_reverse(p_farmid TEXT, p_id INT, p_reversedby TEXT, p_reason TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_return RECORD;
    v_loading RECORD;
    v_farm TEXT;
    v_now TIMESTAMP := (now() AT TIME ZONE 'utc');
    v_reason TEXT := COALESCE(NULLIF(btrim(p_reason), ''), 'No reason given');
    v_reftype TEXT;
    v_refid INT;
    v_bad TEXT;
    v_sale RECORD;
    v_handling JSONB;
BEGIN
    SELECT * INTO v_return FROM GenericDriverReturns WHERE GenericDriverReturnId = p_id AND lower(FarmId) = lower(p_farmid) FOR UPDATE;
    IF v_return IS NULL THEN RAISE EXCEPTION 'Return not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_return.Status <> 'Approved' THEN RAISE EXCEPTION 'Only an approved return can be reversed.' USING ERRCODE = 'P0001'; END IF;
    SELECT * INTO v_loading FROM GenericVehicleLoadings WHERE GenericVehicleLoadingId = v_return.GenericVehicleLoadingId FOR UPDATE;
    v_farm := v_loading.FarmId;

    IF EXISTS (SELECT 1 FROM GenericDeliveryAssignments da
               WHERE da.GenericVehicleLoadingId = v_loading.GenericVehicleLoadingId AND da.GeneratedSaleId IS NOT NULL) THEN
        RAISE EXCEPTION 'This run delivered customer orders. Reversing order deliveries is not supported — correct the orders from Customer Orders.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM GenericDriverShortages s WHERE s.GenericDriverReturnId = p_id AND s.Status = 'Deducted') THEN
        RAISE EXCEPTION 'The shortage on this return was already deducted from the driver''s pay. Undo that first.' USING ERRCODE = 'P0001';
    END IF;

    -- 1. every sale this return posted (by link, or how 637-652 named them)
    FOR v_sale IN
        SELECT DISTINCT s.genericsaleid FROM genericsales s
        WHERE lower(s.farmid) = lower(v_farm) AND s.status = 'Approved' AND s.salereversalid IS NULL
          AND (s.genericdriverreturnid = p_id
               OR s.genericsaleid IN (SELECT cs.GeneratedSaleId FROM GenericDriverReturnCustomerSales cs WHERE cs.GenericDriverReturnId = p_id)
               OR (s.genericdriverreturnid IS NULL AND s.salestype = 'DeliverySale' AND s.notes = 'Delivery sale (summary) — DR#' || p_id))
        ORDER BY s.genericsaleid
    LOOP
        SELECT COALESCE(jsonb_object_agg(x->>'key', 'ReversePayment'), '{}'::jsonb) INTO v_handling
        FROM jsonb_array_elements(fngenericsale_reversalstate(v_farm, v_sale.genericsaleid)->'payments') x;
        PERFORM spgenericsale_reverse(v_farm, v_sale.genericsaleid, 'Other',
            'Delivery return #' || p_id || ' reversed: ' || v_reason, v_handling, NULL, NULL, p_reversedby);
    END LOOP;

    -- 2. its delivery expenses
    UPDATE GenericExpenses SET Status = 'Cancelled', IsDeleted = TRUE, UpdatedAt = v_now,
        Notes = COALESCE(Notes, '') || ' [delivery return #' || p_id || ' reversed: ' || v_reason || ']'
    WHERE lower(FarmId) = lower(v_farm) AND SourceType = 'DriverReturn' AND SourceId = p_id AND Status = 'Approved'
      AND COALESCE(IsDeleted, FALSE) = FALSE;

    -- 3. its shortage
    DELETE FROM GenericDriverShortages WHERE GenericDriverReturnId = p_id AND Status <> 'Deducted';

    -- 4. the returned stock goes back on the vehicle (same reference as it came in)
    IF EXISTS (SELECT 1 FROM GenericStockMovements m WHERE m.ReferenceType = 'DriverReturn' AND m.ReferenceId = p_id AND lower(m.FarmId) = lower(v_farm)) THEN
        v_reftype := 'DriverReturn'; v_refid := p_id;                         -- approved under 637-652
    ELSE
        v_reftype := 'VehicleLoading'; v_refid := v_loading.GenericVehicleLoadingId;
    END IF;
    SELECT string_agg(p.ProductName, ', ') INTO v_bad
    FROM (SELECT i.GenericProductId, SUM(i.QuantityReturned) AS qty FROM GenericDriverReturnItems i
          WHERE i.GenericDriverReturnId = p_id GROUP BY i.GenericProductId HAVING SUM(i.QuantityReturned) > 0) x
    JOIN GenericProducts p ON p.GenericProductId = x.GenericProductId AND lower(p.FarmId) = lower(v_farm)
    WHERE p.TrackInventory = TRUE AND p.CurrentStock < x.qty;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'The returned stock of % has since been used or sold, so this return cannot be reversed.', v_bad USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO GenericStockMovements (FarmId, GenericProductId, MovementDate, MovementType, Quantity, UnitCost, ReferenceType, ReferenceId, Reason, CreatedBy, ApprovedBy, ApprovedAt)
    SELECT v_farm, i.GenericProductId, v_now, 'TransferOut', -i.QuantityReturned, i.UnitPrice,
           v_reftype, v_refid, 'Driver return #' || p_id || ' reversed — returned stock back on delivery #' || v_loading.GenericVehicleLoadingId,
           p_reversedby, p_reversedby, v_now
    FROM GenericDriverReturnItems i
    JOIN GenericProducts p ON p.GenericProductId = i.GenericProductId AND lower(p.FarmId) = lower(v_farm)
    WHERE i.GenericDriverReturnId = p_id AND i.QuantityReturned > 0 AND p.TrackInventory = TRUE;

    UPDATE GenericProducts p SET CurrentStock = p.CurrentStock - x.qty, UpdatedAt = v_now
    FROM (SELECT i.GenericProductId, SUM(i.QuantityReturned) AS qty FROM GenericDriverReturnItems i
          WHERE i.GenericDriverReturnId = p_id GROUP BY i.GenericProductId HAVING SUM(i.QuantityReturned) > 0) x
    WHERE x.GenericProductId = p.GenericProductId AND p.TrackInventory = TRUE AND lower(p.FarmId) = lower(v_farm);

    -- 5. statuses
    UPDATE GenericDriverReturnCustomerSales SET GeneratedSaleId = NULL WHERE GenericDriverReturnId = p_id;
    UPDATE GenericDriverReturns SET Status = 'Draft', ApprovedBy = NULL, ApprovedAt = NULL,
        Notes = left(concat_ws(E'\n', NULLIF(Notes, ''),
                     'Reversed by ' || COALESCE(p_reversedby, 'unknown') || ' on ' || to_char(v_now, 'YYYY-MM-DD HH24:MI') || '. Reason: ' || v_reason), 1000)
    WHERE GenericDriverReturnId = p_id;
    UPDATE GenericVehicleLoadings SET Status = 'Loaded' WHERE GenericVehicleLoadingId = v_loading.GenericVehicleLoadingId;
END $$;

-- Delete: Draft or Cancelled (an edited Draft is replaced by its new copy).
CREATE OR REPLACE FUNCTION spgenericdriverreturn_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM GenericDriverReturns WHERE GenericDriverReturnId = p_id AND lower(FarmId) = lower(p_farmid)
                   AND Status IN ('Draft', 'Cancelled')) THEN
        RAISE EXCEPTION 'Only Draft or Cancelled returns can be deleted.' USING ERRCODE = 'P0001';
    END IF;
    DELETE FROM GenericDriverShortages WHERE GenericDriverReturnId = p_id;
    DELETE FROM GenericDeliveryExpenses WHERE GenericDriverReturnId = p_id;
    DELETE FROM GenericDriverReturnCustomerSales WHERE GenericDriverReturnId = p_id;
    DELETE FROM GenericDriverReturnItems WHERE GenericDriverReturnId = p_id;
    DELETE FROM GenericDriverReturns WHERE GenericDriverReturnId = p_id AND lower(FarmId) = lower(p_farmid);
END $$;

-- Uncancel: refused if the run already has another open return or is closed.
CREATE OR REPLACE FUNCTION spgenericdriverreturn_uncancel(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_r RECORD; v_lstatus TEXT;
BEGIN
    SELECT * INTO v_r FROM GenericDriverReturns WHERE GenericDriverReturnId = p_id AND lower(FarmId) = lower(p_farmid) FOR UPDATE;
    IF v_r IS NULL OR v_r.Status <> 'Cancelled' THEN
        RAISE EXCEPTION 'Only Cancelled returns can be uncancelled.' USING ERRCODE = 'P0001';
    END IF;
    SELECT l.Status INTO v_lstatus FROM GenericVehicleLoadings l WHERE l.GenericVehicleLoadingId = v_r.GenericVehicleLoadingId;
    IF v_lstatus <> 'Loaded' THEN
        RAISE EXCEPTION 'The delivery run is % — a return can only be reopened while the run is Loaded.', v_lstatus USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM GenericDriverReturns r WHERE r.GenericVehicleLoadingId = v_r.GenericVehicleLoadingId
               AND r.Status IN ('Draft', 'Approved') AND r.GenericDriverReturnId <> p_id) THEN
        RAISE EXCEPTION 'This delivery already has another open return.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE GenericDriverReturns SET Status = 'Draft', CancelledBy = NULL, CancelledAt = NULL WHERE GenericDriverReturnId = p_id;
END $$;

-- ======================================================= TRANSACTION IMPACT ===
-- Generic gains the 'driver-return' type. The 659 functions are kept as
-- *_base659 and wrapped, so nothing else in them changes.
DO $$
BEGIN
    IF to_regprocedure('public.fnti_generic_types_base659()') IS NULL THEN
        ALTER FUNCTION public.fnti_generic_types() RENAME TO fnti_generic_types_base659;
    END IF;
    IF to_regprocedure('public.fnti_generic_impact_base659(text, text, text, date)') IS NULL THEN
        ALTER FUNCTION public.fnti_generic_impact(text, text, text, date) RENAME TO fnti_generic_impact_base659;
    END IF;
    IF to_regprocedure('public.fnti_generic_search_base659(text, text, text[], date, date, text, integer, integer)') IS NULL THEN
        ALTER FUNCTION public.fnti_generic_search(text, text, text[], date, date, text, integer, integer) RENAME TO fnti_generic_search_base659;
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fnti_generic_types()
RETURNS TABLE(type text, label text, resource text, section text)
LANGUAGE sql IMMUTABLE AS $function$
    SELECT * FROM public.fnti_generic_types_base659()
    UNION ALL
    VALUES ('driver-return'::text, 'Delivery return'::text, 'deliveries'::text, 'Delivery'::text);
$function$;

CREATE OR REPLACE FUNCTION public.fnti_generic_impact(p_farmid text, p_type text, p_id text, p_asof date DEFAULT NULL)
RETURNS SETOF public.ti_effect
LANGUAGE plpgsql STABLE AS $function$
DECLARE
    v_id   int;
    r      record;
    x      record;
    v_d    date;
    v_d2   date;
    v_keys text[];
BEGIN
    IF p_type IS DISTINCT FROM 'driver-return' THEN
        RETURN QUERY SELECT * FROM public.fnti_generic_impact_base659(p_farmid, p_type, p_id, p_asof);
        RETURN;
    END IF;
    BEGIN v_id := p_id::int; EXCEPTION WHEN others THEN RETURN; END;

    SELECT d.*, l.drivername AS drv, l.vehiclename AS veh INTO r
    FROM genericdriverreturns d JOIN genericvehicleloadings l ON l.genericvehicleloadingid = d.genericvehicleloadingid
    WHERE d.genericdriverreturnid = v_id AND lower(d.farmid) = lower(p_farmid);
    IF NOT FOUND THEN RETURN; END IF;
    v_d  := r.returndate::date;
    v_d2 := GREATEST(v_d, COALESCE(r.approvedat::date, v_d));

    RETURN NEXT public.fnti_effect('header', 'administrative', 'driver-return', 'Delivery return #' || v_id,
        COALESCE(r.cashcollected, 0) + COALESCE(r.momocollected, 0) + COALESCE(r.bankcollected, 0) + COALESCE(r.creditsalesamount, 0),
        NULL, NULL, 'none', r.returndate, 'driver-return', v_id::text, 'Return #' || v_id, 'self', 'verified', NULL, NULL,
        'Delivery #' || r.genericvehicleloadingid || COALESCE(' · ' || r.veh, ''), r.drv, r.status, r.createdby);

    RETURN NEXT public.fnti_effect('direct', 'operational', 'delivered_sold', 'Units sold', NULL, r.totalquantitysold, 'units', 'none', r.returndate, p_seq => 60);
    IF COALESCE(r.totalquantityreturned, 0) > 0 THEN
        RETURN NEXT public.fnti_effect(CASE WHEN r.status = 'Approved' THEN 'direct' ELSE 'projected' END, 'inventory', 'inventory_qty',
            'Returned to stock', NULL, r.totalquantityreturned, 'units', 'increase', r.returndate,
            p_verification => CASE WHEN r.status = 'Approved' THEN 'verified' ELSE 'projected' END, p_seq => 50,
            p_detail => 'Unsold goods back from the vehicle (the vehicle''s stock was already counted out at loading).');
    END IF;
    IF COALESCE(r.totalquantitydamaged, 0) > 0 THEN
        RETURN NEXT public.fnti_effect('direct', 'operational', 'delivery_loss', 'Damaged', NULL, r.totalquantitydamaged, 'units', 'decrease', r.returndate, p_seq => 61);
    END IF;
    IF COALESCE(r.shortageamount, 0) > 0 THEN
        RETURN NEXT public.fnti_effect('direct', 'operational', 'driver_shortage', 'Driver shortage', r.shortageamount, NULL, NULL,
            'increase', r.returndate, p_seq => 62, p_detail => 'Money the driver did not account for.');
    END IF;
    IF COALESCE(r.overageamount, 0) > 0 THEN
        RETURN NEXT public.fnti_effect('direct', 'operational', 'driver_overage', 'Driver overage', r.overageamount, NULL, NULL, 'increase', r.returndate, p_seq => 63);
    END IF;

    IF r.status = 'Approved' THEN
        SELECT array_agg(k) INTO v_keys FROM (
            SELECT 'SaleRevenue:' || s.genericsaleid AS k FROM genericsales s
            WHERE lower(s.farmid) = lower(p_farmid) AND s.genericdriverreturnid = v_id AND s.status = 'Approved'
            UNION ALL
            SELECT 'Receipt:' || p.genericcustomerpaymentid FROM genericcustomerpayments p
            JOIN genericsales s ON s.genericsaleid = p.linkedsaleid
            WHERE lower(s.farmid) = lower(p_farmid) AND s.genericdriverreturnid = v_id AND s.status = 'Approved' AND p.status = 'Approved'
            UNION ALL
            SELECT 'Expense:' || e.genericexpenseid FROM genericexpenses e
            WHERE lower(e.farmid) = lower(p_farmid) AND e.sourcetype = 'DriverReturn' AND e.sourceid = v_id
              AND e.status = 'Approved' AND COALESCE(e.isdeleted, FALSE) = FALSE
        ) k;
        IF v_keys IS NOT NULL THEN
            RETURN QUERY SELECT * FROM public.fnti_generic_fa(p_farmid, LEAST(v_d, v_d2), v_d2, v_keys);
        END IF;
        FOR x IN SELECT s.genericsaleid, s.totalamount, s.saledate FROM genericsales s
                 WHERE lower(s.farmid) = lower(p_farmid) AND s.genericdriverreturnid = v_id
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'posted_as', 'Sale #' || x.genericsaleid, x.totalamount, NULL, NULL,
                'none', x.saledate, 'sale', x.genericsaleid::text, 'Sale #' || x.genericsaleid, 'posting', 'verified', p_seq => 190,
                p_detail => 'Customer sale created when this return was approved. Its revenue is the return''s collections above, not extra income.');
        END LOOP;
    ELSE
        RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', COALESCE(r.status, 'Draft'),
            p_verification => CASE WHEN r.status = 'Cancelled' THEN 'no_direct' ELSE 'projected' END, p_seq => 900,
            p_detail => CASE WHEN r.status = 'Cancelled' THEN 'Cancelled: no sales, payments or stock are posted for it.'
                             ELSE 'Not approved yet: its sales, payments, returned stock and expenses are posted on approval.' END);
    END IF;
    RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
    RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat::timestamp, p_actor => r.createdby, p_seq => 400);
    IF r.approvedat IS NOT NULL THEN
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.approvedby, p_date => r.approvedat::timestamp, p_actor => r.approvedby, p_seq => 401);
    END IF;
    RETURN;
END $function$;

CREATE OR REPLACE FUNCTION public.fnti_generic_search(p_farmid text, p_q text, p_types text[], p_from date, p_to date,
                                                      p_status text, p_limit int, p_offset int)
RETURNS TABLE(type text, id text, reference text, businessdate timestamp, description text, party text, amount numeric,
              status text, totalcount bigint)
LANGUAGE sql STABLE AS $function$
    WITH base AS (
        SELECT b.type, b.id, b.reference, b.businessdate, b.description, b.party, b.amount, b.status
        FROM public.fnti_generic_search_base659(p_farmid, p_q, p_types, p_from, p_to, p_status, 2147483647, 0) b
    ), dr AS (
        SELECT 'driver-return'::text AS type, d.genericdriverreturnid::text AS id, ('Delivery return #' || d.genericdriverreturnid)::text AS reference,
               d.returndate AS businessdate, ('Delivery #' || d.genericvehicleloadingid || COALESCE(' · ' || l.vehiclename, ''))::text AS description,
               l.drivername::text AS party,
               (d.cashcollected + d.momocollected + d.bankcollected + d.creditsalesamount)::numeric AS amount, d.status::text AS status
        FROM genericdriverreturns d JOIN genericvehicleloadings l ON l.genericvehicleloadingid = d.genericvehicleloadingid
        WHERE lower(d.farmid) = lower(p_farmid) AND 'driver-return' = ANY(p_types)
          AND (p_from IS NULL OR d.returndate::date >= p_from) AND (p_to IS NULL OR d.returndate::date <= p_to)
          AND (p_status IS NULL OR d.status = p_status)
          AND (NULLIF(btrim(COALESCE(p_q, '')), '') IS NULL
               OR ('Delivery return #' || d.genericdriverreturnid || ' ' || COALESCE(l.drivername, '') || ' ' || COALESCE(l.vehiclename, '')
                   || ' ' || COALESCE(l.routename, '')) ILIKE '%' || btrim(p_q) || '%')
    ), allrows AS (
        SELECT * FROM base UNION ALL SELECT * FROM dr
    )
    SELECT a.type, a.id, a.reference, a.businessdate, a.description, a.party, a.amount, a.status, COUNT(*) OVER () AS totalcount
    FROM allrows a
    ORDER BY a.businessdate DESC NULLS LAST, a.type, a.id
    LIMIT COALESCE(p_limit, 50) OFFSET COALESCE(p_offset, 0);
$function$;

COMMIT;
