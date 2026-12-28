# FBR sandbox test products

Three test SKUs for the remaining IRIS sandbox scenarios (SN001, SN002, SN008, SN028).
They use the existing brand `SHAHQAM`, category `DATES` and unit `Pcs`. Everything is prefixed `FBRTEST-`.

| SKU | Sale type | GST | HS code | Use for |
|---|---|---|---|---|
| FBRTEST-STD | Goods at standard rate (default) | 18% | 0804.1020 | SN001, SN002 |
| FBRTEST-3RD | 3rd Schedule Goods | 18% | 1704.9090 | SN008 |
| FBRTEST-RED | Goods at Reduced Rate | 1% | 0101.2100 | SN028 (Auto) |

## Steps
1. Desktop: Dashboard → Upload Old Data → upload `06_products.csv`, then (separately) `07_product_skus.csv`.
2. Give each SKU a little stock and send it to the shop floor (Inventory Out), so the cashier can sell it.
3. Web → Settings → FBR (Sandbox) → **Sandbox test scenario**, then sell only the matching item:
   - SN001 → FBRTEST-STD (sent as a registered buyer)
   - SN002 → FBRTEST-STD
   - SN008 → FBRTEST-3RD
   - Auto → FBRTEST-RED (sent as SN028)
4. Check IRIS → Sandbox Environment for Success, then pick the next scenario. Set back to **Auto** at the end.
5. After testing, set the three SKUs to inactive.

If a scenario's bill has an item of another sale type, the sale is marked FBR failed with a message saying which items it needs.
If FBR rejects SN001 (buyer NTN) or SN028 (SRO schedule / serial), edit the constants at the bottom of
`packages/shared/src/fbr.ts` (`FBR_SANDBOX_REGISTERED_BUYER_NTN`, `FBR_REDUCED_RATE_SRO_*`).
