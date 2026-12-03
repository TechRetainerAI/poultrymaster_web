# Partnership & Capital — how to test it

Page: **Sales, Expenses & Money → Money → Partners & Capital** (`/generic-partners`)

This guide walks through the feature with the customer's own example: three
partners fund one government contract, trade, share the profit, and take some
of it out. Each test says what to do, what you should see, and where to check
that nothing was counted twice.

The one rule behind every check: **a partner's money is recorded once, as an
Owner Money entry.** Cash, Cash Flow and the partner's account all read that
same entry. Sharing profit moves no money and adds no expense.

## Before you start

1. Migrations **545, 546, 547, 548, 549, 550** are applied (done on dev,
   2026-12-02).
2. The **Farm API is rebuilt** (a restart is not enough; the old build has no
   `partners` endpoints and the page shows "Could not load partners").
3. Log in as the **owner** of a **Generic** company (any industry). Use a
   test company: these tests post real cash.
4. The company has one **cash account** with nothing in it, or note its
   balance first. We call it **Bank**.
5. **Projects & Contracts** is on (Business Features). Part 4 needs it; the
   rest also works without it.

Keep a second tab open on **Owner Money**, **Cash Flow** and **Profit & Loss**
to cross-check.

> **Profit used for sharing.** The Generic P&L counts stock twice: once when
> bought (*Inventory purchases*) and again when sold (*Cost of goods sold*).
> Profit sharing leaves the *Inventory purchases* line out, so stock is counted
> once. Every allocation preview shows that amount as **"Inventory purchases
> left out"**. The company P&L page itself is unchanged, so in this guide the
> P&L shows a different profit from the shared one. That is expected.

---

## Part 1 — Switch it on and register partners

### Test 1 — Off by default, nothing changes
Open **Business Features**.

**Expect:** a new group **Partnership & Capital** with **Partnership &
Capital Management** switched **off**. The menu has no *Partners & Capital*,
Owner Money looks exactly as before, and no report changed.

### Test 2 — Switch it on
Turn **Partnership & Capital Management** on and **Save**.

**Expect:** **Money → Partners & Capital** appears, and **Reports → Financial**
gets **Partnership Reports**. Owner Money's *Record contribution* dialog now
has a **Partner (optional)** picker.

> **Setup** on the Partners & Capital page opens an 8-step wizard. You can do
> the whole guide from the wizard or from the tabs; both use the same screens.

### Test 3 — Register three partners
**Partners** tab → **Register partner**, three times:

| Name | Type | Role |
|---|---|---|
| `Partner A` | Individual | Managing partner |
| `Partner B` | Individual | Investor |
| `Partner C` | Organization | Investor |

**Expect:**
- Codes **PTR-0001, PTR-0002, PTR-0003**.
- A toast says no login or access was created.
- Registering `partner a` again is refused: *"A partner called … already exists."*

### Test 4 — Profit-sharing agreement (ownership is separate)
**Profit Sharing** tab → **New agreement**:

| Field | Value |
|---|---|
| Name | `Company 50/30/20` |
| Applies to | The whole company |
| How profit is shared | Fixed percentages |
| Effective from | **1 January this year** |
| Partner A | Ownership **60**, Profit **50** |
| Partner B | Ownership **30**, Profit **30** |
| Partner C | Ownership **10**, Profit **20** |
| Losses shared the same way | on |

1. First try Profit **50 / 30 / 10**.

   **Expect:** *"Profit shares add up to 90%. They must total exactly 100%."*
   and Save is disabled. Fix C to **20**.
2. **Save draft**, then **Approve**.

**Expect:**
- The card is marked **Approved · in force today**.
- On the Overview table, ownership (60/30/10) and profit share (50/30/20) are
  different. They are set separately.
- An approved agreement has no **Edit**, only **New version**.

---

## Part 2 — Money in

### Test 5 — Three contributions to the contract (one record each)
Create a project first if you have none: **Projects & Contracts → New**,
name `Government Supply Contract`.

Then **Record contribution**, three times. Project = Government Supply Contract
each time:

| Partner | Amount | Into | Date | Approve now |
|---|---|---|---|---|
| Partner A | 100,000 | Bank | early this year | on |
| Partner B | 60,000 | Bank | same | on |
| Partner C | 40,000 | Bank | same | **off** (save draft) |

**Expect:**
- After C, the toast says **Saved as a draft**: **Bank went up by 160,000
  only**, and C's row says **Draft**.
