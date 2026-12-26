# Additional Inventory Costs (landed cost): hands-on test guide

This is one worked example that runs through what migrations 717–720 added: shipping, duty,
clearing and similar costs added to stock you already bought. The steps are in order and each one
sets up the next. Use a **test Generic company**. Every step says what to do and what you should
see. Tick the box when it matches. If it doesn't, write down the screen, what you clicked and the
message, then move on.

The numbers are chosen so every expected figure can be checked by hand.

---

## 0. Before you start

- [ ] The Farm API has been rebuilt and restarted (there is a new controller). Log in again.
- [ ] Switch to your test **Generic** company.
- [ ] Have one cash account with at least GHS 20,000 in it. This guide calls it **Main Cash**.
- [ ] Create two suppliers: **Goods Supplier** (who sells you the stock) and **Shipping Co** (who charges the freight).
- [ ] Create one customer: **Test Customer**.
- [ ] Go to **Financial Settings** and set inventory cost recognition to **Deferred**, so stock cost waits until the stock is sold. Step 5 uses one product set to "Expense at purchase" on purpose.
- [ ] On the same page you should now see two new cards: **Additional inventory costs** (a switch, off) and **Books locked up to** (shows "Not locked").

---

## 1. Cost on stock you still fully own

### 1.1 Set up

- Create product **Test Tiles**, unit **box**, selling price 20, Quantity tracking.
- New purchase from **Goods Supplier**: Test Tiles, **100 boxes at 10.00**, paid **0**. Approve.
- [ ] Stock = 100 and stock value = **1,000.00**.
- [ ] Goods Supplier is owed **1,000.00**.

### 1.2 Preview first

Go to **Deferred Inventory Costing** and click **Add inventory cost**.

- Cost date: today. Kind of cost: **Shipping & Freight**. Charged by: **Shipping Co**. Invoice: **BL-001**.
- Amount (before tax): **200**. Paid now: **0**.
- Under "Which stock is it for?": search **Test Tiles** and open it. On the **Purchases** tab, tick the purchase you just made.
- How to share it: **By quantity**.

- [ ] **1.2a** The right side shows **Added to stock 200.00** and **Recognised now 0.00**.
- [ ] **1.2b** **Owed to supplier 200.00** and **Cash out now 0.00**.
- [ ] **1.2c** The line shows cost **1,000.00 → 1,200.00**, and 100 left / 0 gone.
- [ ] **1.2d** Close the dialog without recording. The stock value of Test Tiles is still **1,000.00**, because a preview writes nothing.

### 1.3 Record it

Open the dialog again with the same entries and click **Record cost**.

- [ ] **1.3a** The toast says **IC-00001 recorded** (or the next number) and "200.00 went into stock".
- [ ] **1.3b** Stock value of Test Tiles = **1,200.00**, which is **12.00 per box**.
- [ ] **1.3c** The purchase's own expense is unchanged, and Goods Supplier is still owed **1,000.00**.
- [ ] **1.3d** **Supplier Balances**: Shipping Co is owed **200.00**, and the bill shows as "Shipping & Freight".
- [ ] **1.3e** Deferred Inventory Costing → **Additional costs** shows IC-00001, status **Deferred**, still deferred 200.00, recognised 0.00, owed 200.00.
- [ ] **1.3f** Profit & Loss for today does **not** show the 200, because nothing is sold yet.

### 1.4 A sale after the cost uses the new cost

Sell **10 boxes** of Test Tiles to Test Customer at 20. Approve.

- [ ] Cost of goods sold for that sale = **120.00** (10 × 12.00, not 10 × 10.00).
- [ ] IC-00001 now shows status **Partly recognised**: 20.00 recognised and 180.00 still deferred.

### 1.5 Pay the shipping bill later

In **Supplier Balances**, pay Shipping Co **200** from Main Cash against the IC-00001 bill.

- [ ] Main Cash goes down by 200 and the payment appears in Cash Flow.
- [ ] IC-00001 shows owed **0.00**. Open it: the payment is listed under "Payments".

---

## 2. The cost arrives after some stock was already sold

### 2.1 Set up

- Create product **Test Paint**, unit **tin**, price 20.
- Buy **100 tins at 10.00** from Goods Supplier, on credit. Approve.
- Sell **30 tins** to Test Customer. Approve.

