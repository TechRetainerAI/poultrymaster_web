# Advanced Inventory Tracking: hands-on test guide

This is one worked example that runs through everything built in migrations 701–716, in an order
where each step sets up the next. Use a **test Generic company**. Every step says what to do and
what you should see. Tick the box when it matches. If it doesn't match, write down the screen, what
you clicked and the message, then move on.

The same three products, one supplier and one customer are used all the way through, so do the
sections in order.

---

## 0. Before you start

- [ ] Log in and switch to your test **Generic** company.
- [ ] Have one cash account with enough money in it (at least GHS 20,000). In this guide it's called **Main Cash**.
- [ ] Create a supplier **Test Supplier** and a customer **Test Customer**.
- [ ] Open a second browser tab on the same company. You'll need it for the "two people at once" test (step 5.3).

The menu item **Batches & Individual Items** only appears once a product uses Batch or Serial tracking.

---

## 1. Products and their tracking method

Go to **Products** and create three inventory products (not services).

| Product | Unit | Selling price | Inventory Tracking Method | Settings |
| --- | --- | --- | --- | --- |
| Test Cement | bag | 15 | **Quantity** (the default) | none |
| Test Syrup | bottle | 20 | **Batch** | Require a batch / lot number ✔, Require an expiry date ✔, Suggest batches on sales by **FEFO**, Stop expired stock being sold ✔ |
| Test Phone | unit | 1,500 | **Serial** | Label shown on screens **IMEI**, Must be unique across **Company** |

- [ ] **1.1** All three save. Test Syrup and Test Phone show their tracking method on the Inventory page.
- [ ] **1.2** The **Batches & Individual Items** menu item now appears.
- [ ] **1.3** *Can't change the method with stock on hand* (check this after step 2): edit Test Cement and try to switch it to Batch. Expected: it is refused, and you're told to use the conversion instead.

---

## 2. Purchases

### 2.1 Quantity product on credit (proves old behaviour is unchanged)

New purchase from Test Supplier: **Test Cement, 100 bags at 10.00**, amount paid **0**. Save, then Approve.

- [ ] Stock of Test Cement = **100**.
- [ ] The purchase shows **1,000.00 owed** to Test Supplier.
- [ ] Nothing about batches or serial numbers appears anywhere for cement.

### 2.2 Batch product, first purchase

New purchase: **Test Syrup, 200 bottles at 5.00**, paid **1,000** from Main Cash.
Under the line, open the batch editor, choose **New batch**, and enter:

| Batch / lot no. | Expires | Quantity |
| --- | --- | --- |
| B001 | 30 Jun 2027 | 200 |

- [ ] **2.2a** Leave the batch out and click Approve. Expected: refused, saying which line needs its batch.
- [ ] **2.2b** With the batch filled in, Approve works. Stock of Test Syrup = **200**.

### 2.3 Batch product, second purchase (one batch can hold two costs)

New purchase: **Test Syrup, 150 bottles**, paid in full from Main Cash, with **two** batch rows:

| Batch | Expires | Quantity | Cost each |
| --- | --- | --- | --- |
| B001 (choose the existing batch) | | 100 | 5.50 |
| B002 (new) | 31 Jan 2028 | 50 | 6.00 |

Line total = 100 × 5.50 + 50 × 6.00 = **850.00**.

- [ ] Approve works. Stock of Test Syrup = **350**.
- [ ] Under **Batches & Individual Items → Batches**: B001 on hand **300**, B002 on hand **50**.
- [ ] Open B001. Its costs show **two layers**: 200 @ 5.00 and 100 @ 5.50.

### 2.4 Serial product: draft can be incomplete, approval cannot

New purchase: **Test Phone, quantity 5**. Open **IMEI**s under the line and enter:

| IMEI | Cost |
| --- | --- |
| IMEI-1001 | 900 |
| IMEI-1002 | 1,000 |
| IMEI-1003 | 1,100 |
| IMEI-1004 | 1,200 |
| IMEI-1005 | 1,300 |

Total **5,500**, paid **5,500** from Main Cash.

