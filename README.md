# CardMax

CardMax is a local iCost statement viewer. Version 0.2.0 reads one or several months from the first sheet of a manually selected XLSX or XLS file. It shows estimates and separate reward components for each transaction. Only the selected month is displayed. Other imported months still count toward shared limits.

## Import and privacy

Open the app, select **同步 iCost**, and choose an export. The latest eligible month opens first. A new import replaces the previous rows. Use the month selector for earlier activity. Account names and enabled cards are configured in [cards.json](config/cards.json). The current AEON Purple identifier is **AEON 5772**. MMPOWER remains disabled pending an account mapping.

**核对登记日期和会籍** records reported programme dates, balances and membership status in this browser. Saving recalculates the loaded statement. It does not register for bank offers. Use opening balances only for activity missing before the start of the file. If an export is missing earlier months, a displayed balance can be incomplete.

Workbook rows are processed in memory and are never sent to GitHub. The app loads SheetJS from its CDN. Do not commit a financial export or private registration data. Estimates cannot establish a bank's final merchant classification or posted reward.

## Code and checks

- [rules.json](config/rules.json) holds the version, eligibility windows, caps, defaults and issuer references.
- [ledger.js](src/ledger.js) normalises rows and [rewards.js](src/rewards.js) evaluates them in chronological order.
- [SPEC.md](SPEC.md) describes assumptions and optional columns.
- Run `node --test tests/*.mjs` with Node 22.12+ or 24. No packages are required.
- Serve this folder with `python3 -m http.server 8000` for local testing. The existing GitHub Pages workflow publishes main.

For release changes, update the active module in index.html and the asset list and cache version in sw.js. The old versioned scripts are inactive.