### 2.2 Late freight, part paid

Add inventory cost: Shipping & Freight, **Shipping Co**, amount **200**, **Paid now 50** from **Main Cash**. Stock: Test Paint → **All of it**. Share: **By quantity**.

- [ ] **2.2a** Preview: **Added to stock 140.00**, **Recognised now 60.00**, **Cash out now 50.00**, **Owed to supplier 150.00**.
- [ ] **2.2b** Record it. Stock value of Test Paint = **840.00** (70 tins × 12.00).
- [ ] **2.2c** Profit & Loss for today: **Cost of goods sold** includes an extra **60.00**. In Expenses / Financial Activity it reads like "Shipping & Freight IC-0000x on stock already sold".
- [ ] **2.2d** Main Cash went down by **50**, and Shipping Co is owed **150** more.
- [ ] **2.2e** In the Additional costs list the status is **Partly recognised**: 140.00 still deferred and 60.00 recognised.

### 2.3 Sold stock comes back

Reverse the sale of 30 tins (Sales → Reverse, any reason).

- [ ] Stock value of Test Paint = **1,200.00**: the 30 tins came back at 12.00 each, cost and freight share included.
- [ ] Open the cost: its History shows "Stock came back", and still deferred = **200.00**.

### 2.4 Reverse the cost

Open the cost → **Reverse**. Reason: "Wrong shipment". Choose **Keep as supplier credit**.

- [ ] Stock value of Test Paint goes back to **1,000.00**.
- [ ] Status **Reversed**. Shipping Co no longer owes anything on this bill.
- [ ] The **50** paid becomes Shipping Co **supplier credit** (Supplier Credits & Advances). No cash moves.
- [ ] Profit & Loss: the 60 from 2.2c is taken back on today's date, so it nets to 0 for this cost.

---

## 3. Serialized items, tax, and a supplier credit

### 3.1 Set up

- Create product **Test Car**, unit **unit**, Serial tracking, label **VIN**.
- Buy **3 cars** from Goods Supplier with their own costs:

| VIN | Cost |
| --- | --- |
| VIN-A | 4,000 |
| VIN-B | 5,000 |
| VIN-C | 6,000 |

- Approve, then sell **VIN-A** to Test Customer for 9,000. Approve.

### 3.2 Clearing charges with recoverable tax, shared equally

Add inventory cost: kind **Clearing Charges**, Shipping Co, amount **301.00**.
Tick **This invoice has tax**: tax **30**, "Amount above **is before tax**", "Can you claim the tax back? **Yes, all of it**".
Stock: Test Car → **Items** tab → tick VIN-A, VIN-B and VIN-C. Share: **Equally per choice**.

- [ ] **3.2a** The preview shares **100.33 / 100.33 / 100.34**, which adds up to exactly 301.00.
- [ ] **3.2b** **Recognised now 100.33** (VIN-A is already sold), **Added to stock 200.67**.
- [ ] **3.2c** **Owed to supplier 331.00** (301 + 30 tax) and **Tax you can claim back 30.00**.
- [ ] **3.2d** Record it. VIN-C now costs **6,100.34** (Batches & Individual Items → VIN-C → Cost and profit).
- [ ] **3.2e** VIN-C's details now have an **Additional costs** section listing this cost.
- [ ] **3.2f** If tax is switched on for the company, the tax credits show **30.00** from this cost. The 30 is **not** part of any car's cost.

### 3.3 Supplier credit (overcharge)

Open that cost → **Supplier credit**. Amount **30.10**, reason "Overcharged".

- [ ] **3.3a** The preview says **30.10 off what is owed** and 0 kept as credit.
- [ ] **3.3b** Record it. The credit is numbered **ICN-00001**.
- [ ] **3.3c** Shipping Co is owed **300.90** on the clearing bill.
- [ ] **3.3d** VIN-C now costs **6,090.30**. The last car takes the rounding (10.04), so the three shares add up to exactly 30.10.

### 3.4 Order of undoing

- [ ] **3.4a** Try to **Reverse** the clearing cost itself. Expected: refused with "Reverse the supplier credit(s) … first: ICN-00001".
- [ ] **3.4b** Open ICN-00001 → **Reverse** (reason "Entered twice"). Shipping Co is owed **331.00** again and VIN-C is back to **6,100.34**.

