# Product Variants (Phase 3) — step-by-step test guide

Generic company only. Before you start:

1. Migrations **721**, **722** and **723** are applied on dev (they are).
2. **Rebuild and restart the Farm API** (new controller `GenericProductVariantController`).
3. Refresh the browser and log in to a Generic test company (for example *Contracts Test Co*).

The example below sets up a **Polo Shirt** in 2 sizes × 2 colours, buys and sells it, then exchanges one shirt.
Expected figures are given at every step so you can check them.

---

## 1. Attributes (the reusable lists)

1. Go to **Products & Services → With variants → Attributes**.
2. Click **New**. Name `Size`, kind *Text*, **Makes variants** on. Add values `Medium` and `Large`. Click **Save**.
3. Click **New** again. Name `Colour`, kind *Colour*, **Makes variants** on. Add `Black` and `White`, pick a swatch colour for each, then **Save**.
4. Click **New** once more. Name `Material`, **Makes variants** off (description only). Add `Cotton`, then **Save**.

**Check:** the list shows all three. Size and Colour say "makes variants" and Material says "description only".

## 2. New product with variants (the wizard)

1. On the **With variants** tab, click **New product with variants**.
2. **Product:** type `Polo Shirt`, then click Next.
3. **Attributes:** tick Size, Colour and Material, then click Next.
4. **Values:** click Medium and Large, Black and White, and Cotton. The page should say **4 combinations**. Click Next.
5. **Settings:** set Unit `piece`, Cost price `40`, Selling price `65`, Reorder level `5`. Leave tracking as *Quantity only*. Click Next.
6. **Variants:** in *SKU start* type `POLO` and click **Fill SKUs**. In the *Large / White* row, type a price of `70`. Untick nothing.
7. Click **Create 4 variants**.

**Check:**
- A toast says "Polo Shirt: 4 variants created", and Manage Variants opens.
- There are 4 rows with SKUs like `POLO-MED-BLA`. Cost is 40. Price is 65, except Large / White at 70, which has an orange dot because it is its own price.
- Products list (*Physical Items* tab): each shirt shows "Variant of Polo Shirt · Medium / Black".

## 3. Own value vs family value (inheritance)

1. In Manage Variants, open the **⋯** menu on *Medium / Black* and choose **Settings (own or family)**. Every row says **Family**.
2. Go to the **Family settings** tab. Change *Selling price* to `68`, then click **See what changes**.
   **Check:**
   - Three variants show "Will change" from 65.00 to 68.00.
   - *Large / White* shows "Keeps its own" (it stays at 70).
   - Nothing has changed yet.
3. Click **Apply**. **Check:** prices are now 68, 68, 68 and 70.
4. Back on the Variants tab, open the Settings of *Medium / Black*. Change *Sales tax* to **Own rate 0** and save.
   **Check:** it now says **Its own**. A later family tax change will not touch it, and the explicit 0 stays 0.
5. Click the link button on that row. **Check:** it follows the family again.

## 4. Buy the shirts (purchase picker + Add several variants)

1. Go to **Purchases → New purchase**. Choose a supplier.
2. Click the product box on the first line. **Check:** it opens a list at once. Type `polo`, and the four shirts show grouped under *Polo Shirt* with their price and stock.
3. Clear that line. Click **Add several variants**, choose *Polo Shirt*, type `10` in the box next to *Fill all*, and click **Fill all**, then **Add 4 lines**.
   **Check:** there are 4 lines, each 10 × 40.00, with a subtotal of **1,600.00**.
4. Approve the purchase.

**Check:**
- *Inventory Items*: tick **Group by product family**. *Polo Shirt* shows **40 piece** and a stock value of **1,600.00**.
- Open the family to see 10 of each variant.

## 5. Sell, then exchange

1. Go to **Sales → New sale**. Choose a named customer and add *Polo Shirt — Medium / Black* × 2 at 68. The total is **136.00** (if the company charges tax, it is added the normal way). Take full payment into a cash account, then approve.
2. Open the sale and click **Exchange**.
3. **Coming back:** enter `1` for Medium / Black and choose *Can be sold again*.
4. **Taking instead:** click the **+ Large / White** button that appears (other variants of the returned product), or search for it. Quantity 1, price 70.
5. *Extra paid by the customer:* click "About 2.00 more is due" to fill in `2.00`. Choose the till, pick a reason, then click **Review exchange**.
   **Check:**
   - Items coming back are worth **68.00**.
   - The new sale is **70.00**, and 68.00 of it is paid by the returned items.
   - The customer pays **2.00** extra.
   - Nothing is left owing.
6. Click **Record exchange**.

**Check:**
- The original sale shows an **Exchanges** card: "Exchanged for <new receipt>". The new sale shows "Replacement for <original>".
- Stock: Medium / Black **9** (10 − 2 + 1) and Large / White **9**.
- The till went up by 136 (the first sale) + 2. Inside the exchange the refund and the payment cancel out.
- Try the same exchange with *Extra paid* `20`. It is refused: "Only 2.00 is left to pay…".

**Walk-in customer:** do the same exchange on a sale with no customer. The new items must be paid in full. If they cost less than what came back, the difference is refunded from the till.

