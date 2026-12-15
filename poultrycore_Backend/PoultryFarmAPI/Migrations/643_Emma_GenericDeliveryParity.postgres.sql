-- =============================================================================
-- 643  Generic Delivery Parity — final Water-matching features
--
-- 1. EmployeeJobRoles table (Postgres, if not exists)
-- 2. GenericDrivers.EmployeeUserId column
-- 3. spgenericdriver_upsertforemployee  — make employee a driver
-- 4. spgenericdriver_listforfarm        — employees + standalone drivers
-- 5. spgenericdriver_getjobroles / spgenericdriver_setjobroles
-- 6. spgenericdriverreturn_uncancel     — Cancelled → Draft
-- 7. spgenericdriverreturn_delete       — hard delete Cancelled returns
-- 8. spgenericdriverreturn_updatepostingmode — set Detailed/OneCustomer/Summary
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. EmployeeJobRoles (Postgres version of SQL Server migration 093)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS EmployeeJobRoles (
    EmployeeJobRoleId SERIAL PRIMARY KEY,
    EmployeeUserId    TEXT NOT NULL,
    FarmId            TEXT NOT NULL,
    Role              VARCHAR(40) NOT NULL,
    CreatedAt         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_employeejobroles_user_farm_role
    ON EmployeeJobRoles (EmployeeUserId, FarmId, Role);

-- ---------------------------------------------------------------------------
-- 2. GenericDrivers.EmployeeUserId
-- ---------------------------------------------------------------------------
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'genericdrivers' AND column_name = 'employeeuserid') THEN
        ALTER TABLE GenericDrivers ADD COLUMN EmployeeUserId TEXT;
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. spgenericdriver_upsertforemployee
--    Assign Driver job role to an employee AND upsert linked GenericDrivers row.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdriver_upsertforemployee(
    p_farmid TEXT, p_employeeuserid TEXT,
    p_role VARCHAR DEFAULT 'Driver',
    p_licensenumber VARCHAR DEFAULT NULL,
    p_defaultvehicleid INT DEFAULT NULL,
    p_defaultrouteid INT DEFAULT NULL,
    p_basepay DECIMAL DEFAULT NULL,
    p_commissionrate DECIMAL DEFAULT NULL,
    p_commissionbasis VARCHAR DEFAULT 'PerDelivery',
    p_notes VARCHAR DEFAULT NULL
) RETURNS TABLE(
    GenericDriverId INT, FarmId TEXT, DriverName VARCHAR, PhoneNumber VARCHAR,
    LicenseNumber VARCHAR, EmployeeUserId TEXT,
    GenericVehicleId INT, GenericRouteId INT,
    BasePay DECIMAL, CommissionRate DECIMAL, CommissionBasis VARCHAR,
    IsActive BOOLEAN, Notes VARCHAR
) LANGUAGE plpgsql AS $$
DECLARE
    v_name TEXT;
    v_phone TEXT;
    v_driverid INT;
BEGIN
    -- Derive name from AspNetUsers
    SELECT TRIM(CONCAT("FirstName", ' ', "LastName")), "PhoneNumber"
    INTO v_name, v_phone
    FROM "AspNetUsers" WHERE "Id" = p_employeeuserid;

    IF v_name IS NULL THEN
        RAISE EXCEPTION 'Employee not found.' USING ERRCODE = 'P0001';
    END IF;

    -- Validate role
    IF p_role NOT IN ('Driver', 'MotorKingRider') THEN
        p_role := 'Driver';
    END IF;

    -- 1. Ensure job role is assigned (idempotent)
    INSERT INTO EmployeeJobRoles (EmployeeUserId, FarmId, Role)
    VALUES (p_employeeuserid, p_farmid, p_role)
    ON CONFLICT (EmployeeUserId, FarmId, Role) DO NOTHING;

    -- 2. Upsert GenericDrivers profile
    SELECT gd.GenericDriverId INTO v_driverid
    FROM GenericDrivers gd WHERE lower(gd.FarmId) = lower(p_farmid) AND gd.EmployeeUserId = p_employeeuserid;

    IF v_driverid IS NOT NULL THEN
        UPDATE GenericDrivers SET
            DriverName = v_name, PhoneNumber = v_phone,
            LicenseNumber = p_licensenumber,
            GenericVehicleId = p_defaultvehicleid, GenericRouteId = p_defaultrouteid,
            BasePay = COALESCE(p_basepay, BasePay), CommissionRate = COALESCE(p_commissionrate, CommissionRate),
            CommissionBasis = COALESCE(p_commissionbasis, CommissionBasis),
            IsActive = TRUE, Notes = p_notes
        WHERE GenericDriverId = v_driverid;
    ELSE
        INSERT INTO GenericDrivers (FarmId, DriverName, PhoneNumber, LicenseNumber,
            GenericVehicleId, GenericRouteId, BasePay, CommissionRate, CommissionBasis,
            IsActive, Notes, EmployeeUserId)
        VALUES (p_farmid, v_name, v_phone, p_licensenumber,
            p_defaultvehicleid, p_defaultrouteid, COALESCE(p_basepay, 0), COALESCE(p_commissionrate, 0),
            COALESCE(p_commissionbasis, 'PerDelivery'),
            TRUE, p_notes, p_employeeuserid)
        RETURNING GenericDrivers.GenericDriverId INTO v_driverid;
    END IF;

    RETURN QUERY
    SELECT d.GenericDriverId, d.FarmId, d.DriverName::varchar, d.PhoneNumber::varchar,
           d.LicenseNumber::varchar, d.EmployeeUserId,
           d.GenericVehicleId, d.GenericRouteId,
           d.BasePay, d.CommissionRate, d.CommissionBasis::varchar,
           d.IsActive, d.Notes::varchar
    FROM GenericDrivers d WHERE d.GenericDriverId = v_driverid;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. spgenericdriver_listforfarm