### 3.5 Supplier credit with tax (new in 720)

The clearing bill had tax, so its credit form now has two boxes: **Credit before tax** and **Tax on the credit**.
Open the clearing cost → **Supplier credit**. Credit before tax **30.10**, tax **3.00**, reason "Overcharged".

- [ ] **3.5a** The preview says **Credit 33.10 = 30.10 + tax 3.00**, stock cost goes down by **30.10**, and the tax you claim back goes down by **3.00**.
- [ ] **3.5b** Record it. Shipping Co is owed **297.90** (331.00 − 33.10).
- [ ] **3.5c** VIN-C costs **6,090.30** again: only the 30.10 comes off the cars, never the tax.
- [ ] **3.5d** With tax switched on for the company, the tax you can claim back from this bill is now **27.00** (30 − 3).
- [ ] **3.5e** Try a second credit on the same bill: before tax **1.00**, tax **28.00**. Expected: refused, because only **27.00** of tax is left on the bill.
- [ ] **3.5f** Reverse this credit. Owed is **331.00** again and the tax claim-back is **30.00** again.
- [ ] **3.5g** (If you can) a bill whose tax you can claim back only **half** of: amount 100, tax 20, "partly, 50%". Stock gets **110** (100 + the 10 you cannot claim). A credit of 10 + tax 4 takes **12** off the stock (10 + the 2 you cannot claim), takes **2** off the tax claim-back, and takes **14** off what is owed.

---

## 4. Mistakes the dialog must refuse

Use **Add inventory cost** with a supplier, kind and amount **100**, then try each case below. The message appears on the right, in "What will happen", and **Record cost** stays disabled.

- [ ] **4.1** Choose Test Tiles (box) **and** VIN-B (unit), shared **By quantity**. Expected: "These items are counted in different units…".
- [ ] **4.2** The same two, shared **By purchase value**. Expected: works, because value can be compared across units.
- [ ] **4.3** Share **Amounts by hand**: 60 on one and 30 on the other. Expected: "The amounts add up to 90.00, but 100.00 is to be shared. 10.00 left to share."
- [ ] **4.4** Choose Test Tiles → **All of it** and also Test Tiles' purchase. Expected: "… overlap. Choose each item, batch or purchase once."
- [ ] **4.5** Leave **Charged by** empty. Expected: the preview asks for who charged it.
- [ ] **4.6** Double-click **Record cost** quickly. Expected: only **one** cost is created.

---

## 5. Stock that was expensed when bought

### 5.1 Default: the extra cost follows the stock

- Create product **Test Nails**, unit **kg**, and set its cost recognition to **Expense at purchase**.
- Buy **50 kg at 2.00**. Approve.
- Add inventory cost: Transportation, Shipping Co, **25**, Test Nails → All of it.

- [ ] Preview: **Added to stock 0.00**, **Recognised now 25.00**, with the note "…is on stock that was expensed when bought, so it is expensed now too".
- [ ] Record it. The 25 shows on today's Profit & Loss under **Inventory purchases**.

### 5.2 Changing how that purchase is expensed is blocked

On the Test Nails purchase, try **Change cost recognition** to Deferred.

- [ ] Refused: "This purchase carries additional inventory costs. Reverse them before changing how the purchase is expensed."

### 5.3 The defer switch

In **Financial Settings**, turn on **Defer additional costs on stock that was expensed when bought**. Then add another **25** to Test Nails.

- [ ] Preview: **Added to stock 25.00**, **Recognised now 0.00**.
- [ ] Turn the switch off again afterwards.

---

## 6. Move an expense you already recorded into stock

- In **Expenses**, add a normal expense: "Freight for VIN-B", **80**, paid in cash from Main Cash, supplier Shipping Co. Approve it.
- On that expense row, click the box icon **Move into stock**. The dialog title is "Move an expense into stock".
- Stock: Test Car → Items → **VIN-B**. Amount **80**. Record it.