**Sale still owed:** on a sale that was not paid, the returned value is taken off what the customer still owes on that sale. The new sale is then owed the normal way.

## 6. Archive, stop, move, ungroup

1. In Manage Variants, open **⋯ → Stop selling** on *Large / Black*. A confirmation shows stock, open orders and drafts. Confirm.
   **Check:** on a new sale the picker shows *Large / Black* greyed out with "Stopped for sale".
2. **⋯ → Archive** on the same variant. **Check:** it is hidden from the list (tick "Show 1 archived" to see it). Its stock and history stay, and it cannot be bought.
3. **⋯ → Bring back** to restore it.
4. **⋯ → Make it a single product** on any variant. **Check:** it becomes a normal product with the same stock and prices, and the History tab shows it.

## 7. Group existing products

1. Make (or use) three simple products, for example *Rice 1kg*, *Rice 5kg* and *Rice 25kg*.
2. Go to **With variants → Group existing products → New family**. Name it `Golden Rice` and choose the attribute *Size* (or add a *Pack size* attribute first).
3. Tick the three products and give each its value (type `1 kg`, `5 kg`, `25 kg` as new values).
4. Click **Check**, then **Group 3 products**.

**Check:**
- The products keep their ids, stock and prices.
- The P&L, Stock Movements and Inventory value are unchanged.
- Each product's Settings shows **Its own** for every field, because grouping keeps each product's settings.

Shortcut for one product: the **layers** button on a row in the product list (*Give this product variants*).

## 8. Reports

Go to **Reports → Sales & customers → Product variants**.

1. **Product families:** Polo Shirt shows Sold 3, Returned 1, net sales and gross profit. Net sales across all families agree with the P&L sales figure for the same dates.
2. **Variant sales & profit:** one row per shirt.
3. **Stock by variant**, **Low stock**, **Stock age**, **Buying & extra costs** and **Deferred cost**.
4. **By attribute → By size:** Medium against Large.
5. **Project filter:** with a project chosen, sales and cost of goods are that project's share, and stock is what the project holds.

**Mixed units:** in a family whose variants use different units (for example 500 g bag vs 1 kg bag), the family row says **mixed units** instead of adding the quantities up. Money still adds up.

## 9. Import / export

1. **With variants → Export** downloads a CSV with every variant: family, one column per attribute, SKU, prices, stock.
2. **Import → Template** gives the columns. Fill in a new family (for example `Socks` with sizes 40, 42, 44), choose the file, check the preview, then **Import**.
   **Check:** each family is checked first and created in one step. Rows with problems are listed and skipped.

## 10. Rules that refuse

| Try | Expected |
| --- | --- |
| Generate *Medium / Black* again | "Already exists" (no duplicate) |
| Give two variants the same SKU or barcode | Refused with the product that has it |
| Change *tracking* to Serial on a variant with stock | Refused: blocked while it holds stock |
| Put one product in two families | Refused |
| Delete a family that has variants | Not offered; archive it instead |
| Buy an archived variant | Refused (stopped for buying) |

---

## 11. Exchange with batch or serial items (723)

1. Sell a customer two phones tracked by IMEI (for example IMEI-1004 and IMEI-1005) and take full payment.
2. Open the sale and click **Exchange**.
   **Check:** under *Coming back*, each phone sold is listed with a tick box.
3. Tick **IMEI-1004** (the line says "1 coming back").
4. **Taking instead:** pick the same phone product, then click **IMEI: 0 of 1 chosen** and choose another phone, for example IMEI-1002. Click **Keep 1 item**.
5. Pick a reason, then click **Review exchange**.
   **Check:** "Nothing is left owing on the new sale". Click **Record exchange**.
6. **Check:**
   - IMEI-1004 is back in stock and can be sold again.
   - IMEI-1002 is sold on the new sale, at its own cost.
   - IMEI-1005 is still sold on the original sale.
   - Opening Exchange again on the original sale lists only IMEI-1005.

**Batch items:** for each batch the line sold, the dialog shows a box with "(N sold)". Type how many come back from that batch. For the new items, choose the batches with the batch button, or leave them for the company's batch order (FEFO / FIFO) unless the product is set to *Manual*.

## 12. Product search box on the other pages (723)

The same search box (name, SKU, barcode, family, size, colour) is on:
- New customer order (both layouts)
- Deliveries: load items and the per-order breakdown
- Internal use (it lists only products marked *Can be used internally*)
- Production ("What was produced?")
- Stock Movements: manual movement and transfer
- Stock adjustments
- POS invoice lines

On these pages a variant that is archived or stopped is greyed out on orders, deliveries and POS (selling), but still shown on internal use, production and stock movements, so stock already held can still be used up.

The POS tile search also finds a variant by its size or colour. For example, typing `polo large` shows the Large shirts, and variants stopped for sale are hidden.

## 13. Project filter covers every figure (723)

On **Reports → Product variants**, choose a project:
- **Returns** follow the project of the sale line they came back from.
- **Bought** follows the purchase line's project.
- **Extra costs** follow the stock they were added to.
- **Related expenses** follow the expense's project split.

**Check:** General plus every project adds up to the whole-company figure in each column.
