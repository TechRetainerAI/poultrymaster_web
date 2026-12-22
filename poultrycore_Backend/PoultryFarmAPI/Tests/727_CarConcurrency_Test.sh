#!/usr/bin/env bash
# 727 Test 29 with two real sessions: two people sell (and reserve) the same car at the same moment.
# Usage: PSQL="psql <connection args>" FARM=<test company farm id> bash 727_CarConcurrency_Test.sh
# Leaves its records on the test company (VINs ZZ727RACE...), like the browser tests do.
set -u
: "${PSQL:?set PSQL to a psql command}"; : "${FARM:?set FARM to the test company id}"
TAG=$(date +%H%M%S)
VIN1="ZZ727RACE${TAG}A1"; VIN2="ZZ727RACE${TAG}B1"
q() { $PSQL -q -At -v ON_ERROR_STOP=1 -c "$1"; }

# 1. two committed stock cars
q "SELECT spgenericcar_acquire('$FARM', jsonb_build_object('supplier', '{\"name\":\"ZZ727 Race Supplier\"}'::jsonb, 'vehicles', jsonb_build_array(
     jsonb_build_object('vin', '$VIN1', 'cost', 50000, 'stage', 'Available', 'model', '{\"make\":\"ZZRace\",\"model\":\"Sprinter727\",\"year\":2020}'::jsonb),
     jsonb_build_object('vin', '$VIN2', 'cost', 50000, 'stage', 'Available', 'model', '{\"make\":\"ZZRace\",\"model\":\"Sprinter727\",\"year\":2020}'::jsonb))), 'race-test')" > /dev/null || exit 1
CAR1=$(q "SELECT genericcarvehicleid FROM genericcarvehicles WHERE farmid = '$FARM' AND vin = '$VIN1'")
CAR2=$(q "SELECT genericcarvehicleid FROM genericcarvehicles WHERE farmid = '$FARM' AND vin = '$VIN2'")

sell() {  # $1 = buyer name; holds its transaction open 3 s before committing
  $PSQL -q -At -c "BEGIN; SELECT (spgenericcar_sell('$FARM', jsonb_build_object('buyer', jsonb_build_object('name', '$1'), 'vehicles',
      jsonb_build_array(jsonb_build_object('vehicleId', $CAR1, 'price', 70000))), 'race-$1', false))->>'saleId'; SELECT pg_sleep(3); COMMIT;" 2>&1
}
reserve() {
  $PSQL -q -At -c "BEGIN; SELECT (spgenericcar_reserve('$FARM', jsonb_build_object('vehicleId', $CAR2, 'customer', jsonb_build_object('name', '$1')), 'race-$1', false))->>'reservationId';
      SELECT pg_sleep(3); COMMIT;" 2>&1
}

# 2. two sales at once
T0=$(date +%s)
sell "ZZ727 Racer One" > race_a.txt & PA=$!
sleep 0.5
sell "ZZ727 Racer Two" > race_b.txt & PB=$!
wait $PA $PB
T1=$(date +%s)
echo "Sale A: $(tr '\n' ' ' < race_a.txt)"
echo "Sale B: $(tr '\n' ' ' < race_b.txt)"
SALES=$(q "SELECT count(*) FROM genericcarsales WHERE genericcarvehicleid = $CAR1 AND status = 'Active'")
MOVES=$(q "SELECT count(*) FROM genericstockmovements m JOIN genericcarvehicles g ON g.genericproductid = m.genericproductid
            WHERE g.genericcarvehicleid = $CAR1 AND m.movementtype = 'SaleOut' AND m.trackingdetail::text LIKE '%' || g.genericinventoryunitid || '%'")
OWED=$(q "SELECT count(*) FROM genericsales s JOIN genericcarsales cs ON cs.genericsaleid = s.genericsaleid WHERE cs.genericcarvehicleid = $CAR1")

# 3. two reservations at once
reserve "ZZ727 Reserver One" > race_c.txt & PC=$!
sleep 0.5
reserve "ZZ727 Reserver Two" > race_d.txt & PD=$!
wait $PC $PD
echo "Reserve A: $(tr '\n' ' ' < race_c.txt)"
echo "Reserve B: $(tr '\n' ' ' < race_d.txt)"
RES=$(q "SELECT count(*) FROM genericcarreservations WHERE genericcarvehicleid = $CAR2 AND status = 'Active'")

echo "Active car sales for $VIN1: $SALES (want 1); sale-out movements: $MOVES (want 1); sales billed: $OWED (want 1)"
echo "Active reservations for $VIN2: $RES (want 1); the two sales took $((T1 - T0)) s together (each holds 3 s, so >= 6 means they ran one after the other)"
if [ "$SALES" = 1 ] && [ "$MOVES" = 1 ] && [ "$OWED" = 1 ] && [ "$RES" = 1 ] && grep -q "ERROR" race_b.txt && grep -q "ERROR" race_d.txt; then
  echo "TEST 29 CONCURRENCY: PASS"
else
  echo "TEST 29 CONCURRENCY: FAIL"; exit 1
fi