- [ ] **6.1** Preview: **Added to stock 80.00**, and "Running costs fall by 80.00".
- [ ] **6.2** VIN-B's cost rises by **80.00**.
- [ ] **6.3** The Expenses list shows a **"Moved into stock: Freight for VIN-B (IC-…)"** row of **−80.00** on today's date. The original expense is unchanged.
- [ ] **6.4** Shipping Co is **not** owed anything new, and no cash moved a second time.
- [ ] **6.5** Try **Move into stock** on the same expense again with **1**. Expected: refused, "Only 0.00 of that expense is still free to move into stock."

---

## 7. Books lock date

In **Financial Settings → Books locked up to**, pick **yesterday**, reason "Month closed", and click **Save**.

- [ ] **7.1** The card says "Locked up to <yesterday> · set by you", and a **Changes** list appears.
- [ ] **7.2** Add inventory cost dated **yesterday**. Expected: refused, "The books are locked up to …".
- [ ] **7.3** Add a normal expense dated **yesterday**. Expected: refused the same way.
- [ ] **7.4** The same cost dated **today** works.
- [ ] **7.5** Try to lock up to **today** or a future date. Expected: refused, "The lock date must be before today".
- [ ] **7.6** Click **Unlock** (a reason is required). The card says "Not locked".

---

## 8. Drafts, documents and the list

- [ ] **8.1** Fill the dialog and click **Save draft**. The list shows it as **Draft**, and stock value and supplier balance do not change.
- [ ] **8.2** Open the draft → **Record cost**. It is recorded and gets its IC number.
- [ ] **8.3** Make another draft → **Delete draft**. It disappears.
- [ ] **8.4** Add a cost with a picture or PDF under "Invoice, bill of lading, customs entry…". Open the cost: the document is listed and opens.
- [ ] **8.5** In the Additional costs list, check that these filters work: search (try a VIN or "BL-001"), Status "Still deferred (any)", Payment "Still owed", and dates.
- [ ] **8.6** The totals at the top (Added to stock / Still deferred / Recognised / Still owed) match the rows shown.

---

## 9. Permissions (optional)

With a staff login:

- [ ] Without **Deferred Inventory Cost → create**, the **Add inventory cost** and **Move into stock** buttons are hidden, and the API refuses the request.
- [ ] Without **Deferred Inventory Cost → reverse**, **Reverse** is hidden.
- [ ] Without **Business Profile, Features & Settings → edit**, the lock date can be seen but not changed.

---

## 10. Link an ordinary expense to stock (new in 720)

This is for profit only. The expense stays a running cost on the P&L, and the stock cost does not change.

Record an ordinary expense (not from a purchase): **Advert for VIN-B**, 150, paid from Main Cash. Approve it.

- [ ] **10a** On Expenses, that row has a **Link to stock** button (chain icon). Expenses made by purchases or other pages do not.
- [ ] **10b** Click it → search **Test Car** → pick **VIN-B** → **Add** → share **100%** → **Save**. Message: "Expense linked to stock. The P&L and the stock cost are unchanged."
- [ ] **10c** Open VIN-B's details. Under Additional costs there is a **Related expenses** list with the advert, **150.00**, and the total.
- [ ] **10d** VIN-B's cost is unchanged, and the P&L for the day is unchanged (the 150 was already an expense).
- [ ] **10e** Open Link to stock again, add **VIN-C** at 60% while VIN-B is still 100%. **Save** is disabled and it says the shares add up to 160%.
- [ ] **10f** Remove both links and save. VIN-B no longer shows the advert.

---

## 11. The report (new in 720)

Reports → Purchases & suppliers → **Additional inventory costs**.

- [ ] **11a** The period covers your test dates. The four tiles show **Added to stock / Still deferred / Recognised / Still owed**, and they match the Additional costs list for the same dates.
- [ ] **11b** Switch **By kind of cost / Supplier / Item / Each cost**. The totals row stays the same.
- [ ] **11c** Credits count as negative and show in **Of which credits**.
- [ ] **11d** A reversed cost is not in the totals. Tick **Include reversed** and it is listed, counted as 0.
- [ ] **11e** Search **VIN-C**: only rows for that car remain.
- [ ] **11f** Excel and Export PDF download the same rows.

---

## Known limits (do not report these as bugs)

- No foreign currency.
- An extra cost on stock already used in production is expensed; it does not move into the produced goods.
- While the books are locked, documents dated in the locked period cannot be reversed either. Unlock first.
