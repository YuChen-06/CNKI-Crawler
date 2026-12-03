'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const path = process.env.CNKI_TEST_SCRIPT || resolve(__dirname, '../cnki-crawler-v3.0.js');
const script = readFileSync(path, 'utf8');
const hook = '    initialize();\n\n})();';
assert.ok(script.endsWith(hook) || script.trimEnd().endsWith(hook), 'Userscript entry point changed');

function load({ count = '20', language = 'en' } = {}) {
    const control = { value: count };
    const source = script.replace(hook, `
    globalThis.api = {
        extractDOI, fetchDetailData, processExportData, startCrawling,
        stop: () => { isCrawling = false; },
        installDetailMocks: (primary, fallback) => {
            fetchDetailDataWithGM = primary;
            fetchDetailDataWithIframe = fallback;
        },
        installRunMocks: (collect, exportData, status) => {
            performCrawling = collect;
            exportResults = exportData;
            updateStatus = status;
        }
    };
})();`);
    const context = vm.createContext({
        console: { log() {}, warn() {}, error() {} },
        document: { getElementById: id => id === 'crawlCount' ? control : null },
        window: { self: {}, top: {} },
        GM_getValue: () => language,
    });
    vm.runInContext(source, context, { filename: path });
    return context.api;
}

function doiDocument({ meta, visible, primary } = {}) {
    return {
        querySelectorAll: () => primary ? [{
            querySelector: selector => selector === 'span.rowtit'
                ? { textContent: 'DOI' } : { textContent: primary }
        }] : [],
        querySelector: selector => {
            if (selector === '.doi' && visible) return { textContent: visible };
            if (selector === 'meta[name="citation_doi"]' && meta !== undefined) {
                return { textContent: '', getAttribute: name => name === 'content' ? meta : null };
            }
            return null;
        },
    };
}

test('reads DOI from citation_doi content, with whitespace trimmed', () => {
    assert.equal(load().extractDOI(doiDocument({ meta: '  10.1234/example.1  ' })), '10.1234/example.1');
});

test('preserves visible DOI precedence, including the main markup', () => {
    const api = load();
    assert.equal(api.extractDOI(doiDocument({ meta: '10.1234/meta', visible: '10.1234/visible' })), '10.1234/visible');
    assert.equal(api.extractDOI(doiDocument({ meta: '10.1234/meta', primary: '10.1234/primary' })), '10.1234/primary');
});

test('ignores absent and non-DOI metadata; preserves DOI links', () => {
    const api = load();
    for (const meta of [undefined, '', 'example.invalid/page', '10.1234/']) {
        assert.equal(api.extractDOI(doiDocument({ meta })), '');
    }
    assert.equal(api.extractDOI(doiDocument({ meta: 'https://doi.org/10.1234/Example' })), 'https://doi.org/10.1234/Example');
});

test('keeps a static DOI and fills missing fields from the detail fallback', async () => {
    const api = load();
    api.installDetailMocks(async () => ({ DOI: '10.1234/static' }), async () => ({ DOI: '', Summary: 'Details' }));
    const data = await api.fetchDetailData({ 链接: 'https://example.invalid/item', Title: 'Sample' });
    assert.equal(data.DOI, '10.1234/static');
    assert.equal(data.Summary, 'Details');
});

test('keeps static metadata when detail fallback rejects', async () => {
    const api = load();
    api.installDetailMocks(async () => ({ DOI: '10.1234/static' }), async () => { throw Error('fallback unavailable'); });
    const data = await api.fetchDetailData({ 链接: 'https://example.invalid/item' });
    assert.equal(data.DOI, '10.1234/static');
});

test('does not use fallback for a populated first response', async () => {
    const api = load();
    api.installDetailMocks(async () => ({ Summary: 'Details' }), async () => assert.fail('unneeded fallback'));
    assert.equal((await api.fetchDetailData({ 链接: 'https://example.invalid/item' })).Summary, 'Details');
});

test('invalid count cannot collect or export', async () => {
    for (const count of ['', '0', '-1', '1.5', '10001', 'not a number']) {
        const api = load({ count });
        const calls = [];
        api.installRunMocks(n => { calls.push(['collect', n]); return []; }, () => calls.push(['export']), (m, t) => calls.push([m, t]));
        await api.startCrawling();
        assert.deepEqual(calls, [['Enter a whole number from 1 to 10,000.', 'warning']], count);
    }
});

test('stop waits for the existing run before allowing another start', async () => {
    const api = load();
    let finish;
    let starts = 0;
    const exported = [];
    const statuses = [];
    api.installRunMocks(() => {
        starts++;
        return starts === 1 ? new Promise(resolve => { finish = resolve; }) : [];
    }, results => exported.push(results.length), (message, type) => statuses.push([message, type]));
    const first = api.startCrawling();
    api.stop();
    await api.startCrawling();
    assert.equal(starts, 1);
    finish([{ Title: 'Partial' }]);
    await first;
    assert.deepEqual(exported, [1]);
    assert.deepEqual(statuses.at(-1), ['Stopped. Records collected: 1.', 'warning']);
    await api.startCrawling();
    assert.equal(starts, 2);
});

test('result below target is distinguished from a full collection', async () => {
    for (const [n, expected] of [[1, 'warning'], [2, 'success']]) {
        const api = load({ count: '2' });
        const statuses = [];
        api.installRunMocks(limit => {
            assert.equal(limit, 2);
            return Array(n).fill({ Title: 'Fixture' });
        }, () => {}, (message, type) => statuses.push([message, type]));
        await api.startCrawling();
        assert.deepEqual(statuses.at(-1), ['Finished. Records collected: ' + n + '/2.', expected]);
    }
});

test('exported DOI and field names are independent of locale', () => {
    const item = { Title: 'Fixture', DOI: '10.1234/example', 链接: 'https://example.invalid/item' };
    const zh = load({ language: 'zh-CN' }).processExportData([item]);
    const en = load({ language: 'en' }).processExportData([item]);
    assert.equal(JSON.stringify(zh), JSON.stringify(en));
    assert.equal(en[0].DOI, item.DOI);
    assert.equal(en[0].链接, item.链接);
});
