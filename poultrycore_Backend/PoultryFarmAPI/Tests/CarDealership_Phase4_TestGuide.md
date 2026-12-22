# Car Dealership Management (Phase 4): how to test it

Before you start
- Rebuild and restart the Farm API (new controller `GenericCarDealershipController`, route `api/generic-company/{farmId}/cars`).
- Migrations 724 to 733 must be applied (they are on dev).
- Use a Generic company. Pages live under **Car Dealership Management** in the menu. If the company is not set up as a car dealer, open `/generic-cars/overview` directly; a yellow note says so, and everything still works.
- Have one active cash account (for example "Bank Account").

Money check after every step: the car's page, **Car reports**, **Sales**, **Purchases**, **Supplier Payments**, **Profit & Loss** and **Cash Flow** must agree. Nothing on the dealership pages posts money of its own: every amount is a normal Generic purchase, sale, payment, expense or debt.

---

## 1. Settings (Dealership settings)
1. Open **Dealership settings**, section **4. What this dealership uses**.
2. Turn off **We import cars**, then save. **Importation & preparation** disappears from the menu and the tab row. Turn it back on.
3. Set **A reservation lasts (days)** to 7 and **Flag a car in transit after (days)** to 14, then save.
- Expected: "Dealership settings saved". Nothing already recorded changes.

## 2. Buy an imported car (it is ours before it arrives)
1. **Buy / receive vehicles** → Import. VIN `JTDBR32E720012345` (17 characters, no I, O or Q), make Toyota, model Corolla, year 2020.
2. Price 40,000. Currency USD, foreign price 2,700, rate 14.8 (information only; the cost is the GHS 40,000 you typed). Stage now: In transit.
3. Pay 10,000 now from Bank Account. Save.
- Expected: one approved purchase in **Purchases** (supplier owed 30,000 in **Supplier Payments**). The car shows **In transit** and is counted in **Owned vehicles** and **Owned stock value** (40,000). It cannot be sold yet.
- Try the same VIN again: refused as a duplicate.

## 3. Importation & preparation
1. **Importation & preparation** → **New shipment**: vessel, B/L, ETA; tick the car.
2. On **Arrival pipeline**, tick the car, then **Move to** At port, then Clearing.
3. Tick it again → **Receive into the yard** (location Main showroom).
4. **Preparation** tab: the car shows "Not yet" inspected. Open it → **Inspection & prep** → save an inspection and add a task ("Wash and polish").
5. Back on **Preparation**, tick it → **Mark ready for sale**.
- Expected: the stage history on the car's **Inspection & prep** tab lists every move. A car past its ETA shows "Past its ETA".

