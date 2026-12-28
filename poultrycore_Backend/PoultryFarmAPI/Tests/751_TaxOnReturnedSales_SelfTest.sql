-- 751 self-test. Run inside BEGIN ... ROLLBACK after migration 751.
CREATE OR REPLACE FUNCTION pg_temp.z751(f text, dt date) RETURNS numeric[] LANGUAGE sql AS $$
    SELECT ARRAY[(spgenericreport_balancesheet(f)->>'unexplained')::numeric,
                 (spgenerictax_pendingpayments(f)#>>'{summary,totalObligations}')::numeric,
                 (SELECT output_tax_charged FROM fngeneric_taxsummary(f, dt, dt)),
                 (SELECT reportable_output_tax FROM fngeneric_taxreturndata(f, dt, dt)),
                 (SELECT COALESCE(sum(tax_amount), 0) FROM fngeneric_salestaxregister(f, dt, dt)),
                 (SELECT COALESCE(sum(output_tax), 0) FROM fngeneric_taxbyproject(f, dt, dt)),
                 (SELECT total_taxable_sales FROM fngeneric_taxreturndata(f, dt, dt))] $$;
DO $t$
DECLARE f text; acc int; a jsonb; s jsonb; v int[]; k text := 'zz751-' || txid_current(); prof int; m text; i int := 0; dt date; b numeric[]; w numeric[]; z numeric[]; sid int; lid bigint; auth int; msg text; tx numeric; hasc boolean; net numeric;
BEGIN
    SELECT s2.farmid INTO f FROM genericcarsettings s2 WHERE EXISTS (SELECT 1 FROM genericcashaccounts q WHERE q.farmid = s2.farmid AND q.isactive)
       AND EXISTS (SELECT 1 FROM genericmodulesettings q WHERE q.farmid = s2.farmid) ORDER BY s2.farmid DESC LIMIT 1;
    SELECT genericcashaccountid INTO acc FROM genericcashaccounts WHERE farmid = f AND isactive ORDER BY currentbalance DESC LIMIT 1;
    dt := fncompany_businessdate(f);
    UPDATE genericcarsettings SET allowpartialpayments = true, vinstrict = false WHERE farmid = f;
    INSERT INTO genericcompanytaxsettings (farmid, taxenabled) VALUES (f, false) ON CONFLICT DO NOTHING;
    UPDATE genericmodulesettings SET enabletax = true WHERE farmid = f;
    INSERT INTO generictaxprofiles (farmid, profilename, salesapplicable, isactive) VALUES (f, 'ZZ751 VAT', true, true) RETURNING generictaxprofileid INTO prof;
    INSERT INTO generictaxprofilecomponents (farmid, generictaxprofileid, componentname, taxrate, calculationorder, calculationbasis, isactive) VALUES (f, prof, 'VAT', 15, 1, 'Independent', true);
    UPDATE genericcompanytaxsettings SET taxenabled = true, defaultpricingmethod = 'TaxInclusive', defaultsalestaxprofileid = prof WHERE farmid = f;
    a := spgenericcar_acquire(f, jsonb_build_object('supplier', jsonb_build_object('name', 'ZZ751 Supplier'), 'amountPaid', 0, 'requestKey', k || 'a',
           'vehicles', (SELECT jsonb_agg(jsonb_build_object('vin', 'ZZ751CAR0000000' || lpad(n::text, 2, '0'), 'cost', 20000, 'stage', 'Available',
                         'model', jsonb_build_object('make', 'ZZ751', 'model', 'Tester', 'year', 2020), 'condition', 'GhanaUsed', 'acquisition', 'LocalPurchase')) FROM generate_series(1, 8) n)), 'zz751');
    SELECT array_agg((y->>'vehicleId')::int ORDER BY y->>'vin') INTO v FROM jsonb_array_elements(a->'vehicles') y;

    -- 1-4: kept as credit, refunded (tax inside), returned with tax on top, and the whole sale reversed: every figure ends where it began
    FOREACH m IN ARRAY ARRAY['credit', 'refund', 'ontop', 'reverse'] LOOP
        i := i + 1; b := pg_temp.z751(f, dt);
        s := spgenericcar_sell(f, jsonb_build_object('requestKey', k || m, 'saleDate', dt, 'amountPaid', CASE WHEN m = 'ontop' THEN 34500 ELSE 30000 END, 'paymentMethod', 'Cash', 'cashAccountId', acc,
               'buyer', jsonb_build_object('name', 'ZZ751 ' || m, 'buyerName', 'ZZ751 ' || m, 'phone', '024400075' || i, 'buyerPhone', '024400075' || i),
               'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[i], 'price', 30000, 'taxInclusive', m <> 'ontop'))), 'zz751', true);
        sid := (s->>'saleId')::int; w := pg_temp.z751(f, dt); tx := CASE WHEN m = 'ontop' THEN 4500 ELSE 3913.04 END;
        SELECT EXISTS (SELECT 1 FROM generictransactiontaxcomponents WHERE sourcetype = 'Sale' AND sourceid = sid) INTO hasc;
        IF w[1] <> b[1] OR w[2] - b[2] <> tx OR w[3] - b[3] <> tx OR w[4] - b[4] <> tx OR w[5] - b[5] <> tx OR (hasc AND w[6] - b[6] <> tx) THEN RAISE EXCEPTION 'FAIL %: the sale: % -> %', m, b, w; END IF;
        IF m = 'reverse' THEN
            PERFORM spgenericsale_reverse(f, sid, 'EnteredInError', 'test', (SELECT jsonb_object_agg(q->>'key', 'ReversePayment') FROM jsonb_array_elements(fngenericsale_reversalstate(f, sid)->'payments') q), (fngenericsale_reversalstate(f, sid))->>'fingerprint', k || 'rv', 'zz751');
        ELSE
            PERFORM spgenericcar_customerreturn(f, v[i], jsonb_build_object('reason', 'changed mind', 'handling', CASE WHEN m = 'refund' THEN 'Refund' ELSE 'Credit' END, 'cashAccountId', acc, 'condition', 'Good', 'date', dt), 'zz751');
        END IF;
        z := pg_temp.z751(f, dt);
        IF EXISTS (SELECT 1 FROM unnest(b, z) q(x, y) WHERE abs(x - y) > 0.005) THEN RAISE EXCEPTION 'FAIL %: before %, after %', m, b, z; END IF;
        SELECT generictaxledgerid INTO lid FROM generictaxledger WHERE farmid = f AND sourcetype = 'Sale' AND sourceid = sid AND entrytype = 'OutputTax';
        IF EXISTS (SELECT 1 FROM jsonb_array_elements(spgenerictax_pendingpayments(f)->'items') q WHERE (q->>'ledgerId')::bigint = lid)
           OR EXISTS (SELECT 1 FROM jsonb_array_elements(spgenerictax_getcompatibleobligations(f)) q WHERE (q->>'ledgerId')::bigint = lid) THEN RAISE EXCEPTION 'FAIL %: still asked to pay the tax', m; END IF;
        IF (SELECT count(*) FROM generictaxledger WHERE farmid = f AND sourceid = sid AND sourcetype = 'Sale' AND entrytype = 'OutputTaxReversal') <> 1 THEN RAISE EXCEPTION 'FAIL %: not one entry', m; END IF;
    END LOOP;
    -- 5 tax cannot be paid on the returned sale
    SELECT generictaxauthorityid INTO auth FROM generictaxauthorities WHERE farmid = f LIMIT 1;
    BEGIN
        PERFORM spgenerictaxpayment_record_allocated(p_farmid => f, p_paymenttype => 'Payment', p_taxauthorityid => auth, p_taxregistrationid => NULL, p_periodstart => dt, p_periodend => dt,
            p_paymentamount => 100, p_paymentdate => dt, p_paymentmethod => 'Cash', p_genericcashaccountid => acc, p_governmentreference => NULL, p_notes => NULL, p_createdby => 'zz751',
            p_allocations => jsonb_build_array(jsonb_build_object('ledgerId', lid, 'amount', 100)));
        msg := 'ALLOWED';
    EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; END;
    IF msg NOT LIKE '%exceeds remaining balance%' THEN RAISE EXCEPTION 'FAIL 5: %', msg; END IF;
    -- 6 a preview posts nothing; an untaxed return posts nothing
    s := spgenericcar_sell(f, jsonb_build_object('requestKey', k || 'n', 'saleDate', dt, 'amountPaid', 30000, 'paymentMethod', 'Cash', 'cashAccountId', acc, 'buyer', jsonb_build_object('name', 'ZZ751 N', 'phone', '0244000759'),
           'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[5], 'price', 30000, 'taxMode', 'OverrideRate', 'taxRate', 0))), 'zz751', true);
    PERFORM spgenericcar_customerreturn(f, v[5], jsonb_build_object('reason', 'changed mind', 'handling', 'Credit', 'condition', 'Good', 'date', dt), 'zz751');
    IF EXISTS (SELECT 1 FROM generictaxledger WHERE farmid = f AND sourcetype = 'Sale' AND sourceid = (s->>'saleId')::int) THEN RAISE EXCEPTION 'FAIL 6: tax entry on an untaxed sale'; END IF;
    -- 7 one of two cars returned: only that car's tax comes off
    b := pg_temp.z751(f, dt);
    s := spgenericcar_sell(f, jsonb_build_object('requestKey', k || 'p', 'saleDate', dt, 'amountPaid', 60000, 'paymentMethod', 'Cash', 'cashAccountId', acc, 'buyer', jsonb_build_object('name', 'ZZ751 P', 'phone', '0244000760'),
           'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[6], 'price', 30000, 'taxInclusive', true), jsonb_build_object('vehicleId', v[7], 'price', 30000, 'taxInclusive', true))), 'zz751', true);
    PERFORM spgenericcar_customerreturn(f, v[6], jsonb_build_object('reason', 'changed mind', 'handling', 'Credit', 'condition', 'Good', 'date', dt), 'zz751');
    z := pg_temp.z751(f, dt);
    IF abs(z[1] - b[1]) > 0.005 OR abs(z[2] - b[2] - 3913.04) > 0.02 OR abs(z[3] - b[3] - 3913.04) > 0.02 OR abs(z[4] - b[4] - 3913.04) > 0.02 OR abs(z[5] - b[5] - 3913.04) > 0.02 THEN RAISE EXCEPTION 'FAIL 7: before %, after %', b, z; END IF;
    -- 8 the tax was already paid to the tax office when the car came back: the payment stays, and counts against other tax
    b := pg_temp.z751(f, dt); net := (spgenerictax_pendingpayments(f)#>>'{summary,netOutstanding}')::numeric;
    s := spgenericcar_sell(f, jsonb_build_object('requestKey', k || 'q', 'saleDate', dt, 'amountPaid', 30000, 'paymentMethod', 'Cash', 'cashAccountId', acc, 'buyer', jsonb_build_object('name', 'ZZ751 Q', 'phone', '0244000761'),
           'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[8], 'price', 30000, 'taxInclusive', true))), 'zz751', true);
    SELECT generictaxledgerid INTO lid FROM generictaxledger WHERE farmid = f AND sourcetype = 'Sale' AND sourceid = (s->>'saleId')::int AND entrytype = 'OutputTax';
    PERFORM spgenerictaxpayment_record_allocated(p_farmid => f, p_paymenttype => 'Payment', p_taxauthorityid => auth, p_taxregistrationid => NULL, p_periodstart => dt, p_periodend => dt,
        p_paymentamount => 3913.04, p_paymentdate => dt, p_paymentmethod => 'Cash', p_genericcashaccountid => acc, p_governmentreference => NULL, p_notes => NULL, p_createdby => 'zz751',
        p_allocations => jsonb_build_array(jsonb_build_object('ledgerId', lid, 'amount', 3913.04)));
    w := pg_temp.z751(f, dt);
    PERFORM spgenericcar_customerreturn(f, v[8], jsonb_build_object('reason', 'changed mind', 'handling', 'Credit', 'condition', 'Good', 'date', dt), 'zz751');
    z := pg_temp.z751(f, dt);
    RAISE NOTICE '8: unexplained before %, paid %, returned %; net tax % -> %', b[1], w[1], z[1], net, spgenerictax_pendingpayments(f)#>>'{summary,netOutstanding}';
    IF abs(w[1] - b[1]) > 0.005 OR abs(z[1] - w[1]) > 0.005 THEN RAISE EXCEPTION 'FAIL 8: unexplained %, after paying %, after the return %', b[1], w[1], z[1]; END IF;
    IF abs((spgenerictax_pendingpayments(f)#>>'{summary,netOutstanding}')::numeric - (net - 3913.04)) > 0.02 THEN RAISE EXCEPTION 'FAIL 8: net tax'; END IF;
    RAISE NOTICE '751 self-test: ALL 8 PASSED (farm %, project tax tested %)', f, hasc;
END $t$;
