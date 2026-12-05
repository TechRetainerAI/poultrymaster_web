-- 560 Emma: Dashboard SPs for Pharmacy, Car Dealership, Clothing
-- Idempotent: each SP is CREATE OR REPLACE.

--------------------------------------------------------------------------------
-- PHARMACY DASHBOARD
--------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericpharmacy_dashboard(_farm text)
RETURNS json LANGUAGE plpgsql AS $$
DECLARE _r json;
BEGIN
  SELECT json_build_object(
    'totalMedicines',    COALESCE((SELECT count(*) FROM genericproducts p WHERE p.farmid = _farm AND p.isactive AND EXISTS (SELECT 1 FROM genericmedicines m WHERE m.genericproductid = p.genericproductid AND m.farmid = _farm)), 0),
    'controlledCount',   COALESCE((SELECT count(*) FROM genericproducts p JOIN genericmedicines m ON m.genericproductid = p.genericproductid AND m.farmid = p.farmid WHERE p.farmid = _farm AND p.isactive AND m.iscontrolled), 0),
    'totalStock',        COALESCE((SELECT sum(p.currentstock) FROM genericproducts p WHERE p.farmid = _farm AND p.isactive AND EXISTS (SELECT 1 FROM genericmedicines m WHERE m.genericproductid = p.genericproductid AND m.farmid = _farm)), 0),
    'stockValue',        COALESCE((SELECT sum(p.currentstock * p.costprice) FROM genericproducts p WHERE p.farmid = _farm AND p.isactive AND EXISTS (SELECT 1 FROM genericmedicines m WHERE m.genericproductid = p.genericproductid AND m.farmid = _farm)), 0),
    'expiredBatches',    COALESCE((SELECT count(*) FROM genericproductbatches b JOIN genericproducts p ON p.genericproductid = b.genericproductid WHERE p.farmid = _farm AND b.quantityremaining > 0 AND b.expirydate < CURRENT_DATE), 0),
    'expiringIn30Days',  COALESCE((SELECT count(*) FROM genericproductbatches b JOIN genericproducts p ON p.genericproductid = b.genericproductid WHERE p.farmid = _farm AND b.quantityremaining > 0 AND b.expirydate >= CURRENT_DATE AND b.expirydate <= CURRENT_DATE + 30), 0),
    'lowStockCount',     COALESCE((SELECT count(*) FROM genericproducts p WHERE p.farmid = _farm AND p.isactive AND p.trackinventory AND p.currentstock <= p.minimumstockalert AND EXISTS (SELECT 1 FROM genericmedicines m WHERE m.genericproductid = p.genericproductid AND m.farmid = _farm)), 0),
    'prescriptionsToday', COALESCE((SELECT count(*) FROM genericprescriptions pr WHERE pr.farmid = _farm AND pr.prescriptiondate::date = CURRENT_DATE), 0),
    'prescriptionsWeek', COALESCE((SELECT count(*) FROM genericprescriptions pr WHERE pr.farmid = _farm AND pr.prescriptiondate::date >= CURRENT_DATE - 7), 0)
  ) INTO _r;
  RETURN _r;
END;
$$;

--------------------------------------------------------------------------------
-- CAR DEALERSHIP DASHBOARD
--------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericcar_dashboard(_farm text)
RETURNS json LANGUAGE plpgsql AS $$
DECLARE _r json;
BEGIN
  SELECT json_build_object(
    'vehiclesInStock',   COALESCE((SELECT count(*) FROM genericcarvehicles v WHERE v.farmid = _farm AND v.status IN ('Available','InPrep','Reserved')), 0),
    'vehiclesInTransit', COALESCE((SELECT count(*) FROM genericcarvehicles v WHERE v.farmid = _farm AND v.status IN ('InTransit','AtPort','Clearing')), 0),
    'vehiclesSold',      COALESCE((SELECT count(*) FROM genericcarvehicles v WHERE v.farmid = _farm AND v.status IN ('SoldPendingDvla','Delivered')), 0),
    'totalVehicles',     COALESCE((SELECT count(*) FROM genericcarvehicles v WHERE v.farmid = _farm), 0),
    'pendingDvla',       COALESCE((SELECT count(*) FROM genericcarvehicles v WHERE v.farmid = _farm AND v.status = 'SoldPendingDvla'), 0),
    'avgDaysInStock',    COALESCE((SELECT round(avg(CURRENT_DATE - v.createdat::date)) FROM genericcarvehicles v WHERE v.farmid = _farm AND v.status IN ('Available','InPrep','Reserved')), 0),
    'pendingCheques',    COALESCE((SELECT count(*) FROM genericcarcheques c WHERE c.farmid = _farm AND c.status = 'Pending'), 0),
    'chequesValue',      COALESCE((SELECT sum(c.amount) FROM genericcarcheques c WHERE c.farmid = _farm AND c.status = 'Pending'), 0)
  ) INTO _r;
  RETURN _r;
END;
$$;

--------------------------------------------------------------------------------
-- CLOTHING DASHBOARD
--------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericclothing_dashboard(_farm text)
RETURNS json LANGUAGE plpgsql AS $$
DECLARE _r json;
BEGIN
  SELECT json_build_object(
    'totalStyles',       COALESCE((SELECT count(*) FROM genericclothingstyles s WHERE s.farmid = _farm), 0),
    'totalItems',        COALESCE((SELECT count(*) FROM genericproducts p WHERE p.farmid = _farm AND p.isactive AND EXISTS (SELECT 1 FROM genericclothingitems d WHERE d.genericproductid = p.genericproductid AND d.farmid = _farm)), 0),
    'totalStock',        COALESCE((SELECT sum(p.currentstock) FROM genericproducts p WHERE p.farmid = _farm AND p.isactive AND EXISTS (SELECT 1 FROM genericclothingitems d WHERE d.genericproductid = p.genericproductid AND d.farmid = _farm)), 0),
    'stockValue',        COALESCE((SELECT sum(p.currentstock * p.costprice) FROM genericproducts p WHERE p.farmid = _farm AND p.isactive AND EXISTS (SELECT 1 FROM genericclothingitems d WHERE d.genericproductid = p.genericproductid AND d.farmid = _farm)), 0),
    'openBales',         COALESCE((SELECT count(*) FROM genericclothingbales b WHERE b.farmid = _farm AND b.status = 'Opened'), 0),
    'balesRecovered',    0,
    'balesCost',         COALESCE((SELECT sum(b.balecost) FROM genericclothingbales b WHERE b.farmid = _farm AND b.status = 'Opened'), 0),
    'lowStockCount',     COALESCE((SELECT count(*) FROM genericproducts p WHERE p.farmid = _farm AND p.isactive AND p.trackinventory AND p.currentstock <= p.minimumstockalert AND EXISTS (SELECT 1 FROM genericclothingitems d WHERE d.genericproductid = p.genericproductid AND d.farmid = _farm)), 0)
  ) INTO _r;
  RETURN _r;
END;
$$;