## 4. Additional costs (landed cost)
1. On the car's **Costs** tab → **Add vehicle cost**: Duty 6,000 and Clearing 2,000, paid from Bank Account.
2. **Add vehicle expense**: Advert 300 (an expense of the period, not part of the car's cost).
- Expected: complete cost 48,000 (40,000 + 6,000 + 2,000). Owned stock value goes up by 8,000. The advert is in Expenses, not in stock value. **Car reports → Landed cost** shows 40,000 + 8,000 = 48,000.

## 5. Reserve with a deposit
1. On the car: **Reserve** → customer "Kofi Mensah", agreed price 60,000, deposit 10,000 into Bank Account.
2. **Reservations & deposits**: RSV-… Active, deposit paid 10,000, not yet applied 10,000.
- Expected: the deposit is the customer's credit (cash in, no revenue). P&L does not change. The car shows **Reserved / deposit** and cannot be sold to anyone else.

## 6. Sell at the Car Sales Counter
1. **Car sales counter** → pick the reserved car. The reservation and the deposit are filled in.
2. Price 60,000; pay the rest (50,000) by Bank transfer. **Complete sale**.
- Expected: one Generic sale for 60,000 with the deposit applied (10,000 + 50,000). Revenue is 60,000 (net of tax). Cost of sale is 48,000 (that car's own cost). Gross profit is 12,000. The car shows **Sold, DVLA pending**.
- Instalments: **Deposit + instalments**, deposit 10,000, 4 monthly instalments → the buyer owes 20,000 on a schedule. Bank loan: **Bank / auto loan**, down payment 6,000, bank name → 24,000 owed until the bank pays.
- Two cars on one sale: **Add another car…**. Each car keeps its own price and cost; the summary shows the cost of both.
- Tax (only when tax is switched on in Tax settings; otherwise the counter says tax is off): rate 15% on two cars at 30,000 → 69,000 with 9,000 tax. Tick **The price includes the tax** → 60,000 with 7,826.09 tax inside. The saved sale matches the screen (733).
- **Save as quotation**: nothing is posted, and the car stays available. It appears under **Open quotations** at the top of the counter. **Confirm sale** (paid now, account) turns it into a sale with a VS- number; **Cancel** keeps it on record as cancelled. Approving it from the Generic Sales page is refused with a pointer here (732).

## 7. Release the car
1. On the car's **Sale** tab, the release panel lists anything stopping release (money owed, missing documents, approval).
2. **Hand over the car**.
- Expected: **Delivered / closed**. Release is refused while money is owed, unless someone allowed to override gives a reason. Setting "delivered on" any other way is refused (728).

## 8. Trade-in
1. Sell another car for 45,000 with **The buyer is giving us their car in part payment** ticked: agreed trade-in value 15,000, with the VIN, make and model of their car.
2. The rest is 30,000 paid now.
- Expected: the sale is 45,000 (30,000 cash + 15,000 trade-in, no cash for the trade-in part). The traded-in car is a new car in stock (In prep / repairs) costing 15,000, bought from the buyer with an approved purchase.

## 9. Buyer returns the car
1. On a sold car: **Buyer returns the car** → reason; what they paid becomes **Keep as their credit** (or **Refund it now** from an account); Condition **Good**.
2. Repeat with Condition **Damaged** on another car (tick "the car is back in the yard" if it was already released).
- Expected: Good means the car is back **Available on lot** at the same cost, the sale line is returned, and the buyer has credit or a refund. Damaged means the car is back in stock at the same cost but **Unavailable** with the damage noted. It is **not written off** (730).

## 10. Consignment
1. **Consignment → Take in a consignment car**: owner "Ama Owusu", asking 50,000, lowest 45,000, our commission 10%.
2. **Add cost**: Washing 500 (we pay).
3. **Sell**: price 50,000, buyer, paid in full into Bank Account.
4. **Pay owner**: 45,000 from Bank Account.
- Expected: the car is never in our stock or stock value. On sale, our revenue is the 5,000 commission only, and the owner's 45,000 is money we owe them (Supplier Payments) until paid. After paying, "Still owed to owner" is 0. **Return** (unsold) instead: nothing leaves our stock, and costs charged to the owner can be billed to them.

## 11. Cancel a reservation with a deposit
1. Reserve a car with a 4,000 deposit.
2. **Reservations & deposits → Cancel**: reason, The deposit → **Refund it to the customer**, refund amount 3,000, from Bank Account.
- Expected: 3,000 refunded (cash out), 1,000 stays as the customer's credit. The car is available again. **Retain** instead turns the retained part into income on a small charge sale.

## 12. Write-off, unavailable, project
- **Write off** (stolen / flood): the car leaves stock as a loss at its cost and is not sold. Its status is **Written off**.
- **Mark unavailable**: still owned and counted in stock value, but cannot be sold.
- **Move to project** (if Projects is on): the car's cost moves to the project. Project reports and the project filter on the overview and reports follow.
- **Retain** a deposit: reserve with 5,000, Cancel → The deposit → Retain, retained 2,000 → refund 3,000 is filled in. The 2,000 becomes income on a small charge sale.
- Consignment **Return** with a cost charged to the owner: the owner is billed for it; nothing leaves our stock.

## 13. Older cars (Connect older cars)
1. **Dealership settings → Connect older cars** lists cars recorded before Phase 4.
2. **Preview** shows exactly what changes. **Connect this car** links it as a VIN of its model.
- Expected: purchase, cost and P&L unchanged. The reconcile box at the top says "no issues".

## 14. Overview, stock and reports
- **Dealership overview**: owned, available, in transit, reserved, consignment (not ours) and owned stock value; sales, revenue and gross profit for the dates; what buyers owe, what we owe suppliers and consignment owners, and deposits held. The alerts link to the matching list.
- **Vehicle stock**: tiles filter the list. Filters cover make, model, year, trim, condition, came in as, supplier, shipment, stage, location, project, mileage, asking price and cost. Table and card (photo) views; **Sell** link per car.
- **Car reports** (16): Stock, Available, Aging, Arrival pipeline, Acquisitions, Landed cost, Sales, Profitability, Projects, Salesperson, Deposits, Reservations, Buyer balances, Consignment stock, Consignment settlements, Release status. Each has dates, a project filter and **Export CSV**. Cost columns are hidden for staff without cost permission.

## Automated tests (already run on dev)
Run each inside `BEGIN … ROLLBACK`:
- `724_CarDealershipVehicles_SelfTest.sql`, `725_CarReservationsSales_SelfTest.sql`, `726_CarConsignmentTradeIn_SelfTest.sql`: all pass.
- `727_CarDealershipAcceptance_SelfTest.sql`: the 34 Phase 4 acceptance tests, 34/34.
- `727_CarConcurrency_Test.sh`: two people selling or reserving the same car at once; one wins, the other gets a clear message.
- `728_CarReleaseOnlyThroughRelease_SelfTest.sql` (4/4), `729_CarReservationReportRows_SelfTest.sql` (4/4), `730_CarBuyerReturn_SelfTest.sql` (6/6),
  `731_CarQuotationList_SelfTest.sql` (4/4), `732_CarQuoteGuard_SelfTest.sql` (3/3), `733_CarSaleTaxInclusive_SelfTest.sql` (3/3).
