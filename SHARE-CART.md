# LeStyle Share Cart — setup and acceptance checks

**30 December 2026 — unpublished.** The four storefront files are saved on
`shopify-theme-github/main` (theme ID `156267184387`, Minimog 5.6.0) and in this workspace.
The live theme was not edited. No page, navigation item, discount or metafield was created.
The existing cart and staff app are unchanged. The preview theme is a different version
from the live Boxing Day theme: do not promote the entire preview just to release this feature.

## Setup in Shopify Admin

1. Go to **Settings → Metafields and metaobjects → Pages**. Reuse the definition for
   `seo.hidden` if present (none was found during implementation). Otherwise choose
   **Add definition**, name it **Hide from search**, set **Namespace and key** to
   `seo.hidden`, and choose **Integer → One value**. Set the maximum to **1** and save.
   If Shopify reports that the key is already in use, check the existing definition or
   unstructured metafields; do not make a differently named key.
2. **Online Store → Pages → Add page**. Title: **Share Cart**. Leave the body blank.
   Under **Search engine listing → Edit**, set the URL handle to **share-cart**.
   The path must be **/pages/share-cart**. Set **Hide from search** to **1**.
   Leave visibility **Hidden** while preparing a draft. Do not add it to **Content → Menus**,
   the footer, header, or any automated list of pages.
3. Select **Theme template → share-cart**. Shopify populates this picker from the
   published theme, not from an unpublished preview. If the option is missing, leave the
   draft hidden until the four files are available in the intended live theme through a
   separately approved release. Do not publish this preview to unlock the picker.
   When the template is available, assign it, select **Visible**, and save. Visibility is
   store-wide, not per theme. A hidden page is not accessible to ordinary customers.