- [ ] **2.4a** *Duplicate check*: type IMEI-1001 twice in the list. Expected: flagged "Entered more than once in this list." Fix it.
- [ ] **2.4b** *Incomplete draft*: enter only the first 3 IMEIs and **Save** as a draft. Expected: the draft saves and shows 3 of 5 entered.
- [ ] **2.4c** Click Approve with only 3 entered. Expected: refused, saying the line still needs 2 items.
- [ ] **2.4d** Enter all 5 and Approve. Stock of Test Phone = **5**. **Individual items** lists five phones, each "In stock".
- [ ] **2.4e** *Unique across the company*: start another purchase and type IMEI-1002. Expected: flagged as already recorded.

---

## 3. Sales

### 3.1 Quantity sale (unchanged)

Sell **30 Test Cement at 15.00** to Test Customer, paid in cash. Approve.

- [ ] Cement stock **70**. Cost of goods for the sale = **300.00** (30 × 10).

### 3.2 Batch sale picks by expiry, and costs follow the layers inside the batch

New sale: **Test Syrup, 220 bottles at 20.00**. Open the batch picker on the line.

- [ ] **3.2a** The suggestion is **B001 × 220**, because B001 expires first (FEFO).
- [ ] **3.2b** Keep it and approve. In the sale's **Transaction effects**, cost of goods = **1,110.00** (200 × 5.00 + 20 × 5.50).
- [ ] **3.2c** The sale page shows "Batch B001 × 220 · exp 30 Jun 2027" under the line, and never a cost.
- [ ] B001 now has **80**, B002 **50**.

### 3.3 Blocked batch can't be sold

**Batches & Individual Items → Batches** → open **B002** → **Block batch**, with the reason "Quality check".

- [ ] **3.3a** New sale of 5 Test Syrup with **B002** chosen → Approve. Expected: refused, "B002 is blocked (Quality check)…".
- [ ] **3.3b** Release B002. The same sale now approves (B002 → 45). If you'd rather keep B002 at 50, cancel that draft instead; the rest of this guide assumes **45**.

### 3.4 Serial sale: exact cost of the exact phone

New sale: **Test Phone, 1 at 1,500.00**. Choose **IMEI-1002** in the picker. Approve.

