-- Test 12 cleanup: cancels/reverses the two race sales, removes the item, hides the product. Edit the ids printed by step 1.
DO $$
DECLARE f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d'; r jsonb; m jsonb;
BEGIN
  PERFORM spgenericsale_cancel(1829, f, 'race-test', 'concurrency test cleanup');
  r := fngenericsale_reversalstate(f, 1828);
  PERFORM spgenericsale_reverse(f, 1828, 'EnteredInError', 'concurrency test cleanup', NULL, r->>'fingerprint', 'zz-race-clean', 'race-test');
  m := spgenericstockmove_post(f, jsonb_build_object('productId', 2217, 'operation', 'Remove', 'quantity', 1, 'reasonCode', 'RecordingError',
        'reason', 'concurrency test cleanup', 'tracking', '[{"unitId":495}]'::jsonb), 'race-test', false);
  UPDATE genericproducts SET isactive = false, isdeleted = true WHERE genericproductid = 2217 AND farmid = f;
  UPDATE genericcustomers SET isactive = false WHERE genericcustomerid = 214 AND farmid = f;
  RAISE NOTICE 'clean: stock % sales %', (SELECT currentstock FROM genericproducts WHERE genericproductid = 2217),
     (SELECT string_agg(genericsaleid || ':' || status, ' ') FROM genericsales WHERE genericsaleid IN (1828, 1829));
END $$;