- **Contributions** tab → C's row → **Approve** → Bank now **+200,000**.
- **Owner Money** shows **three** contribution rows, each with the partner's
  name and *Capital contribution*. There are not six.
- **Cash Flow** shows **200,000 financing in**, once.
- **Profit & Loss** revenue is **unchanged**. Capital is not revenue.
- **👁 (impact)** on a row: Cash +100,000 · Cash flow Financing · P&L *No
  effect* · Partner A Capital +100,000 · project Government Supply Contract.

### Test 6 — Record from Owner Money instead (same engine)
**Owner Money → Record contribution** → pick **Partner A** in the *Partner*
field → 1,000 → Save.

**Expect:** it appears on **Partners & Capital → Contributions** too, as one
row. **Reverse** it from either page (reason `test`): the 1,000 leaves Bank
once and Partner A's capital drops by 1,000. Continue with A at **100,000**.

### Test 7 — Draft and approval rights
Log in as a staff member who has **Partner Contributions & Withdrawals →
create** but not **approve** (Staff Page Access). Record a contribution with
*Approve now* switched on.

**Expect:** it is saved as **Draft**, because the switch is ignored without
approval rights. No cash moves until the owner approves it.

---

## Part 3 — Trade, then share the profit

### Test 8 — Buy, sell and pay costs on the contract
Record all three with **Project = Government Supply Contract**, all fully paid
from Bank:

| What | Where | Amount |
|---|---|---|
| Purchase of stock | Inventory & Supply Purchases | **200,000** |
| Sale of that stock | Sales → New sale | **350,000** (cost of the stock sold: 200,000) |
| Delivery cost | Expenses | **30,000** |

**Expect:** Bank = 200,000 − 200,000 + 350,000 − 30,000 = **320,000**.

### Test 9 — Calculate the project allocation
**Profit Allocations** → **Calculate allocation**:
- Share the profit of **One project / contract** → Government Supply Contract
- Period **This year to date**
- **Preview**

**Expect:**

| Card | Value |
|---|---|
| Unshared result | **120,000** (350,000 − 200,000 COGS − 30,000) |
| Inventory purchases left out | **200,000** |
| To partners | **120,000** |

| Partner | Share | Amount |
|---|---|---|
| Partner A | 50% | **60,000** |
| Partner B | 30% | **36,000** |
| Partner C | 20% | **24,000** |

**How the result is made up** lists *Inventory purchases* struck through as
*not counted*.

**Save for approval.**

**Expect:**
- **ALC-0001 · Draft**.
- Overview → *Pending allocations* = 1.
- Partner balances have **not** changed yet; statements list it under
  *Pending — not in the balance*.

### Test 10 — Approve it
Open ALC-0001 → **Approve**.

**Expect:**
- Profit allocated: A **60,000**, B **36,000**, C **24,000**.
- Bank still **320,000**: allocating profit moves no money.
- **Profit & Loss** has no new line.
- **Approve** again (double click) does nothing more.

### Test 11 — The same profit is never shared twice
1. **Calculate allocation** → **The whole company**, same period → **Preview**.

   **Expect:** *Already shared* **120,000**, *Unshared result* **0**, and
   *"There is no unshared profit or loss in this period."* Saving is refused.
2. Calculate the project again for **March** only.

   **Expect:** refused the same way.

### Test 12 — Distribute part of the profit
**Distributions** → **Prepare distribution**:
- From allocation **ALC-0001** → **Fill**, then change the amounts to
  A **20,000**, B **10,000**, C **0**
- Pay from **Bank**
- **Save draft**

**Expect:** the liquidity box shows cash, money customers owe, money owed to
suppliers, payroll and undistributed profit.

Open **DIS-0001** → **Pay now** on → **Approve & pay**.

**Expect:**
- **DIS-0001 · Paid**, two lines **Paid**.
- Bank **290,000**.
- **Owner Money** has **two** new *Profit distribution* rows (A 20,000,
  B 10,000).
- **Cash Flow**: 30,000 financing out.
- **Profit & Loss**: no expense added.
- **Pay all unpaid** again pays nothing twice.

### Test 13 — The customer's table
**Overview → Partner financial summary**:

| Partner | Capital contributed | Allocated profit | Withdrawals & distributions | Account balance |
|---|---|---|---|---|
| Partner A | 100,000 | 60,000 | 20,000 | **140,000** |
| Partner B | 60,000 | 36,000 | 10,000 | **86,000** |
| Partner C | 40,000 | 24,000 | 0 | **64,000** |
| **Total** | **200,000** | **120,000** | **30,000** | **290,000** |

