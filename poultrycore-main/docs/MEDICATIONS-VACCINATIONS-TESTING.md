# Medications & Vaccinations — how to test it

Page: **Operations → Inventory & Health → Medications & Vaccinations** (`/poultry-medications`)

This guide walks through the feature with made-up but realistic numbers. Each
test says what to do, what you should see, and where to check that nothing was
counted twice.

## Before you start

1. Migrations **538, 539, 540** are applied (done on dev, 2026-12-01), and **541** (access for the Flock Health & Medicine Report page).
2. The **Farm API is rebuilt** (a restart is not enough; the old build has no
   `api/Poultry/medications` endpoints and the page shows "Could not load").
3. Log in as the farm **owner** of a Poultry company that has:
   - at least **two active batches** (we call them **Batch A** and **Batch B**),
   - Batch A with **two flocks** (**A1**, **A2**), Batch B with one flock (**B1**),
   - all flocks placed (arrived) and not closed.
4. Note your farm's expense setting for medication
   (**Inventory & Supply Purchases → settings / item form → "When is the cost
   expensed?"**). Tests 7 and 8 depend on it.

Keep a second tab open on **Stock Movements** and **Inventory & Supply
Purchases** to cross-check.

---

## Part 1 — Medicine stock

### Test 1 — Add a medicine
1. Click **Add medication**.
2. The Inventory & Supply Purchases item form opens with **Category = Medication**.
3. Fill in:
   | Field | Value |
   |---|---|
   | Name | `Amoxy-Test 20%` |
   | Unit of measure (used in) | `ml` |
   | Purchase unit | `Bottle` |
   | Minimum stock alert | `2000` |
   | Draw order | should already say **FEFO** (earliest expiry first) |
4. Save.

**Expect:** the item exists, and on Medicine Stock it shows **Out of stock**.

### Test 2 — Buy it twice, with two expiry dates (multiple lots)
Use **Purchase medication** (or **Buy** on the product row).

| | Purchase 1 | Purchase 2 |
|---|---|---|
| Item | Amoxy-Test 20% | Amoxy-Test 20% |
| Quantity | 10 bottles | 5 bottles |
| 1 bottle = | 1000 ml | 1000 ml |
| Total cost | GHC 2,000 | GHC 1,250 |
| Lot number | `MED-2026-001` | `MED-2026-002` |
| Expiry date | **one year from today** | **45 days from today** |
| Stored at | Fridge | Store room |

**Expect:**
- Medicine Stock → **15,000 ml usable**, stock value **GHC 3,250**.
- Status **Expiring soon** (lot 2 is inside the 60-day warning window).
- **Lots & expiry** view shows both lots. **MED-2026-002 is listed first**,
  because it expires first, even though it was bought later.
- Inventory & Supply Purchases shows the two purchases **once each**, with
  the supplier balance and cash as normal. No second purchase record exists.

### Test 3 — Older lot with no expiry
If the farm already had medicine before this feature, open **Lots & expiry**.

**Expect:** a yellow note says some lots have **no expiry date recorded**.
Use **⋯ → Edit details** to add one. Quantity and value **do not change**.

### Test 4 — Product details and withdrawal
Click the product name **Amoxy-Test 20%**.

| Field | Value |
|---|---|
| Manufacturer | `Test Pharma` |
| Form | Powder |
| Strength | `20% w/v` |
| Storage | `Below 25 °C` |
| Egg withdrawal | **7** days |
| Meat withdrawal | **14** days |
| Source | Product label |

**Expect:** the "Withdrawal not verified" note under the product name disappears.

> The software never fills these numbers in. Leave them empty on another
> product and every dose of it shows **"Not verified"**, never "cleared".

---

## Part 2 — Recording what was given

### Test 5 — One flock (the daily case)
1. **Record administration**.
2. Date **today**, Type **Medication**, How given **Drinking water**,
   Reason **Vet diagnosis**.
3. Birds treated: **One flock → A1**.
4. Product **Amoxy-Test 20%**, Quantity **500** (ml).
5. Lot: leave **Earliest expiry first**. The hint shows `MED-2026-002`.
6. Save.

**Expect:**
- A toast "Administration recorded"; Administration tab shows **MA-00001**.
- Stock: **14,500 ml** usable.
- Cost = 500 ml × (1,250 ÷ 5,000 ml) = **GHC 125.00** (it came from lot 002).
- Open MA-00001: *Lots drawn: MED-2026-002*; flock A1; batch **Batch A**
  (derived, you never picked it).
- Flock A1's **production record for today** has a medication line
  *Amoxy-Test 20% 500*. If A1 had no record yet, one was made and marked
  "Medicine recorded … Production not filled in yet". It **still counts as
  missing production** on Farm Completeness and Daily Closing.

### Test 6 — Shared across batches, 60 / 40 (one stock deduction)
1. **Record administration** → **Several flocks** → tick **A1** and **B1**.
2. Share it **By %**: A1 **60**, B1 **40** (total shows 100%).
3. Product Amoxy-Test 20%, Quantity **1000** ml.
4. Check the review table: A1 **600**, B1 **400**, with estimated cost each.
5. Save.

**Expect:**
- Stock falls by **1,000 ml once** (14,500 → 13,500).
- Two lines on two flock records (A1 600, B1 400). The two costs add up
  exactly to the total.
- **Flock Health & Medicine Report** → **Medication cost → By batch**: Batch A and Batch B each carry
  their share, in the **Shared** column.

Also try **By birds** and **Type each**. The total must always equal what
you entered.

### Test 7 — Choosing a different lot
1. Record 200 ml for A2, Lot = **MED-2026-001** (not the suggested one).
2. Try to save without a reason.

**Expect:** it refuses: *"say why this lot is used instead of the one expiring
first"*. Add `Bottle already opened` and save. MA detail shows lot
**MED-2026-001** and the reason.

### Test 8 — Double click / repeated submit
Fill an administration, then click **Save** several times quickly (or save
on a slow connection).

**Expect:** **one** MA number, one stock deduction, one line per flock.

### Test 9 — Not enough usable stock
Record **99,999** ml.

**Expect:** the form says only *N ml usable*. If you force it, the server
answers **"Not enough usable … expired, quarantined and recalled lots are not
counted"**. Nothing is saved.

### Test 10 — Several products in one visit
In one administration, use **Add another product** to add a second medicine
or vitamin (any you stock).

**Expect:** one MA number, two lines, each with its own lot, quantity and
cost. The same product twice is refused.

### Test 11 — Reverse (correction)
1. Open MA-00001 → **Reverse** → reason **Wrong quantity**.

**Expect:**
- Status **Reversed**; it stays in the list (filter: Reversed / All).
- 500 ml goes back to **lot MED-2026-002**.
- The medicine line is gone from A1's record. If that record was made only to
  hold the medicine, it is deleted, so the day reads as plainly missing again.
- To correct: record it again with the right quantity.

---

## Part 3 — Expiry, quarantine and disposal

### Test 12 — Quarantine blocks use
1. **Lots & expiry** → MED-2026-001 → **⋯ → Quarantine / recall** →
   *Quarantined*, reason `Fridge was off overnight`.
2. Open **Record administration** and pick Amoxy-Test.

**Expect:** MED-2026-001 is **not offered**. Usable stock drops by that lot's
quantity. The stock row shows "+N not usable". Release it again with
**Change status → Available**.

### Test 13 — An expired lot is never suggested
For a quick test, set MED-2026-002's expiry (**Edit details**) to
**yesterday**.

**Expect:**
- The lot shows **Expired**; the overview card counts it; the bell count goes up.
- Record administration no longer offers it; the suggestion moves to MED-2026-001.
- Earlier administrations that used it **keep showing it** (history does not move).

### Test 14 — Dispose of expired stock
**⋯ → Dispose of stock** on the expired lot → Why **Expired**, quantity = all.

**Expect:**
- A **Stock Movement (MSM-…)** appears on Stock Movements, reason *Disposal*.
- Lot remaining **0**, state **Disposed**; on-hand falls by the same amount.
- The dialog said whether an expense is added:
  - **Expensed when bought** → no new expense (already in P&L).
  - **Expensed when used** → one expense = the lot's remaining value.
- **Flock Health & Medicine Report** → **Not charged to a flock** lists it as *Written off*.
- **Reverse that movement on Stock Movements** → the lot gets its stock back
  and any write-off expense is reversed.

---

## Part 4 — Vaccination planner

### Test 15 — No schedule yet
If the farm has no plan, the Planner says **"No vaccination schedule yet"**
with **Create vaccination schedule** → Flock Lifecycle.

### Test 16 — Set up a schedule
On **Flock Lifecycle → Plans**, add the national schedule or make a plan, e.g.
*Newcastle (HB1) at day 7*. On **Assignments**, assign it to **Batch A**.

**Expect:** the Planner lists A1 and A2 with due dates worked out from each
flock's start date and age. Statuses: Scheduled / Upcoming / Due / Overdue.
The **Calendar** view shows them on their days.

**Check:** stock has **not** changed. Planning never moves stock.

### Test 17 — Plan the product, then record it
1. In the Planner row, set **Planned product** to a vaccine you stock.
2. When the row is **Due/Overdue**, click **Record**.

**Expect:** the form opens with the flock and vaccine filled in. Enter the real
quantity and save. The task turns **Completed** "as MA-000xx", stock drops
once, and the Flock Lifecycle page shows it done.

Reverse that MA → the task goes back to **open**.

---

## Part 5 — Withdrawal

### Test 18 — Egg withdrawal warning on a sale
1. Record Amoxy-Test (egg withdrawal 7 days, Test 4) for **A1 today**.
2. **Sales → New sale** → eggs, flock **A1**, date today.

**Expect:** an amber box: *"still inside an egg withdrawal period … until
<today + 7>"*. You must tick **"I have checked these eggs can be sold"** to
save. It is a warning, never a block. A bird sale from A1 shows the
**meat** warning (14 days) the same way.

### Test 19 — Unknown withdrawal is "Not verified"
Give A2 a medicine with **no** withdrawal days saved.

**Expect:** Overview → Withdrawal panel and flock A2's page show **Not
verified**, "check the label or your vet". It never says safe.

---

## Part 6 — Flock Health & Medicine Report, and links

### Test 20 — Medication cost report (P&L not duplicated)
**Reports → Feed, Birds & Health → Flock Health & Medicine Report** (or the link beside the tabs on Medications & Vaccinations) → **Medication cost**, period covering the tests.

The four numbers mean different things:

| Card | Meaning | From the tests |
|---|---|---|
| Purchased | bought in the period | 3,250 |
| Consumed by flocks | given to birds, at lot cost | sum of recorded MAs |
| Written off | disposed lots | Test 14 |
| Still in stock | what is left, at lot cost | today |

**P&L check (the important one):**
- Farm on **expensed when bought** → P&L medication = the purchases only.
  Administrations add **nothing**. *Expensed on use* card = 0.
- Farm on **expensed when used** → the purchase adds nothing to P&L; each
  administration adds its cost **once** (reversal takes it back out).

Compare **Profit & Loss → Medication** before and after Test 5 to confirm.

### Test 21 — Pre-lay vs laying
**By flock** shows each flock's stage: *Pre-lay* (before its first egg),
*Laying*, or *Not laying yet*. Cost for a young flock sits in Pre-lay.

### Test 22 — Health Records link
1. **Health Records** → add an *Illness* record for A1.
2. Its row now has a **pill icon** (and on mobile *Record administration*).
   Record a treatment from it.

**Expect:** the administration shows *Health record #id*; the pill icon lists
only the administrations linked to that record. The health record itself is
unchanged. Nothing is copied.

### Test 23 — Flock health timeline
Flock A1's page → Treatment history card → **Health timeline →** (opens Flock Health & Medicine Report on that flock).

**Expect:** newest first: health records, administrations (with cost),
medicine from campaigns or the production form, vaccination tasks, mortality.

### Test 24 — Export and print
On each tab: **Export** downloads a CSV; on Flock Health & Medicine Report, **Print**
opens a printable page (vaccination record, cost by batch, withdrawal list,
and so on).

---

## Part 7 — Existing farms, permissions, alerts

### Test 25 — Existing farm, nothing re-entered
Open the page on a farm that bought medicine before this feature.

**Expect:**
- Its medicine items and real quantities appear.
- Values match **Inventory & Supply Purchases**.
- No purchase is duplicated.
- Medicine given earlier on production forms appears in the cost report and
  the flock timeline. Nothing is invented.

### Test 26 — Staff permissions
Log in as a staff member **without** "Medications & Vaccinations"
(Access Management). The menu item is hidden, and the API refuses the
endpoints when IAM enforcement is on. With **view** only, there is no Record /
Dispose / Reverse.

### Test 27 — Company isolation
Switch to another company. Its medicine, lots, MAs and schedules are separate.
Opening an MA id from company 1 while in company 2 returns nothing.

### Test 28 — Bell
Expired, expiring and quarantined lots add to the **bell** count. Farm Alerts
has a **Medicine expiry** tile that links to Medicine Stock.

---

## Quick reconciliation checks (do after any test)

| Check | Where | Must be true |
|---|---|---|
| On hand = lots | Medicine Stock → product usable + not-usable | equals **Inventory** on-hand (for the test product; a few old items already differed before this feature, from older Stock Movements decreases that never touched lots) |
| One deduction | Stock Movements / production record | one line per flock per administration |
| Cost adds up | MA detail | flock costs sum to the line total |
| No extra expense | Profit & Loss → Medication | follows your bought/used setting only |

## If something fails
- **"Could not load medicines"** → the Farm API is the old build; rebuild it.
- **"… not an active flock on <date>"** → the flock is closed, not arrived,
  or the date is before its start.
- **"… has more than one production record on this date"** → fix the
  duplicate record first.
- **"Not enough usable …"** → stock is expired, quarantined or used up on
  that date. Check Lots & expiry, or the date (backdated entries use the lots
  usable on that day).