- [ ] **3.4a** Without choosing a phone, Approve is refused, asking you to choose which item.
- [ ] **3.4b** After choosing it, cost of goods = **1,000.00** (that phone's own cost, not an average). Profit **500**.
- [ ] **3.4c** IMEI-1002 now shows **Sold** with the customer's name. Phone stock **4**.

---

## 4. Returns to the supplier (new in 714)

Open each purchase from step 2 (**Purchases → the purchase**) and click **Return to supplier**.

### 4.1 Quantity, on credit: the amount owed goes down

Purchase from step 2.1 (cement). Return **20 bags**, keep the default "Keep as supplier credit", reason "Wet bags". Click **Check**.

- [ ] **4.1a** It shows 70 still in stock from this purchase. Typing 71 turns the quantity red and Check stays disabled.
- [ ] **4.1b** The preview reads "200.00 back from the supplier. 200.00 comes off what is owed on this purchase." No supplier credit is created.
- [ ] **4.1c** **Post return**. Cement stock **50**. The purchase now owes **800.00**. The purchase page lists return **GSR-0000x** under "Returned to the supplier".

### 4.2 Serial, already paid: becomes supplier credit

Purchase from step 2.4 (phones). Tick **IMEI-1003** only, keep "Keep as supplier credit", reason "Screen fault". Check, then Post.

- [ ] **4.2a** The preview says **1,100.00** back (the line's average price: 5,500 ÷ 5). Because the purchase was fully paid, all of it becomes **supplier credit**.
- [ ] **4.2b** IMEI-1003 now shows **Returned to supplier** and is no longer in stock. Phone stock **3**.
- [ ] **4.2c** Test Supplier's balance or payments page shows **1,100.00 credit** available. Cash Flow does **not** show 1,100 coming in (no cash moved).

### 4.3 Undo a return

On the same purchase, under "Returned to the supplier", click **Undo** on that return, reason "Supplier repaired it".

- [ ] IMEI-1003 is back **In stock** at the same cost 1,100. Phone stock **4**. The supplier credit is gone.

### 4.4 Batch, paid: refund into a cash account

Purchase from step 2.3 (syrup). On the batch line, put **10** against **B002**. Choose **Supplier refunds it into → Main Cash**, reason "Damaged in transit". Check, then Post.

- [ ] **4.4a** The preview shows **60.00** refunded into Main Cash (10 × 6.00).
- [ ] **4.4b** Main Cash goes up by **60.00**. B002 on hand **35**.

### 4.5 A purchase with a return can't be fully reversed

On the cement purchase (step 2.1), click **Reverse**.

- [ ] Expected: blocked, saying goods were returned to the supplier and the return must be undone first.

---

## 5. Stock movements, and two people selling at once

### 5.1 Write-off of one batch, then reversal

**Stock Movements** → manual movement → **Remove**: Test Syrup, quantity 5, batch **B001**, reason **Damaged**. Post.

- [ ] B001 **75**. The movement row reads "Batch B001 × 5".
- [ ] Reverse that movement. B001 is back to **80**, the same batch (never another one).

### 5.2 Opening stock for a phone you already owned

**Add inventory → Opening inventory**: Test Phone, 1 item, IMEI **IMEI-2001**, cost 700, cost source **Estimated**.

- [ ] Phone stock **5**. IMEI-2001 appears, and its cost is labelled **Estimated**.

### 5.3 Two people sell the same phone at once

In tab 1, create a draft sale of **IMEI-1003**. In tab 2, create another draft sale of **IMEI-1003**.
Approve in tab 1, then approve in tab 2.

- [ ] Tab 1 approves. Tab 2 is refused with **"No longer in stock: IMEI-1003. It was sold or used by another entry; choose another item."**
- [ ] Cancel tab 2's draft. Phone stock **4**.

---

## 6. Customer orders: reserving an item or a batch (new in 715)

### 6.1 Reserve a phone

New customer order for Test Customer: **Test Phone × 1**. Confirm it. On the order page, choose **IMEI-1001** on the line.

- [ ] Toast "Items reserved for this order". IMEI-1001 shows **Reserved for order #n**.
- [ ] **6.1a** *Can't write it off*: Stock Movements → Remove → Test Phone, IMEI-1001, reason Damaged. Expected: refused, "IMEI-1001 is reserved for customer order #n. Take it off the order first."
- [ ] **6.1b** *Can't send it back*: on the phone purchase, Return to supplier. IMEI-1001 is greyed out, marked "(reserved for an order)".
- [ ] **6.1c** *Can't reverse the purchase*: Reverse on the phone purchase is blocked because IMEI-1001 is reserved.
- [ ] **6.1d** *Another customer can't buy it*: a plain sale of IMEI-1001 is refused as reserved.

### 6.2 Reserve part of a batch

New order for Test Customer: **Test Syrup × 30**. Confirm. Choose **B002 × 30** on the line. B002 has 35.

- [ ] Toast "Batch quantities reserved for this order".
- [ ] **6.2a** A plain sale of **10** from **B002** is refused: "B002 has 30 reserved for customer order #n; only 5 can be taken."
- [ ] **6.2b** A plain sale of 10 syrup with **no batch chosen** approves and takes **B001**, skipping the held B002 bottles.
- [ ] **6.2c** Turn the order into its sale in the usual way, without choosing a batch. It takes **B002 × 30**, and the reservation is used up.

### 6.3 Cancel releases

Cancel the phone order from 6.1.

- [ ] IMEI-1001 is **Available** again, and 6.1a's write-off would now be allowed (don't post it).

---

## 7. Deliveries: say which items came back (new in 715)

1. Create a delivery run and load **Test Phone × 2**. On the loading line choose **IMEI-1004** and **IMEI-1005**, then mark it Loaded.
2. Record the driver's return: **1 sold, 1 returned**. Leave it as a **Draft**.
3. In **Return reconciliation**, under Test Phone, click **Choose the items** and tick **IMEI-1005** (it came back). Save.

- [ ] **7a** The line reads "Came back: IMEI-1005".
- [ ] **7b** Ticking both phones is refused: at most 1 can have come back.
- [ ] **7c** Approve the return. **IMEI-1004 = Sold**, **IMEI-1005 = In stock**. Before 715, the system chose for you.
- [ ] **7d** Repeat with syrup if you like: load 20, 15 sold and 5 back, and choose the batch the 5 came back to.

---

## 8. Internal use

New internal use: **Test Syrup × 2** (no batch chosen) and **Test Phone × 1**.

- [ ] Posting with no phone named is refused: "tracked item by item. Choose the items used".
- [ ] Choose **IMEI-2001** and post. Syrup is taken from the earliest-expiring batch. IMEI-2001 shows **Consumed**, not Sold.

---

## 9. Production (serial output is new in 715)

Edit Test Phone and Test Syrup and enable **Use in Production**.

- [ ] **9.1** Record production: Test Phone, quantity **2**, unit cost 800. An **Items produced** box appears. Enter `IMEI-3001` and `IMEI-3002`, one per line. It shows "2 of 2 entered". Save.
  Expected: phone stock +2, and both IMEIs listed In stock at cost 800 each.
- [ ] **9.2** With quantity 2 but only one IMEI entered, it is refused: "Enter one identifier per item".
- [ ] **9.3** Record production: Test Syrup 30, batch number auto-filled (PROD-…). A new batch with that number holds **30**.
- [ ] **9.4** Reverse the phone production record. IMEI-3001 and IMEI-3002 leave stock again.

---

## 10. Tills

- [ ] **10.1 Main POS**: add Test Phone. A picker appears under the line. Completing without choosing is refused. Choose IMEI-1005 and complete.
- [ ] **10.2 Pharmacy till** (only if Test Syrup is set up as a medicine): add the syrup. The batch picker appears under the line.
  Leaving it unpicked sells by earliest expiry. Picking B001 × 3 for a line of 2 is refused ("the batches chosen add up to 3, the line sells 2").
- [ ] **10.3 Clothing till** (only if you have a tracked clothing item): same behaviour as 10.2 and 10.1.

---

## 11. Invoices (new in 715)

Open **Invoice documents** and generate an invoice for the syrup sale from step 3.2 and the phone sale from step 3.4.

- [ ] The syrup line shows "B001 × 220 · exp 30 Jun 2027". The phone line shows "IMEI-1002". No costs appear anywhere on the invoice.

---

## 12. Corrections, import, traceability

- [ ] **12.1 Correct an identifier**: Batches & Individual Items → open **IMEI-1001** → **Correct an identifier** → new value `IMEI-1001A`, reason "Typo".
  The same item keeps its history, and the change is listed under **Identifier corrections**. Change it back the same way.
- [ ] **12.2 Opening import**: **Import opening inventory** → download the template → add two rows, then preview and post.
  Use one phone `IMEI-4001` cost 650, and one syrup batch `B010` with 12 bottles, expiry 2028-06-30.
  A row with an IMEI that already exists is flagged in the preview and nothing posts until it's fixed. After fixing it, both rows post together.
- [ ] **12.3 Recall trace**: open batch **B001**. It lists every sale, customer, write-off and return that used it.
- [ ] **12.4 Item history**: open **IMEI-1003**. Its history shows purchase → returned to supplier → return undone → sold (step 5.3).

---

## 13. Final checks

- [ ] **13.1** **Batches & Individual Items → Tracking check** shows **no issues**. Stock totals, batch totals and item counts agree.
- [ ] **13.2** Stock on the Inventory page agrees with the batches and items (expected **if every step above was done**):

| Product | Stock |
| --- | --- |
| Test Cement | 50 |
| Test Phone | in stock: IMEI-1001, IMEI-4001 (plus any you didn't sell) |
| Test Syrup | the sum of its batches on the Batches tab |

- [ ] **13.3** P&L, Cash Flow and supplier balances look right:
  - Main Cash shows the 60.00 refund from step 4.4.
  - Test Supplier owes 800.00 on cement.
  - No cash appears for the 1,100.00 credit, which was undone anyway.
- [ ] **13.4** A plain cement sale and purchase still behave exactly as before.

---

## Known limits (expected, not bugs)

- A part return to the supplier does not lower **input tax** in Tax Management. The amount owed, the expense and the stock are right.
- When you edit the batches on an order again, the picker counts that order's own held amount as unavailable.
- Clothing bales, the industry sale and electronics repair refuse batch or serial products, with a message.
- Identifier matching ignores spaces and capitals but not hyphens, so `AB-12` and `AB12` are different items.
- Quantity purchase lines still cost at unit cost × quantity, ignoring discounts and inclusive tax. This is how it worked before, and it's waiting for your decision.

## When something fails

Note the step number, the screen, what you clicked and the exact message. A screenshot helps. Send me the list and I'll fix them in order.
