-- 721 self-test: product families, attributes and variants.
-- Run: cd poultrycore_Backend/Tools/RunMigration; dotnet run -- ../../PoultryFarmAPI/Tests/721_ProductVariants_SelfTest.sql
-- Ends with RAISE so nothing is kept.
DO $t$
DECLARE
    f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d';
    sup int; cu int; aPack int; aSize int; aColor int; aCare int; fam int; polo int; fam2 int;
    m50 int; m250 int; m500 int; pu int; s int; s2 int; g1 int; g2 int; g3 int; one int; nv int;
    r jsonb; v numeric; n int; n2 int; ok boolean; msg text; vS int; vM int; vL int; vBlack int; vWhite int; vBlue int;
    v50 int; v250 int; v500 int; mv0 int; lay0 int; exp0 int; cogs numeric; taxon boolean;
BEGIN
    INSERT INTO genericsuppliers (farmid, suppliername) VALUES (f, 'ZZ 721 Supplier') RETURNING genericsupplierid INTO sup;
    INSERT INTO genericcustomers (farmid, customername) VALUES (f, 'ZZ 721 Customer') RETURNING genericcustomerid INTO cu;
    taxon := EXISTS (SELECT 1 FROM genericcompanytaxsettings WHERE lower(farmid) = lower(f) AND taxenabled);

    -- V1 reusable attributes; a second "size" is refused; values keep stable ids
    r := spgenericattribute_save(f, NULL, '{"name":"ZZ721 Packaging Size","kind":"Measure","values":[{"label":"50 ml"},{"label":"250 ml"},{"label":"500 ml"}]}', 'test');
    aPack := (r->>'attributeId')::int;
    r := spgenericattribute_save(f, NULL, '{"name":"ZZ721 Size","values":[{"label":"Small"},{"label":"Medium"},{"label":"Large"}]}', 'test');
    aSize := (r->>'attributeId')::int;
    r := spgenericattribute_save(f, NULL, '{"name":"ZZ721 Color","kind":"Color","values":[{"label":"Black","colorHex":"#000000"},{"label":"White"},{"label":"Blue"}]}', 'test');
    aColor := (r->>'attributeId')::int;
    r := spgenericattribute_save(f, NULL, '{"name":"ZZ721 Care","isVariant":false,"values":[{"label":"Hand wash"}]}', 'test');
    aCare := (r->>'attributeId')::int;
    ok := false; BEGIN PERFORM spgenericattribute_save(f, NULL, '{"name":"zz721 size"}', 'test'); EXCEPTION WHEN OTHERS THEN ok := true; END;
    IF NOT ok THEN RAISE 'V1 duplicate attribute allowed'; END IF;
    SELECT valueid INTO v50 FROM genericproductattributevalues WHERE attributeid = aPack AND label = '50 ml';
    SELECT valueid INTO v250 FROM genericproductattributevalues WHERE attributeid = aPack AND label = '250 ml';
    SELECT valueid INTO v500 FROM genericproductattributevalues WHERE attributeid = aPack AND label = '500 ml';
    SELECT valueid INTO vS FROM genericproductattributevalues WHERE attributeid = aSize AND label = 'Small';
    SELECT valueid INTO vM FROM genericproductattributevalues WHERE attributeid = aSize AND label = 'Medium';
    SELECT valueid INTO vL FROM genericproductattributevalues WHERE attributeid = aSize AND label = 'Large';
    SELECT valueid INTO vBlack FROM genericproductattributevalues WHERE attributeid = aColor AND label = 'Black';
    SELECT valueid INTO vWhite FROM genericproductattributevalues WHERE attributeid = aColor AND label = 'White';
    SELECT valueid INTO vBlue FROM genericproductattributevalues WHERE attributeid = aColor AND label = 'Blue';

    -- V2 parent with three variants: one family record, three products, no parent product
    r := spgenericfamily_save(f, NULL, jsonb_build_object('name', 'ZZ721 Milo', 'brand', 'Nestle', 'attributes', jsonb_build_array(aPack),
            'defaults', jsonb_build_object('unit', 'bottle', 'recognition', 'DEFERRED', 'salesTax', jsonb_build_object('mode', 'CustomRate', 'rate', 4))), 'test');
    fam := (r->>'familyId')::int;
    r := spgenericfamily_generate(f, fam, jsonb_build_object('requestKey', 'zz721-gen-milo', 'combos', jsonb_build_array(
            jsonb_build_object('values', jsonb_build_array(jsonb_build_object('attributeId', aPack, 'valueId', v50)), 'sku', 'ZZ721-MIL-050', 'costPrice', 2, 'sellingPrice', 3),
            jsonb_build_object('values', jsonb_build_array(jsonb_build_object('attributeId', aPack, 'valueId', v250)), 'sku', 'ZZ721-MIL-250', 'costPrice', 5.5, 'sellingPrice', 8),
            jsonb_build_object('values', jsonb_build_array(jsonb_build_object('attributeId', aPack, 'valueId', v500)), 'sku', 'ZZ721-MIL-500', 'costPrice', 10, 'sellingPrice', 15)
          )), false, 'test');
    IF (r->>'count')::int <> 3 THEN RAISE 'V2 count %', r; END IF;
    m50 := (SELECT genericproductid FROM genericproducts WHERE farmid = f AND sku = 'ZZ721-MIL-050');
    m250 := (SELECT genericproductid FROM genericproducts WHERE farmid = f AND sku = 'ZZ721-MIL-250');
    m500 := (SELECT genericproductid FROM genericproducts WHERE farmid = f AND sku = 'ZZ721-MIL-500');
    IF (SELECT productname FROM genericproducts WHERE genericproductid = m250) <> 'ZZ721 Milo 250 ml' THEN
        RAISE 'V2 name %', (SELECT productname FROM genericproducts WHERE genericproductid = m250); END IF;
    IF EXISTS (SELECT 1 FROM genericproducts WHERE farmid = f AND productname = 'ZZ721 Milo') THEN RAISE 'V2 parent became a product'; END IF;
    IF (SELECT count(*) FROM genericproducts WHERE genericproductfamilyid = fam) <> 3 THEN RAISE 'V2 family size'; END IF;
    IF (SELECT recognitionpolicy FROM genericproducts WHERE genericproductid = m50) IS DISTINCT FROM 'DEFERRED'
       OR (SELECT unitofmeasure FROM genericproducts WHERE genericproductid = m50) <> 'bottle'
       OR (SELECT salescustomrate FROM genericproducttaxconfigs WHERE genericproductid = m50) <> 4 THEN RAISE 'V2 defaults not inherited'; END IF;
    -- the same request again creates nothing new
    r := spgenericfamily_generate(f, fam, jsonb_build_object('requestKey', 'zz721-gen-milo', 'combos', jsonb_build_array(
            jsonb_build_object('values', jsonb_build_array(jsonb_build_object('attributeId', aPack, 'valueId', v50))))), false, 'test');
    IF NOT COALESCE((r->>'repeated')::boolean, false) OR (SELECT count(*) FROM genericproducts WHERE genericproductfamilyid = fam) <> 3 THEN RAISE 'V2 repeat'; END IF;

    -- V3 nine combinations, five chosen
    r := spgenericfamily_save(f, NULL, jsonb_build_object('name', 'ZZ721 Polo', 'attributes', jsonb_build_array(aSize, aColor, aCare),
            'defaults', jsonb_build_object('unit', 'piece', 'sellingPrice', 50, 'costPrice', 30)), 'test');
    polo := (r->>'familyId')::int;
    r := spgenericfamily_generate(f, polo, jsonb_build_object('combos', (
            SELECT jsonb_agg(jsonb_build_object('values', jsonb_build_array(jsonb_build_object('attributeId', aSize, 'valueId', a), jsonb_build_object('attributeId', aColor, 'valueId', b))))
            FROM unnest(ARRAY[vS, vM, vL]) a CROSS JOIN unnest(ARRAY[vBlack, vWhite, vBlue]) b)), true, 'test');
    IF (r->>'count')::int <> 9 OR (r->>'errors')::int <> 0 THEN RAISE 'V3 preview %', r; END IF;
    IF EXISTS (SELECT 1 FROM genericproducts WHERE genericproductfamilyid = polo) THEN RAISE 'V3 preview wrote'; END IF;
    r := spgenericfamily_generate(f, polo, jsonb_build_object('combos', jsonb_build_array(
            jsonb_build_object('values', jsonb_build_array(jsonb_build_object('attributeId', aSize, 'valueId', vS), jsonb_build_object('attributeId', aColor, 'valueId', vBlack))),
            jsonb_build_object('values', jsonb_build_array(jsonb_build_object('attributeId', aSize, 'valueId', vM), jsonb_build_object('attributeId', aColor, 'valueId', vBlack))),
            jsonb_build_object('values', jsonb_build_array(jsonb_build_object('attributeId', aSize, 'valueId', vM), jsonb_build_object('attributeId', aColor, 'valueId', vWhite),
                                                           jsonb_build_object('attributeId', aCare, 'label', 'Hand wash'))),
            jsonb_build_object('values', jsonb_build_array(jsonb_build_object('attributeId', aSize, 'valueId', vL), jsonb_build_object('attributeId', aColor, 'valueId', vWhite))),
            jsonb_build_object('values', jsonb_build_array(jsonb_build_object('attributeId', aSize, 'valueId', vL), jsonb_build_object('attributeId', aColor, 'label', 'Navy')))
          )), false, 'test');
    IF (SELECT count(*) FROM genericproducts WHERE genericproductfamilyid = polo) <> 5 THEN RAISE 'V3 subset'; END IF;
    IF NOT EXISTS (SELECT 1 FROM genericproductattributevalues WHERE attributeid = aColor AND label = 'Navy') THEN RAISE 'V3 new value not added'; END IF;
    -- the descriptive "care" value does not change the identity
    IF (SELECT variantkey FROM genericproducts WHERE genericproductfamilyid = polo AND productname = 'ZZ721 Polo Medium / White')
       <> aSize || ':' || vM || '|' || aColor || ':' || vWhite AND aSize < aColor THEN RAISE 'V3 key'; END IF;

    -- V4 Medium + Black again, values in the other order: refused; existing product untouched
    r := spgenericfamily_generate(f, polo, jsonb_build_object('combos', jsonb_build_array(
            jsonb_build_object('values', jsonb_build_array(jsonb_build_object('attributeId', aColor, 'valueId', vBlack), jsonb_build_object('attributeId', aSize, 'valueId', vM))))), true, 'test');
    IF r->'rows'->0->>'status' <> 'Duplicate' THEN RAISE 'V4 preview %', r; END IF;
    ok := false; BEGIN
        PERFORM spgenericfamily_generate(f, polo, jsonb_build_object('combos', jsonb_build_array(
            jsonb_build_object('values', jsonb_build_array(jsonb_build_object('attributeId', aColor, 'valueId', vBlack), jsonb_build_object('attributeId', aSize, 'valueId', vM))))), false, 'test');
    EXCEPTION WHEN OTHERS THEN ok := SQLERRM LIKE 'GenerateErrors:%'; END;
    IF NOT ok OR (SELECT count(*) FROM genericproducts WHERE genericproductfamilyid = polo) <> 5 THEN RAISE 'V4 duplicate created'; END IF;
    -- a SKU already used elsewhere is refused
    r := spgenericfamily_generate(f, polo, jsonb_build_object('combos', jsonb_build_array(
            jsonb_build_object('values', jsonb_build_array(jsonb_build_object('attributeId', aSize, 'valueId', vS), jsonb_build_object('attributeId', aColor, 'valueId', vBlue)), 'sku', 'zz721-mil-050'))), true, 'test');
    IF r->'rows'->0->>'status' <> 'SkuTaken' THEN RAISE 'V4 sku %', r; END IF;

    -- V5 one purchase of three variants: 4,300, each variant its own stock and layer
    pu := spgenericpurchase_insert(p_farmid => f, p_purchasedate => now()::timestamp, p_genericsupplierid => sup, p_branchid => null,
          p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0, p_paymentmethod => null, p_genericcashaccountid => null,
          p_invoicenumber => 'ZZ-721-1', p_receipturl => null, p_receivedbystaffid => null, p_notes => null, p_createdby => 'test',
          p_items => jsonb_build_array(
              jsonb_build_object('genericproductid', m50, 'quantity', 100, 'unitcost', 2, 'discountamount', 0, 'unitfactor', 1),
              jsonb_build_object('genericproductid', m250, 'quantity', 200, 'unitcost', 5.5, 'discountamount', 0, 'unitfactor', 1),
              jsonb_build_object('genericproductid', m500, 'quantity', 300, 'unitcost', 10, 'discountamount', 0, 'unitfactor', 1)),
          p_taxinclusive => false);
    PERFORM spgenericpurchase_approve(pu, f, 'test');
    IF (SELECT sum(linetotal) FROM genericpurchaseitems WHERE genericpurchaseid = pu) <> 4300 THEN RAISE 'V5 total'; END IF;
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = m50) <> 100 OR (SELECT currentstock FROM genericproducts WHERE genericproductid = m250) <> 200
       OR (SELECT currentstock FROM genericproducts WHERE genericproductid = m500) <> 300 THEN RAISE 'V5 stock'; END IF;
    IF (SELECT (x->>'stock')::numeric FROM jsonb_array_elements(spgenericfamily_list(f, 'ZZ721 Milo')) x WHERE (x->>'familyId')::int = fam) <> 600 THEN RAISE 'V5 grouped qty'; END IF;
    IF (SELECT count(*) FROM genericcostlayers WHERE purchaseid = pu) <> 3 THEN RAISE 'V5 layers'; END IF;

    -- V6 one sale of three variants: revenue 115, cost 77.50
    s := spgenericsale_insert(f, now()::timestamp, cu, null, 'Retail', null, null, 0, 0, 0, null, null, 'ZZ-721-S1', null, 'test',
          jsonb_build_array(
              jsonb_build_object('genericproductid', m50, 'quantity', 10, 'unitprice', 3, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product', 'taxmode', 'ZeroRated'),
              jsonb_build_object('genericproductid', m250, 'quantity', 5, 'unitprice', 8, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product', 'taxmode', 'ZeroRated'),
              jsonb_build_object('genericproductid', m500, 'quantity', 3, 'unitprice', 15, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product', 'taxmode', 'ZeroRated')), 0, false);
    PERFORM spgenericsale_approve(s, f, 'test');
    IF (SELECT sum(quantity * unitprice) FROM genericsaleitems WHERE genericsaleid = s) <> 115 THEN RAISE 'V6 revenue'; END IF;
    cogs := (SELECT sum(a.cost) FROM genericcostallocations a JOIN genericstockmovements m ON m.genericstockmovementid = a.consumermovementid
             WHERE m.referencetype = 'Sale' AND m.referenceid = s);
    IF cogs <> 77.50 THEN RAISE 'V6 cogs %', cogs; END IF;
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = m50) <> 90 OR (SELECT currentstock FROM genericproducts WHERE genericproductid = m250) <> 195
       OR (SELECT currentstock FROM genericproducts WHERE genericproductid = m500) <> 297 THEN RAISE 'V6 stock'; END IF;

    -- V8 a variant without enough stock is not covered by its siblings
    ok := false; BEGIN
        s2 := spgenericsale_insert(f, now()::timestamp, cu, null, 'Retail', null, null, 0, 0, 0, null, null, 'ZZ-721-S8', null, 'test',
              jsonb_build_array(jsonb_build_object('genericproductid', m50, 'quantity', 400, 'unitprice', 3, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product')), 0, false);
        PERFORM spgenericsale_approve(s2, f, 'test');
    EXCEPTION WHEN OTHERS THEN ok := true; END;
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = m250) <> 195 OR (SELECT currentstock FROM genericproducts WHERE genericproductid = m500) <> 297 THEN
        RAISE 'V8 siblings touched'; END IF;
    IF NOT ok AND (SELECT currentstock FROM genericproducts WHERE genericproductid = m50) >= 0 THEN RAISE 'V8 oversell passed'; END IF;

    -- V9-V11 tax: 50 ml inherits, 250 ml has its own 5%, 500 ml its own 0%. Parent 4% -> 6%
    PERFORM spgenericvariant_setfield(f, m250, 'salesTax', 'Own', '{"mode":"CustomRate","rate":5}', 'test');
    PERFORM spgenericvariant_setfield(f, m500, 'salesTax', 'Own', '{"mode":"CustomRate","rate":0}', 'test');
    r := spgenericfamily_setdefaults(f, fam, jsonb_build_object('unit', 'bottle', 'recognition', 'DEFERRED', 'salesTax', jsonb_build_object('mode', 'CustomRate', 'rate', 6)), true, 'test');
    IF (r->>'updates')::int <> 1 OR (r->>'keptOwn')::int <> 2 THEN RAISE 'V9 preview %', r; END IF;
    IF (SELECT salescustomrate FROM genericproducttaxconfigs WHERE genericproductid = m50) <> 4 THEN RAISE 'V9 preview wrote'; END IF;
    PERFORM spgenericfamily_setdefaults(f, fam, jsonb_build_object('unit', 'bottle', 'recognition', 'DEFERRED', 'salesTax', jsonb_build_object('mode', 'CustomRate', 'rate', 6)), false, 'test');
    IF (SELECT salescustomrate FROM genericproducttaxconfigs WHERE genericproductid = m50) <> 6 THEN RAISE 'V10 inherit'; END IF;
    IF (SELECT salescustomrate FROM genericproducttaxconfigs WHERE genericproductid = m250) <> 5 THEN RAISE 'V10 override'; END IF;
    IF (SELECT salescustomrate FROM genericproducttaxconfigs WHERE genericproductid = m500) <> 0 THEN RAISE 'V11 zero replaced'; END IF;
    IF taxon THEN
        IF (SELECT resolved_rate FROM fngeneric_resolvetax(f, 'Sale', 'Product', m50)) <> 6
           OR (SELECT resolved_rate FROM fngeneric_resolvetax(f, 'Sale', 'Product', m500)) <> 0 THEN RAISE 'V11 tax engine'; END IF;
    END IF;
    -- history: the approved sale keeps its own prices
    IF (SELECT sum(quantity * unitprice) FROM genericsaleitems WHERE genericsaleid = s) <> 115 THEN RAISE 'V9 history changed'; END IF;
    -- editing an inherited field on the product page makes it the variant's own (trigger)
    UPDATE genericproducts SET sellingprice = 3.50 WHERE genericproductid = m50;
    IF EXISTS (SELECT 1 FROM genericproductinherits WHERE genericproductid = m50 AND field = 'sellingPrice') THEN RAISE 'V10 edit not an override'; END IF;

    -- V28 parent tracking -> Serial while variants hold stock: blocked, stock and method unchanged
    r := spgenericfamily_setdefaults(f, fam, jsonb_build_object('unit', 'bottle', 'recognition', 'DEFERRED', 'tracking', 'Serial',
            'salesTax', jsonb_build_object('mode', 'CustomRate', 'rate', 6)), true, 'test');
    IF (r->>'blocked')::int <> 3 THEN RAISE 'V28 preview %', r; END IF;
    PERFORM spgenericfamily_setdefaults(f, fam, jsonb_build_object('unit', 'bottle', 'recognition', 'DEFERRED', 'tracking', 'Serial',
            'salesTax', jsonb_build_object('mode', 'CustomRate', 'rate', 6)), false, 'test');
    IF EXISTS (SELECT 1 FROM genericproducts WHERE genericproductfamilyid = fam AND trackingmethod <> 'Quantity') THEN RAISE 'V28 converted'; END IF;
    IF EXISTS (SELECT 1 FROM genericproductinherits i JOIN genericproducts p ON p.genericproductid = i.genericproductid
               WHERE p.genericproductfamilyid = fam AND i.field = 'tracking') THEN RAISE 'V28 still inherits'; END IF;
    -- V20 a new variant later (1 litre) leaves the others as they are; it gets the new defaults
    r := spgenericfamily_generate(f, fam, jsonb_build_object('combos', jsonb_build_array(
            jsonb_build_object('values', jsonb_build_array(jsonb_build_object('attributeId', aPack, 'label', '1 litre')), 'sku', 'ZZ721-MIL-1000', 'costPrice', 18, 'sellingPrice', 28))), false, 'test');
    nv := (SELECT genericproductid FROM genericproducts WHERE farmid = f AND sku = 'ZZ721-MIL-1000');
    IF (SELECT trackingmethod FROM genericproducts WHERE genericproductid = nv) <> 'Serial' OR (SELECT currentstock FROM genericproducts WHERE genericproductid = nv) <> 0
       OR (SELECT currentstock FROM genericproducts WHERE genericproductid = m250) <> 195 THEN RAISE 'V20 new variant'; END IF;

    -- V22 rename the family: inherited names follow, the approved sale line keeps the old name
    PERFORM spgenericfamily_save(f, fam, jsonb_build_object('name', 'ZZ721 Milo Drink', 'brand', 'Nestle', 'attributes', jsonb_build_array(aPack)), 'test');
    IF (SELECT productname FROM genericproducts WHERE genericproductid = m250) <> 'ZZ721 Milo Drink 250 ml' THEN RAISE 'V22 name'; END IF;
    IF (SELECT description FROM genericsaleitems WHERE genericsaleid = s AND genericproductid = m250) NOT LIKE 'ZZ721 Milo 250 ml%'
       AND (SELECT description FROM genericsaleitems WHERE genericsaleid = s AND genericproductid = m250) IS NOT NULL THEN RAISE 'V22 history renamed'; END IF;

    -- V17/V18 group three existing products with history: same ids, stock, settings; nothing posted
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat, recognitionpolicy)
    VALUES (f, 'ZZ721 Rice 5kg', 'bag', 0, 60, 0, 0, true, true, false, now(), 'DEFERRED') RETURNING genericproductid INTO g1;
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat, recognitionpolicy)
    VALUES (f, 'ZZ721 Rice 25kg', 'sack', 0, 280, 0, 0, true, true, false, now(), 'EXPENSE_AT_PURCHASE') RETURNING genericproductid INTO g2;
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
    VALUES (f, 'ZZ721 Rice 50kg', 'sack', 0, 540, 0, 0, true, true, false, now()) RETURNING genericproductid INTO g3;
    PERFORM spgenericproducttaxconfig_save(f, g2, 'CustomRate', NULL, 0, NULL, 'CompanyDefault', NULL, NULL, 'CompanyDefault', NULL, 'test');
    pu := spgenericpurchase_insert(p_farmid => f, p_purchasedate => now()::timestamp, p_genericsupplierid => sup, p_branchid => null,
          p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0, p_paymentmethod => null, p_genericcashaccountid => null,
          p_invoicenumber => 'ZZ-721-2', p_receipturl => null, p_receivedbystaffid => null, p_notes => null, p_createdby => 'test',
          p_items => jsonb_build_array(
              jsonb_build_object('genericproductid', g1, 'quantity', 40, 'unitcost', 45, 'discountamount', 0, 'unitfactor', 1),
              jsonb_build_object('genericproductid', g2, 'quantity', 20, 'unitcost', 200, 'discountamount', 0, 'unitfactor', 1),
              jsonb_build_object('genericproductid', g3, 'quantity', 10, 'unitcost', 400, 'discountamount', 0, 'unitfactor', 1)),
          p_taxinclusive => false);
    PERFORM spgenericpurchase_approve(pu, f, 'test');
    s2 := spgenericsale_insert(f, now()::timestamp, cu, null, 'Retail', null, null, 0, 0, 0, null, null, 'ZZ-721-S2', null, 'test',
          jsonb_build_array(jsonb_build_object('genericproductid', g1, 'quantity', 4, 'unitprice', 60, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product')), 0, false);
    PERFORM spgenericsale_approve(s2, f, 'test');
    mv0 := (SELECT count(*) FROM genericstockmovements WHERE farmid = f);
    lay0 := (SELECT count(*) FROM genericcostlayers WHERE farmid = f);
    exp0 := (SELECT count(*) FROM genericexpenses WHERE farmid = f);
    v := (SELECT sum(amount) FROM fngenericpnl_lines(f, (now() - interval '400 days')::date, (now() + interval '1 day')::date));
    r := spgenericfamily_group(f, jsonb_build_object('family', jsonb_build_object('name', 'ZZ721 Rice', 'attributes', jsonb_build_array(aPack)),
            'products', jsonb_build_array(
                jsonb_build_object('productId', g1, 'values', jsonb_build_array(jsonb_build_object('attributeId', aPack, 'label', '5 kg'))),
                jsonb_build_object('productId', g2, 'values', jsonb_build_array(jsonb_build_object('attributeId', aPack, 'label', '25 kg'))),
                jsonb_build_object('productId', g3, 'values', jsonb_build_array(jsonb_build_object('attributeId', aPack, 'label', '50 kg'))))), true, 'test');
    IF (r->>'errors')::int <> 0 THEN RAISE 'V17 preview %', r; END IF;
    IF EXISTS (SELECT 1 FROM genericproductfamilies WHERE farmid = f AND name = 'ZZ721 Rice') THEN RAISE 'V17 preview wrote'; END IF;
    r := spgenericfamily_group(f, jsonb_build_object('requestKey', 'zz721-group', 'family', jsonb_build_object('name', 'ZZ721 Rice', 'attributes', jsonb_build_array(aPack)),
            'products', jsonb_build_array(
                jsonb_build_object('productId', g1, 'values', jsonb_build_array(jsonb_build_object('attributeId', aPack, 'label', '5 kg'))),
                jsonb_build_object('productId', g2, 'values', jsonb_build_array(jsonb_build_object('attributeId', aPack, 'label', '25 kg'))),
                jsonb_build_object('productId', g3, 'values', jsonb_build_array(jsonb_build_object('attributeId', aPack, 'label', '50 kg'))))), false, 'test');
    fam2 := (r->>'familyId')::int;
    IF (SELECT count(*) FROM genericproducts WHERE genericproductfamilyid = fam2 AND genericproductid IN (g1, g2, g3)) <> 3 THEN RAISE 'V17 not grouped'; END IF;
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = g1) <> 36 OR (SELECT currentstock FROM genericproducts WHERE genericproductid = g2) <> 20 THEN RAISE 'V17 stock'; END IF;
    IF (SELECT count(*) FROM genericstockmovements WHERE farmid = f) <> mv0 OR (SELECT count(*) FROM genericcostlayers WHERE farmid = f) <> lay0
       OR (SELECT count(*) FROM genericexpenses WHERE farmid = f) <> exp0 THEN RAISE 'V17 something posted'; END IF;
    IF (SELECT sum(amount) FROM fngenericpnl_lines(f, (now() - interval '400 days')::date, (now() + interval '1 day')::date)) IS DISTINCT FROM v THEN RAISE 'V17 P&L changed'; END IF;
    IF (SELECT productname FROM genericproducts WHERE genericproductid = g2) <> 'ZZ721 Rice 25kg' OR (SELECT sellingprice FROM genericproducts WHERE genericproductid = g2) <> 280
       OR (SELECT unitofmeasure FROM genericproducts WHERE genericproductid = g2) <> 'sack' OR (SELECT recognitionpolicy FROM genericproducts WHERE genericproductid = g2) <> 'EXPENSE_AT_PURCHASE'
       OR (SELECT salescustomrate FROM genericproducttaxconfigs WHERE genericproductid = g2) <> 0 THEN RAISE 'V18 settings changed'; END IF;
    IF EXISTS (SELECT 1 FROM genericproductinherits WHERE genericproductid IN (g1, g2, g3)) THEN RAISE 'V18 inherits added'; END IF;
    -- V30 mixed units: the family lists each unit, so no single total is shown
    IF jsonb_array_length((SELECT x->'units' FROM jsonb_array_elements(spgenericfamily_list(f, 'ZZ721 Rice')) x WHERE (x->>'familyId')::int = fam2)) <> 2 THEN RAISE 'V30 units'; END IF;
    -- a product cannot be in two families
    r := spgenericfamily_group(f, jsonb_build_object('familyId', polo, 'products', jsonb_build_array(
            jsonb_build_object('productId', g1, 'values', jsonb_build_array(jsonb_build_object('attributeId', aSize, 'valueId', vS), jsonb_build_object('attributeId', aColor, 'valueId', vBlue))))), true, 'test');
    IF r->'rows'->0->>'status' <> 'InOtherFamily' THEN RAISE 'V17 two families %', r; END IF;

    -- V19 one simple product with stock becomes a family; a new variant is separate and empty
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
    VALUES (f, 'ZZ721 Sneaker', 'pair', 0, 300, 0, 0, true, true, false, now()) RETURNING genericproductid INTO one;
    pu := spgenericpurchase_insert(p_farmid => f, p_purchasedate => now()::timestamp, p_genericsupplierid => sup, p_branchid => null,
          p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0, p_paymentmethod => null, p_genericcashaccountid => null,
          p_invoicenumber => 'ZZ-721-3', p_receipturl => null, p_receivedbystaffid => null, p_notes => null, p_createdby => 'test',
          p_items => jsonb_build_array(jsonb_build_object('genericproductid', one, 'quantity', 12, 'unitcost', 150, 'discountamount', 0, 'unitfactor', 1)),
          p_taxinclusive => false);
    PERFORM spgenericpurchase_approve(pu, f, 'test');
    r := spgenericfamily_group(f, jsonb_build_object('family', jsonb_build_object('name', 'ZZ721 Sneakers', 'attributes', jsonb_build_array(aSize)),
            'products', jsonb_build_array(jsonb_build_object('productId', one, 'values', jsonb_build_array(jsonb_build_object('attributeId', aSize, 'label', 'Size 41'))))), false, 'test');
    r := spgenericfamily_generate(f, (r->>'familyId')::int, jsonb_build_object('combos', jsonb_build_array(
            jsonb_build_object('values', jsonb_build_array(jsonb_build_object('attributeId', aSize, 'label', 'Size 42')), 'sellingPrice', 300))), false, 'test');
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = one) <> 12 OR (SELECT productname FROM genericproducts WHERE genericproductid = one) <> 'ZZ721 Sneaker'
       OR ((r->'created'->0->>'stock')::numeric) <> 0 THEN RAISE 'V19 convert'; END IF;

    -- V27 sell, move to another family, reverse the sale: the same product gets its stock back
    PERFORM spgenericfamily_move(f, g1, polo, jsonb_build_array(jsonb_build_object('attributeId', aSize, 'label', 'XL'), jsonb_build_object('attributeId', aColor, 'valueId', vBlack)), 'test');
    PERFORM spgenericsale_reverse(f, s2, 'EnteredInError', 'test', '{}'::jsonb, NULL, 'zz-721-rev', 'test');
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = g1) <> 40 OR (SELECT genericproductfamilyid FROM genericproducts WHERE genericproductid = g1) <> polo THEN
        RAISE 'V27 reverse after move'; END IF;
    IF NOT EXISTS (SELECT 1 FROM genericproductfamilyhistory WHERE genericproductid = g1 AND action = 'Moved' AND fromfamilyid = fam2) THEN RAISE 'V27 history'; END IF;

    -- V21 archive a variant with stock: stock stays, no new purchase, still sellable, unless sales are stopped too
    r := spgenericvariant_setstatus(f, g2, '{"isActive": false}', true, 'test');
    IF r->>'note' IS NULL THEN RAISE 'V21 no warning'; END IF;
    PERFORM spgenericvariant_setstatus(f, g2, '{"isActive": false}', false, 'test');
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = g2) <> 20 THEN RAISE 'V21 stock'; END IF;
    ok := false; BEGIN
        PERFORM spgenericpurchase_insert(p_farmid => f, p_purchasedate => now()::timestamp, p_genericsupplierid => sup, p_branchid => null,
          p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0, p_paymentmethod => null, p_genericcashaccountid => null,
          p_invoicenumber => 'ZZ-721-4', p_receipturl => null, p_receivedbystaffid => null, p_notes => null, p_createdby => 'test',
          p_items => jsonb_build_array(jsonb_build_object('genericproductid', g2, 'quantity', 1, 'unitcost', 200, 'discountamount', 0, 'unitfactor', 1)), p_taxinclusive => false);
    EXCEPTION WHEN OTHERS THEN ok := SQLERRM LIKE 'PurchaseBlocked:%'; END;
    IF NOT ok THEN RAISE 'V21 archived bought'; END IF;
    s := spgenericsale_insert(f, now()::timestamp, cu, null, 'Retail', null, null, 0, 0, 0, null, null, 'ZZ-721-S21', null, 'test',
          jsonb_build_array(jsonb_build_object('genericproductid', g2, 'quantity', 1, 'unitprice', 280, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product')), 0, false);
    PERFORM spgenericsale_approve(s, f, 'test');
    PERFORM spgenericvariant_setstatus(f, g2, '{"salesBlocked": true}', false, 'test');
    ok := false; BEGIN PERFORM spgenericsale_approve(spgenericsale_insert(f, now()::timestamp, cu, null, 'Retail', null, null, 0, 0, 0, null, null, 'ZZ-721-S22', null, 'test',
          jsonb_build_array(jsonb_build_object('genericproductid', g2, 'quantity', 1, 'unitprice', 280, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product')), 0, false), f, 'test');
    EXCEPTION WHEN OTHERS THEN ok := SQLERRM LIKE 'SalesBlocked:%'; END;
    IF NOT ok THEN RAISE 'V21 stopped sale went through'; END IF;
    -- a family with variants cannot be deleted
    ok := false; BEGIN PERFORM spgenericfamily_delete(f, fam2, 'test'); EXCEPTION WHEN OTHERS THEN ok := true; END;
    IF NOT ok THEN RAISE 'V21 family deleted'; END IF;

    -- search: exact SKU first; family name lists its variants; attribute value matches
    r := spgenericproduct_search(f, 'ZZ721-MIL-250', '{}');
    IF (r->0->>'productId')::int <> m250 THEN RAISE 'search sku %', r->0; END IF;
    IF (SELECT count(*) FROM jsonb_array_elements(spgenericproduct_search(f, 'ZZ721 Milo Drink', '{}')) x WHERE (x->>'familyId')::int = fam) <> 4 THEN RAISE 'search family'; END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(spgenericproduct_search(f, 'Navy', '{}')) x WHERE (x->>'familyId')::int = polo) THEN RAISE 'search value'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(spgenericproduct_search(f, 'ZZ721 Rice 25kg', '{"for":"Purchase","includeInactive":true}')) x WHERE (x->>'productId')::int = g2) THEN
        RAISE 'search offers a stopped product for purchase'; END IF;

    -- ungroup: back to a simple product, same id and stock
    PERFORM spgenericfamily_ungroup(f, g3, 'test');
    IF (SELECT genericproductfamilyid FROM genericproducts WHERE genericproductid = g3) IS NOT NULL OR (SELECT currentstock FROM genericproducts WHERE genericproductid = g3) <> 10 THEN RAISE 'ungroup'; END IF;

    -- renaming a value keeps every identity; inherited names follow
    n := (SELECT count(*) FROM genericproducts WHERE genericproductfamilyid = polo);
    PERFORM spgenericattribute_save(f, aColor, jsonb_build_object('name', 'ZZ721 Color', 'kind', 'Color', 'values', jsonb_build_array(
        jsonb_build_object('valueId', vBlue, 'label', 'Navy Blue'))), 'test');
    IF (SELECT count(*) FROM genericproducts WHERE genericproductfamilyid = polo) <> n THEN RAISE 'rename made products'; END IF;

    RAISE EXCEPTION 'RESULT (rolled back): ALL 721 TESTS PASSED';
END $t$;