**Check:** Bank = **290,000** = total balances. That match only happens
because this example has nothing else; normally stock, debts and equipment
make them differ (see the note under the table).

### Test 14 — Partner statement
**Statements** → Partner A, this year:

| Date | Type | Increase | Decrease | Balance |
|---|---|---|---|---|
| … | Capital contribution | 100,000 | | 100,000 |
| period end | Profit allocated | 60,000 | | 160,000 |
| … | Profit distribution | | 20,000 | 140,000 |

**Expect:**
- Closing **140,000**.
- Each *Source* link opens the impact view of that record.
- **CSV** and **PDF** download the same rows; **Print** prints it.

---

## Part 4 — Projects and filters

### Test 15 — Project filter everywhere
At the top of Partners & Capital, set **Project** = Government Supply
Contract, then **General company activity**.

**Expect:**
- **Project:** the same 290,000 (all money in this example was project money).
- **General:** every balance **0**.
- The statement, the Contributions list, the charts and the reports follow
  the same filter.

### Test 16 — Contribution split across projects
Create a second project `Project Two`. Record a Partner A contribution of
**10,000** → **Split**: Project One **6,000**, Project Two **3,000**, the rest
General.

**Expect:**
- Owner Money: **one** row of 10,000.
- Bank +10,000 **once**.
- Filtering by each project shows **6,000 / 3,000 / 1,000 (General)**.

Reverse it afterwards to keep the numbers above.

### Test 17 — Project tab on the contract
**Projects → Government Supply Contract → Partners** tab.

**Expect:**
- Project result to date **120,000**, Not yet shared **0**.
- The partner positions table totals **290,000**.
- **Edit participants**: add the three partners with committed capital
  **A 120,000 · B 60,000 · C 50,000**.
  - **Expect:** Committed 230,000, Contributed 200,000, *30,000 still to come*.
  - Cash and capital **unchanged**: a commitment is only a promise.

### Test 18 — Different ratios on another project
Project Two → Partners tab → **Use this project's own agreement** → add an
agreement *A 20 / B 50 / C 30* from today → Approve. Record a small sale on
Project Two, then calculate a project allocation for it.

**Expect:** it is shared **20/30/50 for Project Two** while the company
agreement stays 50/30/20.

### Test 19 — Forecast (never posted)
Project tab → **Forecast profit sharing** → Expected revenue **500,000**,
cost **350,000** → **Estimate**.

**Expect:**
- Estimated **150,000** → A 75,000 · B 45,000 · C 30,000, each marked
  **estimated**.
- Balances and cash **unchanged**.

---

## Part 5 — Withdrawals, losses, corrections

### Test 20 — Capital withdrawal and its limits
**Record withdrawal** → Partner C → *Capital withdrawal*:
1. **150,000**. The form warns: *"This is 110,000.00 more than the partner's
   capital balance (40,000.00)…"* and asks for a reason.
2. **400,000** with a reason. Refused: *"Not enough money in the cash
   account…"* (unless Bank allows overdraft).
3. **5,000**, no reason.

**Expect:** step 3 posts: Bank −5,000, C's capital 35,000. Then reverse it
(**Withdrawals** tab → Reverse).

### Test 21 — A loss is shared too
Record a **General** (no project) expense of **10,000** later this month, then
calculate a **whole company** allocation for the year.

**Expect:**
- *Unshared result* **−10,000**, General only (the project days are already
  shared).
- After approving: losses A 5,000 · B 3,000 · C 2,000.
- No new expense and no cash movement.

### Test 22 — Figures change after approval
Add a backdated **10,000** sale on the contract, dated inside the ALC-0001
period.

**Expect:**
- Profit Allocations shows **"Figures changed after approval"**: ALC-0001
  moved by **10,000**.
- ALC-0001 itself is unchanged.
- **Calculate correction** → approve → A +5,000, B +3,000, C +2,000 as a
  separate **Correction of ALC-0001**.

### Test 23 — Reversing an allocation that was paid out
Open ALC-0001 → **Reverse**.

**Expect:** refused: *"Profit from this allocation was paid out in
DIS-0001… reverse those distribution payments first, or post a correction."*
Paid money is never taken back automatically.

### Test 24 — Retained profit
Calculate a company allocation for a new period with **Keep in the company
(retained)** = part of the profit.

**Expect:**
- Only the rest is shared.
- *Retained profit* on Overview goes up.
- **Release retained profit** later shares it (saved for approval). Releasing
  more than is retained is refused.

