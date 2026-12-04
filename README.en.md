# CNKI Search Results Helper

[简体中文](README.md) · English

A Tampermonkey userscript for CNKI search results. It reads publication records in the current browser tab, adds metadata from accessible record pages, and exports the results as CSV or JSON. It does not download full-text papers or grant access to CNKI.

## Install and use

1. Install and enable Tampermonkey in your browser.
2. Open the Tampermonkey dashboard, create a new script, paste the full contents of [`cnki-crawler-v3.0.js`](cnki-crawler-v3.0.js), and save it. If you already have an older copy, replace it rather than running both.
3. Open a CNKI publication search results page. In the floating panel, enter the number of records you want, select the fields, and choose CSV, JSON, or both. CSV is selected by default.
4. Click **Start**. The panel shows progress and flags pages that may have been missed. When processing ends, the script downloads the selected formats automatically. Check the record count and any missing fields before using the export.
5. To end a run early, click **Stop** and wait for any work in progress to finish. This does not immediately cancel requests already in progress. The script may still download the partial results it has collected.

## Change the interface language

The default interface is Simplified Chinese. After the current run has finished, open the Tampermonkey extension menu in the active tab and choose **Language / 界面语言** for this script. Confirm the change to reload the page and switch between Simplified Chinese and English. Tampermonkey remembers the language choice, but the reload resets other panel settings. The language choice affects only the script interface, not the CNKI page, publication text, or CSV/JSON field names.

## Export and settings

- Common fields include title, authors, publication source and date, affiliation, abstract, keywords, funding, DOI, and record link. Only selected fields are exported. Values can be blank if the page does not show them or the script cannot find them.
- CSV uses UTF-8 with a byte-order mark so spreadsheet programs such as Excel can recognize Chinese text. JSON is an array of objects. Both formats use the same existing keys, such as `Title-题名`, `DOI`, and `链接`.
- The script periodically records the count, page number, and timestamp in browser local storage. It does not retain the collected records or automatically resume after a reload.
- In the script, `CRAWL_CONFIG.BATCH_SIZE` sets the number of records processed per batch (default `2`). `CRAWL_CONFIG.SAVE_INTERVAL` sets the record interval for writing a progress marker (default `50`). You do not need to edit these for ordinary use.

## Troubleshooting

- **No panel**: Check that the script is enabled, then refresh the CNKI search results tab.
- **Missing fields or fewer records than requested**: Check what appears on the results and record pages. CNKI layouts can change, and the script may not recognize every layout or pagination control. If reporting a problem, include the page type, script version, and an example without personal information.
- **Access denied, a CAPTCHA, or a rate-limit notice**: Stop the script and do not continue making automated requests. Only process metadata you are authorized to access and export. Follow CNKI's terms and your institution's applicable rules.

## Local regression tests

```sh
node --test tests/regression.test.cjs
```

Tests use simulated documents and requests; they do not contact CNKI.

## Versions and license

The current script version is **v3.1.1**. Its entry point is still named [`cnki-crawler-v3.0.js`](cnki-crawler-v3.0.js) so existing links keep working. [The bilingual legacy guide](legacy/README.md) contains older implementations for reference.

The project code is [MIT-licensed](LICENSE). That license does not cover CNKI content.