--    Union of employee-drivers + standalone drivers (like Water's list-for-farm)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdriver_listforfarm(p_farmid TEXT)
RETURNS TABLE(
    GenericDriverId INT, FarmId TEXT, DriverName VARCHAR, PhoneNumber VARCHAR,
    LicenseNumber VARCHAR, EmployeeUserId TEXT,
    GenericVehicleId INT, GenericRouteId INT,
    BasePay DECIMAL, CommissionRate DECIMAL, CommissionBasis VARCHAR,
    IsActive BOOLEAN, Notes VARCHAR, TransportMode VARCHAR, CreatedAt TIMESTAMPTZ
) LANGUAGE sql STABLE AS $$
    SELECT d.GenericDriverId, d.FarmId, d.DriverName, d.PhoneNumber,
           d.LicenseNumber, d.EmployeeUserId,
           d.GenericVehicleId, d.GenericRouteId,
           d.BasePay, d.CommissionRate, d.CommissionBasis,
           d.IsActive, d.Notes, d.TransportMode, d.CreatedAt
    FROM GenericDrivers d
    WHERE lower(d.FarmId) = lower(p_farmid) AND d.IsActive = TRUE
    ORDER BY d.DriverName;
$$;

-- ---------------------------------------------------------------------------
-- 5. Job role read/write
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdriver_getjobroles(p_employeeuserid TEXT, p_farmid TEXT)
RETURNS TABLE(Role VARCHAR) LANGUAGE sql STABLE AS $$
    SELECT r.Role::varchar FROM EmployeeJobRoles r
    WHERE r.EmployeeUserId = p_employeeuserid AND lower(r.FarmId) = lower(p_farmid)
    ORDER BY r.Role;
$$;

CREATE OR REPLACE FUNCTION spgenericdriver_setjobroles(p_employeeuserid TEXT, p_farmid TEXT, p_rolescsv TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM EmployeeJobRoles WHERE EmployeeUserId = p_employeeuserid AND lower(FarmId) = lower(p_farmid);
    IF p_rolescsv IS NOT NULL AND TRIM(p_rolescsv) <> '' THEN
        INSERT INTO EmployeeJobRoles (EmployeeUserId, FarmId, Role)
        SELECT DISTINCT p_employeeuserid, p_farmid, TRIM(r)
        FROM unnest(string_to_array(p_rolescsv, ',')) AS r
        WHERE TRIM(r) <> ''
        ON CONFLICT (EmployeeUserId, FarmId, Role) DO NOTHING;
    END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. spgenericdriverreturn_uncancel  (Cancelled → Draft)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdriverreturn_uncancel(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_rows INT;
BEGIN
    UPDATE GenericDriverReturns
    SET Status = 'Draft', CancelledBy = NULL, CancelledAt = NULL
    WHERE GenericDriverReturnId = p_id AND lower(FarmId) = lower(p_farmid)
      AND Status = 'Cancelled';
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
        RAISE EXCEPTION 'Only Cancelled returns can be uncancelled.' USING ERRCODE = 'P0001';
    END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. spgenericdriverreturn_delete  (hard delete Cancelled only)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdriverreturn_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM GenericDriverReturns
        WHERE GenericDriverReturnId = p_id AND lower(FarmId) = lower(p_farmid)
          AND Status = 'Cancelled'
    ) THEN
        RAISE EXCEPTION 'Only Cancelled returns can be deleted.' USING ERRCODE = 'P0001';
    END IF;

    -- Children have ON DELETE CASCADE, but be explicit for tables without it
    DELETE FROM GenericDeliveryExpenses WHERE GenericDriverReturnId = p_id;
    DELETE FROM GenericDriverReturnCustomerSales WHERE GenericDriverReturnId = p_id;
    DELETE FROM GenericDriverReturnItems WHERE GenericDriverReturnId = p_id;
    DELETE FROM GenericDriverReturns
    WHERE GenericDriverReturnId = p_id AND lower(FarmId) = lower(p_farmid)
      AND Status = 'Cancelled';
END;
$$;

-- ---------------------------------------------------------------------------
-- 8. spgenericdriverreturn_updatepostingmode
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdriverreturn_updatepostingmode(
    p_farmid TEXT, p_id INT, p_salespostingmode VARCHAR, p_primarycustomerid INT DEFAULT NULL
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_rows INT;
BEGIN
    IF p_salespostingmode NOT IN ('Detailed', 'OneCustomer', 'Summary') THEN
        RAISE EXCEPTION 'SalesPostingMode must be Detailed, OneCustomer or Summary.' USING ERRCODE = 'P0001';
    END IF;
    IF p_salespostingmode = 'OneCustomer' AND p_primarycustomerid IS NULL THEN
        RAISE EXCEPTION 'OneCustomer mode requires PrimaryCustomerId.' USING ERRCODE = 'P0001';
    END IF;

    UPDATE GenericDriverReturns
    SET SalesPostingMode = p_salespostingmode,
        PrimaryCustomerId = CASE WHEN p_salespostingmode = 'Detailed' THEN NULL ELSE p_primarycustomerid END
    WHERE GenericDriverReturnId = p_id AND lower(FarmId) = lower(p_farmid)
      AND Status = 'Draft';

    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
        RAISE EXCEPTION 'Driver return not found or not in Draft status.' USING ERRCODE = 'P0001';
    END IF;
END;
$$;