4. After assignment, open the bare page without a fragment in a private browser.
   It should show an invalid-link message and **View Cart**, not the default page or a 404.
   Check the HTML head for **noindex, nofollow**. Search the store for “Share Cart” and
   check the page sitemap referenced by /sitemap.xml after Shopify refreshes it.
   [Shopify's searchability guide](https://help.shopify.com/en/manual/online-store/storefront-search/managing-searchability)
   explains why the metafield is needed in addition to robots metadata. This is not access control.
5. To inspect the unpublished template now, open **Online Store → Themes → shopify-theme-github/main
   → … → Preview**. In that same tab, open **/pages/contact?view=share-cart**.
   This renders the layout on an existing page but blocks the merge by path. The theme
   editor also disables writes. Once the visible page exists, test the preview at
   **/pages/share-cart?view=share-cart** followed by the fragment below, checking that
   the preview bar still identifies the correct theme. After assignment test the exact URL
   without preview or view parameters. Never distribute preview URLs as customer links.

## Link contract and behavior

Example with real variants (stock changes; opening a working link changes that browser's cart):

    https://www.lestyle.com.au/pages/share-cart#items=46893191594243:1,46881949090051:2&discount=VIP%2010

Use one items parameter and at most one nonempty discount, encoded once. Encode literal
plus as %2B. No other fields. Limits: 4,096 characters including #, 25 unique variants,
250 total target units, 255 decoded discount characters. Use positive safe decimal integers
without leading zeros. Commas, control characters and surrounding whitespace are not allowed
in codes. The original link is required to reopen the request: the layout strips the fragment
from history before content_for_header and does not load the standard Google tag.
Do not paste customer links into analytics, logs or link shorteners.

Only deficits are added, sequentially. Every add is followed by an uncached cart read,
including errors. Retry starts from another read. No cart clear, replacement, line update,
checkout redirect or automatic retry. Web Locks serialize cooperating tabs where supported;
the Ajax API cannot make a read and add atomic against unrelated cart changes or other clients.
If the discount list is known empty, the code is submitted via localized cart/update.js
and rechecked. A matching applicable code counts as verified. A different existing code,
unknown list, or unverified result leaves the customer on the page with the code for
manual use. Shopify may retain an inapplicable code. Never assume a checkout discount.

## Repeatable tests

Run `node --test tests/share-cart.test.cjs` from the project root with Node 20+.
For browser checks use a new private session; do not clear a customer's cart. Keep the
same session across steps 1–3. Check cart quantities and the Network panel's Fetch/XHR
requests without saving a HAR. Replace fixtures with currently stocked variants if needed.

| Step | Fragment or action | Expected |
| --- | --- | --- |
| 1 | #items=46893191594243:2 | Empty cart → two towels, then /cart, not checkout. |
| 2 | #items=46881949090051:1 then #items=46881949090051:3 | Towels stay at 2. Ring goes 1 → 3 with one add of 2. |
| 3 | Reopen target 3, then target 1 | Ring stays at 3. No add POST on either open. |
| 4 | Fresh session: #items=46881948893443:1,46881948926211:3,46881949090051:1 | At test time: sold out, one available, one added. View Cart and Retry Missing Items appear. Retry asks for 1 and 2 only, not the fulfilled line. |
| 5 | No fragment, #items=, #items=46893191594243:1,46893191594243:2, or ?items=46893191594243:1 without a fragment | Invalid message; no writes. |
| 6 | Fresh session: #items=49925350359299:1&discount=OUTLET20 then same item with &discount=VIP%2010 | While promotion is active, first code is applicable. Second stays manual as “VIP 10”; original code remains. Repeat with a currently eligible code after expiry. |
| 7 | Fresh session: #items=46893191594243:1&discount=VIP%2010 | Decoded once. If not applicable, show manual code and View Cart, no success claim. |
| 8 | Block initial cart.js in browser request blocking, open step 1, unblock and retry. Disable JS and reopen. | No write while blocked; retry reads again. Without JS, instructions and View Cart only. |
| 9 | On an enabled localized path, repeat step 1. With a split variant, existing note, properties or selling plan, compare before/after. | Localized requests and cart destination. Sum all matching lines; original details remain untouched. |

### What was exercised

- Shopify validation passed for the [template](templates/page.share-cart.json),
  [layout](layout/share-cart.liquid), [section](sections/share-cart.liquid) and
  [asset](assets/share-cart.js). Five [automated test groups](tests/share-cart.test.cjs)
  passed, including simulated lost responses, failed rechecks, split lines, locale prefix,
  invalid payloads and double retry.
- Real Shopify preview, isolated browser carts, desktop 1440 and mobile-width 390 CSS pixels:
  steps 1–4, empty items and duplicate IDs, both discount paths, blocked initial read,
  recovery and disabled JS. OUTLET20 returned applicable=true; VIP 10 returned false.
  The preview HTML came from /pages/contact?view=share-cart and was served at the intended
  path by a browser-only route override because the page does not exist. The JS asset,
  cart endpoints, inventory, discount results and final cart page were real. No orders.
  A synthetic invalid-link marker was absent from observed outgoing URLs and request
  bodies in a short browser check. This is not an audit of every app or pixel.
- **Not verified:** actual page assignment, search/sitemap refresh, real localized market,
  existing selling-plan cart on Shopify, or physical-device message handoff.

### WhatsApp and Instagram — required before rollout

After the visible page is assigned, use the exact staff-generated URL as plain text in
a private test chat in each app, with no trailing punctuation or shortener. Test on iOS
and Android. Use available variants and a code with an encoded space, e.g. the example
above. Tap the message itself, not a pasted browser URL. Record app/OS version and whether
it opens an embedded or external browser. From an empty session expect both quantities
and the decoded code or verified discount. Reopen in the same browser and confirm no
duplication. The page intentionally removes the hash; verify the **result**, not the
address bar. If the code or second item is missing, compare the copied message link with
the original locally for a lost #, truncated &discount, or double escaping. A browser
that opens externally does not count as an embedded-browser pass. Different webviews
can have separate Shopify carts. Do not mark either channel confirmed until tested.