---

## Part 6 — Loans, opening balances, exit

### Test 25 — Partner lends to the company
**Loans (Financing) → New loan** → *Lent by a partner?* = Partner B, 50,000.

**Expect:**
- It appears on Partners & Capital → **Partner Loans → Borrowed from
  partners**.
- B's capital and profit share are **unchanged**; Overview shows it under
  *Loans owed to partners*.

### Test 26 — Company lends to a partner
**Partner Loans → Lend to a partner** → Partner C, 5,000, approve.

**Expect:**
- Bank −5,000.
- *Partner owes company* 5,000.
- C's account balance **unchanged**.
- A **Repayment** of 2,000 leaves 3,000 outstanding. Repaying more than is
  outstanding is refused.

### Test 27 — Linking older Owner Money (existing companies)
On Owner Money, record an ordinary contribution (no partner) of 7,000. Then
**Link older Owner Money** → tick it → Assign to Partner A → **Preview** →
**Apply**.

**Expect:**
- Bank and Cash Flow are **unchanged** (nothing reposted).
- A's capital +7,000.
- Linking it again to **Partner B** asks for a reason.
- **History** records both changes.

### Test 28 — Opening balance without double counting
**Setup → Opening balances** → Partner D (register one) → cutoff **last
31 December**, capital 50,000.

**Expect:**
- No cash posted.
- Recording or linking any D Owner Money dated **on or before** the cutoff is
  refused: *"…opening balance already covers everything up to…"*.

### Test 29 — Partner exit
Partner D → **Status / exit** → *Exited*, exit date, agreed settlement 50,000,
reason.

**Expect:**
- D can no longer contribute; only **Settlement** payments are allowed.
- D stays in every report and statement.

---

## Part 7 — Reports, permissions, switching off

### Test 30 — Partnership Reports
**Reports → Partnership & capital**.

**Expect:**
- There are 15 reports (capital summary, balances, statement, allocations,
  distributions, undistributed profit, retained profit, three project
  reports, loans, commitments, agreement history, reconciliation,
  performance).
- Each one filters by date, partner and project, and exports CSV / PDF.
- **Profit allocation reconciliation**: *Result = shared in project runs +
  shared in company runs + unshared*.

### Test 31 — Staff permissions
A staff member with **Owner Money** access but **no** Partners & Capital
access:

**Expect:**
- No *Partners & Capital* menu.
- Reversing a partner's row on Owner Money is refused: *"This is a
  partner's money…"* (when IAM enforcement is on).
- A staff member with **Partners & Capital** but not **Partner Balances**
  sees the register without any amounts.

### Test 32 — Company isolation
Switch to another company. None of these partners, allocations or loans
appear. Opening a partner id from company 1 while in company 2 returns
*"That partner was not found in this company."*

### Test 33 — Switching off
1. With a **draft** allocation open, switch the module off in Business
   Features.

   **Expect:** refused: *"…can't be switched off yet: 1 draft allocation(s)…"*
2. Cancel the draft, then switch off again.

   **Expect:** the menu item goes. The page still opens **read-only**, with a
   banner, and statements still work.
3. Switch back on.

   **Expect:** everything is as it was. **History** shows *Module Disabled /
   Module Enabled*.

---

## Quick reconciliation checks (do after any test)

| Check | Where | Must be true |
|---|---|---|
| One record per payment | Owner Money | one row per partner contribution, withdrawal or distribution — never a copy |
| Cash once | Cash account / Cash Flow | moves only on contributions, withdrawals, distributions, loans — never on allocations |
| Profit unchanged | Profit & Loss | contributions, allocations and distributions add no revenue or expense |
| Shares add up | Allocation detail | partner lines total the group result to the cent |
| Statement = balance | Statement closing | equals the partner's balance on Overview (same filter) |
| Nothing shared twice | Reconciliation report | shared in project runs + company runs + unshared = result |

## If something fails
- **"Could not load partners"** → migrations 545–550 not applied, or the Farm
  API is the old build; rebuild it.
- **"No approved profit-sharing agreement covers <date>…"** → approve an
  agreement that starts on or before that date (or before the earliest sale
  in the period).
- **"The figures changed since this allocation was previewed…"** → another
  allocation was approved or a transaction changed; press **Recalculate**,
  review, then approve.
- **"Partnership & Capital is switched off…"** → turn it on in Business
  Features (history stays readable while off).
- **The P&L profit differs from the shared profit** → expected; the P&L counts
  stock twice (see *Profit used for sharing* above).
