// ==UserScript==
// @name         CNKI爬虫助手（开源版）
// @namespace    https://github.com/
// @version      4.0.0-alpha
// @description  CNKI知网数据批量爬取工具（v4.0 开源骨架：单文件模块化、GM优先+Iframe兜底、轻量恢复）
// @author       CNKI Crawler Contributors
// @match        *://kns.cnki.net/*
// @match        *://*.cnki.net/*
// @connect      kns.cnki.net
// @connect      cnki.net
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @run-at       document-end
// ==/UserScript==

(function () {
    'use strict';

    // ==================== GlobalConfig ====================

    const GlobalConfig = {
        META: {
            APP_NAME: 'CNKI爬虫助手（开源版）',
            VERSION: '4.0.0-alpha',
            STORAGE_PREFIX: 'cnki_crawler_v4:'
        },

        LIMITS: {
            MAX_COUNT: 10000,
            MAX_CONCURRENT_DETAIL: 2,
            DETAIL_TIMEOUT_MS: 5000,
            LIST_PAGE_WAIT_MS: 1500,
            BATCH_SIZE: 2
        },

        CRAWL: {
            TIMEOUT_MS: 5000,
            BATCH_SIZE: 2
        },

        FEATURES: {
            ENABLE_IFRAME_FALLBACK: true,
            ENABLE_LIGHT_RECOVERY: true
        },

        FIELD_CONFIG: {
            SrcDatabase: '来源库',
            Title: '题名',
            Author: '作者',
            Organ: '单位',
            Source: '文献来源',
            Keyword: '关键词',
            Summary: '摘要',
            PubTime: '发表时间',
            Quote: '被引',
            Download: '下载',
            FirstDuty: '第一责任人',
            Fund: '基金',
            Year: '年',
            DOI: 'DOI',
            链接: '链接'
        },

        EXPORT: {
            ORDERED_FIELDS: [
                'SrcDatabase',
                'Title',
                'Author',
                'Organ',
                'Source',
                'Keyword',
                'Summary',
                'PubTime',
                'Quote',
                'Download',
                'FirstDuty',
                'Fund',
                'Year',
                'DOI',
                '链接'
            ],
            CSV_MIME: 'text/csv;charset=utf-8',
            JSON_MIME: 'application/json'
        },

        SELECTORS: {
            LIST: {
                titleLinks: '.fz14',
                rowByTitleLink: 'tr',
                tds: 'td',
                quoteCellIndex: 5,
                downloadCellIndex: 6,
                quoteCount: '.quoteCnt, a[href*="cite"]',
                downloadCount: '.downloadCnt, a[href*="download"]'
            },
            PAGINATION: {
                nextBtn: '#PageNext',
                prevBtn: '#PagePrev'
            },
            DETAIL: {
                ABSTRACT: [
                    'span.abstract-text',
                    '.abstract-text',
                    '#ChDivSummary',
                    '#abstract',
                    'p.abstract',
                    'div.abstract'
                ],
                KEYWORDS: [
                    'p.keywords',
                    '.keywords',
                    '#ChDivKeyWord',
                    'span.keyword',
                    'p.keyword'
                ],
                FUNDS: [
                    'p.funds',
                    '.funds',
                    '#ChDivFund',
                    'p.fund',
                    'span.fund'
                ],
                DOI: [
                    'li.top-space',
                    '#doi',
                    'span.doi',
                    'p.doi'
                ],
                FIRST_DUTY: [
                    'h3.author span:first-child a',
                    'h3.author span a:first-child',
                    '.author a',
                    '#ChDivAuthor a'
                ],
                ORGAN: [
                    'p.orgn',
                    '.orgn',
                    '#ChDivOrg a',
                    '.author-infor a',
                    '.info a'
                ]
            },
            UI: {
                panelId: 'cnki-crawler-panel',
                statusId: 'status',
                progressId: 'progress'
            }
        }
    };

    // ==================== Utils (pure functions) ====================

    const Utils = {
        now() {
            return Date.now();
        },

        sleep(ms) {
            return new Promise(resolve => setTimeout(resolve, ms));
        },

        formatTimestamp(ts = Date.now()) {
            const d = new Date(ts);
            const pad = (n) => String(n).padStart(2, '0');
            return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
        },

        normalizeWhitespace(str) {
            if (str === null || str === undefined) return '';
            return String(str).replace(/\s+/g, ' ').trim();
        },

        cleanNumericPrefix(str) {
            return Utils.normalizeWhitespace(str).replace(/^\d+\.\s*/, '');
        },

        safeJsonParse(text, fallback) {
            try {
                return JSON.parse(text);
            } catch {
                return fallback;
            }
        },

        escapeCsvField(field) {
            if (field === null || field === undefined) return '';
            let str = String(field);
            const needsQuotes = str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r') || str.length > 1000;
            str = str.replace(/"/g, '""');
            str = str.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
            return needsQuotes ? `"${str}"` : str;
        },

        pickFields(item, orderedFields, selectedFields) {
            const out = {};
            for (const field of orderedFields) {
                if (selectedFields && !selectedFields.includes(field)) continue;
                out[field] = item?.[field] ?? '';
            }
            return out;
        },

        generateExportFilename({ query = 'cnki', count = 0, format = 'csv', ts = Date.now() } = {}) {
            const safeQuery = Utils.normalizeWhitespace(query).replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'cnki';
            const stamp = Utils.formatTimestamp(ts);
            return `${safeQuery}_count-${count}_${stamp}.${format}`;
        }
    };

    // ==================== Logger ====================

    const Logger = (function () {
        const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };
        let currentLevel = LEVELS.info;

        function fmt(tag, msg) {
            const ts = Utils.formatTimestamp();
            const t = tag ? `[${tag}]` : '';
            return `${ts} ${t} ${msg}`.trim();
        }

        function shouldLog(level) {
            return level >= currentLevel;
        }

        return {
            LEVELS,

            setLevel(levelName) {
                const lv = LEVELS[levelName];
                if (typeof lv === 'number') currentLevel = lv;
            },

            getLevel() {
                return Object.keys(LEVELS).find(k => LEVELS[k] === currentLevel) || 'custom';
            },

            debug(tag, msg, data) {
                if (!shouldLog(LEVELS.debug)) return;
                if (data !== undefined) console.debug(fmt(tag, msg), data);
                else console.debug(fmt(tag, msg));
            },

            info(tag, msg, data) {
                if (!shouldLog(LEVELS.info)) return;
                if (data !== undefined) console.info(fmt(tag, msg), data);
                else console.info(fmt(tag, msg));
            },

            warn(tag, msg, data) {
                if (!shouldLog(LEVELS.warn)) return;
                if (data !== undefined) console.warn(fmt(tag, msg), data);
                else console.warn(fmt(tag, msg));
            },

            error(tag, msg, err) {
                if (!shouldLog(LEVELS.error)) return;
                if (err !== undefined) console.error(fmt(tag, msg), err);
                else console.error(fmt(tag, msg));
            }
        };
    })();

    // ==================== Storage (GM_setValue/GM_getValue) ====================

    const Storage = {
        keys: {
            settings: `${GlobalConfig.META.STORAGE_PREFIX}settings`,
            progress: `${GlobalConfig.META.STORAGE_PREFIX}progress`
        },

        getSettings() {
            const raw = GM_getValue(Storage.keys.settings, null);
            if (!raw) {
                return {
                    selectedFields: Object.keys(GlobalConfig.FIELD_CONFIG),
                    loggerLevel: 'info',
                    crawlCount: 20,
                    ui: {
                        x: 24,
                        y: 120,
                        collapsed: false
                    }
                };
            }
            if (typeof raw === 'object') return raw;
            return Utils.safeJsonParse(raw, {
                selectedFields: Object.keys(GlobalConfig.FIELD_CONFIG),
                loggerLevel: 'info',
                crawlCount: 20,
                ui: {
                    x: 24,
                    y: 120,
                    collapsed: false
                }
            });
        },

        saveSettings(patch) {
            const prev = Storage.getSettings();
            const next = { ...prev, ...patch };
            GM_setValue(Storage.keys.settings, next);
            return next;
        },

        // 轻量恢复：仅保存 currentPage、crawledCount、lastQuery
        getProgress() {
            const raw = GM_getValue(Storage.keys.progress, null);
            if (!raw) return null;
            if (typeof raw === 'object') return raw;
            return Utils.safeJsonParse(raw, null);
        },

        saveProgress({ currentPage, crawledCount, lastQuery }) {
            const payload = {
                currentPage: Number.isFinite(currentPage) ? currentPage : 1,
                crawledCount: Number.isFinite(crawledCount) ? crawledCount : 0,
                lastQuery: Utils.normalizeWhitespace(lastQuery || ''),
                timestamp: Utils.now()
            };
            GM_setValue(Storage.keys.progress, payload);
            return payload;
        },

        clearProgress() {
            GM_setValue(Storage.keys.progress, null);
        }
    };

    // ==================== Errors (stubs) ====================

    const Errors = {
        Code: {
            USER_ABORTED: 'USER_ABORTED',
            DOM_STRUCTURE_CHANGED: 'DOM_STRUCTURE_CHANGED',
            REQUEST_TIMEOUT: 'REQUEST_TIMEOUT',
            REQUEST_FAILED: 'REQUEST_FAILED',
            PARSE_FAILED: 'PARSE_FAILED'
        },

        create(code, message, context = {}, cause = undefined) {
            const err = new Error(message);
            err.name = 'CrawlerError';
            err.code = code;
            err.context = context;
            err.cause = cause;
            return err;
        }
    };

    // ==================== RequestClient (GM优先，Promise化；iframe兜底在别处) ====================

    const RequestClient = {
        getHtml(url, { timeoutMs = (GlobalConfig.CRAWL?.TIMEOUT_MS ?? GlobalConfig.LIMITS.DETAIL_TIMEOUT_MS), signal } = {}) {
            return new Promise((resolve, reject) => {
                if (!url) {
                    reject(Errors.create(Errors.Code.REQUEST_FAILED, 'URL为空', { url }));
                    return;
                }

                if (signal && signal.aborted) {
                    reject(Errors.create(Errors.Code.USER_ABORTED, '请求已被用户取消', { url }));
                    return;
                }

                let done = false;
                let req = null;
                let abortHandler = null;
                const timer = setTimeout(() => {
                    if (done) return;
                    done = true;
                    if (abortHandler && signal) signal.removeEventListener('abort', abortHandler);
                    if (req && typeof req.abort === 'function') req.abort();
                    reject(Errors.create(Errors.Code.REQUEST_TIMEOUT, `请求超时(${timeoutMs}ms)`, { url }));
                }, timeoutMs);

                try {
                    if (signal) {
                        abortHandler = () => {
                            if (done) return;
                            done = true;
                            clearTimeout(timer);
                            try {
                                if (req && typeof req.abort === 'function') req.abort();
                            } catch (e) {
                                Logger.debug('REQ', 'abort() 调用失败（忽略）', e);
                            }
                            signal.removeEventListener('abort', abortHandler);
                            reject(Errors.create(Errors.Code.USER_ABORTED, '请求已被用户取消', { url }));
                        };
                        signal.addEventListener('abort', abortHandler, { once: true });
                    }

                    req = GM_xmlhttpRequest({
                        method: 'GET',
                        url,
                        anonymous: true,
                        timeout: timeoutMs,
                        onload: (resp) => {
                            if (done) return;
                            done = true;
                            clearTimeout(timer);
                            if (abortHandler && signal) signal.removeEventListener('abort', abortHandler);
                            if (resp && (resp.status === 200 || resp.status === 0)) {
                                resolve(resp.responseText || '');
                            } else {
                                reject(Errors.create(Errors.Code.REQUEST_FAILED, `请求失败 status=${resp?.status}`, { url, status: resp?.status }));
                            }
                        },
                        onerror: (e) => {
                            if (done) return;
                            done = true;
                            clearTimeout(timer);
                            if (abortHandler && signal) signal.removeEventListener('abort', abortHandler);
                            reject(Errors.create(Errors.Code.REQUEST_FAILED, '请求出错', { url }, e));
                        },
                        ontimeout: () => {
                            if (done) return;
                            done = true;
                            clearTimeout(timer);
                            if (abortHandler && signal) signal.removeEventListener('abort', abortHandler);
                            reject(Errors.create(Errors.Code.REQUEST_TIMEOUT, `GM超时(${timeoutMs}ms)`, { url }));
                        }
                    });
                } catch (e) {
                    if (done) return;
                    done = true;
                    clearTimeout(timer);
                    if (abortHandler && signal) signal.removeEventListener('abort', abortHandler);
                    reject(Errors.create(Errors.Code.REQUEST_FAILED, 'GM_xmlhttpRequest调用失败', { url }, e));
                }
            });
        }
    };

    // ==================== PageParser (stubs) ====================

    const PageParser = {
        /**
         * 解析 CNKI 列表页的条目。
         *
         * 兼容性策略：
         * - 尽量只依赖 GlobalConfig.SELECTORS 里配置的稳定选择器。
         * - 对 DOM 结构变化做“降级容错”：无法解析时 Logger.warn，但不抛异常导致整个脚本崩。
         *
         * 返回结构是 v4 内部统一的 ListItem，字段名不沿用旧版本散落字段：
         * - title/link：用于后续详情抓取
         * - quoteUrl/downloadUrl：用于未来扩展（当前 v4 不一定用）
         */
        parseList(doc) {
            const items = [];
            try {
                const sel = GlobalConfig.SELECTORS.LIST;
                const titleLinks = Array.from(doc.querySelectorAll(sel.titleLinks || ''));
                if (titleLinks.length === 0) {
                    Logger.warn('PARSER', '未找到列表标题链接（可能页面结构变化）', { selector: sel.titleLinks, url: String(doc.location || '') });
                    return items;
                }

                for (const a of titleLinks) {
                    try {
                        const title = Utils.normalizeWhitespace(a.textContent);
                        const link = a.href || '';
                        const row = a.closest(sel.rowByTitleLink || 'tr');
                        const cells = row ? Array.from(row.querySelectorAll(sel.tds || 'td')) : [];

                        const quoteCell = cells[sel.quoteCellIndex];
                        const downloadCell = cells[sel.downloadCellIndex];

                        // 重要：这里拿到的是“入口/计数链接”，不是最终下载链接。
                        const quoteA = quoteCell ? quoteCell.querySelector(sel.quoteCount || 'a[href*="cite"]') : null;
                        const downloadA = downloadCell ? downloadCell.querySelector(sel.downloadCount || 'a[href*="download"]') : null;

                        items.push({
                            title,
                            link,
                            quoteUrl: quoteA?.href || '',
                            downloadUrl: downloadA?.href || '',
                            quoteText: Utils.normalizeWhitespace(quoteCell?.textContent || ''),
                            downloadText: Utils.normalizeWhitespace(downloadCell?.textContent || '')
                        });
                    } catch (e) {
                        Logger.warn('PARSER', '解析单条列表记录失败，已跳过', e);
                    }
                }
            } catch (e) {
                Logger.warn('PARSER', '解析列表页失败（整体），返回空数组', e);
            }
            return items;
        },

        /**
         * 获取当前页码。
         *
         * CNKI 页码在不同入口/页面模板中可能不同：
         * - 有些通过 URL 参数体现
         * - 有些在分页组件的“当前页”元素中体现
         *
         * 这里采取“多策略兜底”，并保持无侵入：拿不到就返回 1。
         */
        getCurrentPage(doc) {
            try {
                // 策略 1：从 URL 查询参数猜测（对结构变化最稳定）
                const href = (doc.location && doc.location.href) ? doc.location.href : '';
                if (href) {
                    const u = new URL(href);
                    const candidates = ['curpage', 'page', 'p', 'Page'];
                    for (const key of candidates) {
                        const v = u.searchParams.get(key);
                        const n = v ? parseInt(v, 10) : NaN;
                        if (Number.isFinite(n) && n > 0) return n;
                    }
                }

                // 策略 2：分页组件中常见“当前页”样式
                const pageCandidates = [
                    '.pager a.cur',
                    '.pager span.cur',
                    '.pager .cur',
                    '.countPageMark',
                    '.pagesnums .cur'
                ];
                for (const s of pageCandidates) {
                    const el = doc.querySelector(s);
                    const n = el ? parseInt(Utils.normalizeWhitespace(el.textContent), 10) : NaN;
                    if (Number.isFinite(n) && n > 0) return n;
                }
            } catch (e) {
                Logger.warn('PARSER', '获取当前页码失败，回退为 1', e);
            }
            return 1;
        },

        /**
         * 获取搜索结果总数。
         *
         * 兼容性：CNKI 不同页面模板/入口，展示总数的 DOM 位置可能变化。
         * - 这里以“抓取第一个可解析的数字”为原则。
         * - 拿不到返回 null，让上层自行决定如何展示。
         */
        getTotalCount(doc) {
            try {
                const candidates = [
                    '.pagerTitleCell em',
                    '.pagerTitleCell .pagerTitle em',
                    '#countPageDiv em',
                    '.resultcount em',
                    'em#count',
                    'span.count em'
                ];
                for (const s of candidates) {
                    const el = doc.querySelector(s);
                    const text = el ? Utils.normalizeWhitespace(el.textContent) : '';
                    const m = text.match(/\d+/);
                    if (m) {
                        const n = parseInt(m[0], 10);
                        if (Number.isFinite(n)) return n;
                    }
                }

                // 兜底：从包含“共xxx条”之类文本中提取
                const bodyText = Utils.normalizeWhitespace(doc.body?.textContent || '');
                const fallbackMatch = bodyText.match(/共\s*(\d+)\s*条/);
                if (fallbackMatch) {
                    const n = parseInt(fallbackMatch[1], 10);
                    if (Number.isFinite(n)) return n;
                }
            } catch (e) {
                Logger.warn('PARSER', '获取总数失败，返回 null', e);
            }
            return null;
        },

        /**
         * 翻到下一页（只负责触发翻页，不负责等待页面稳定）。
         *
         * 兼容性注意：
         * - CNKI 的“不可点击状态”可能通过 class=disabled、aria-disabled、或直接没有按钮体现。
         * - 因此这里做多种检测，尽量避免误点导致异常。
         *
         * @returns {boolean} 是否成功触发了“下一页”点击。
         */
        gotoNextPage(doc) {
            try {
                const d = doc || document;
                const nextBtn = d.querySelector(GlobalConfig.SELECTORS.PAGINATION.nextBtn);
                if (!nextBtn) {
                    Logger.warn('PARSER', '未找到下一页按钮', { selector: GlobalConfig.SELECTORS.PAGINATION.nextBtn });
                    return false;
                }

                const className = String(nextBtn.className || '');
                const ariaDisabled = nextBtn.getAttribute('aria-disabled');
                const isDisabled =
                    (typeof nextBtn.disabled === 'boolean' && nextBtn.disabled) ||
                    className.includes('disabled') ||
                    ariaDisabled === 'true';

                if (isDisabled) {
                    return false;
                }

                nextBtn.click();
                return true;
            } catch (e) {
                Logger.warn('PARSER', '触发下一页失败', e);
                return false;
            }
        },

        parseDetail(htmlString) {
            try {
                if (!htmlString) {
                    return { Summary: '', Keyword: '', Fund: '', DOI: '', FirstDuty: '' };
                }

                const parser = new DOMParser();
                const doc = parser.parseFromString(String(htmlString), 'text/html');
                const sel = GlobalConfig.SELECTORS.DETAIL || {};

                const pickText = (selectorOrList) => {
                    try {
                        if (!selectorOrList) return '';
                        const list = Array.isArray(selectorOrList) ? selectorOrList : [selectorOrList];
                        for (const s of list) {
                            if (!s) continue;
                            const el = doc.querySelector(s);
                            const text = Utils.normalizeWhitespace(el?.textContent || '');
                            if (text) return text;
                        }
                        return '';
                    } catch (e) {
                        Logger.debug('PARSER', 'pickText 失败（忽略）', e);
                        return '';
                    }
                };

                return {
                    Summary: pickText(sel.ABSTRACT),
                    Keyword: pickText(sel.KEYWORDS),
                    Fund: pickText(sel.FUNDS),
                    DOI: pickText(sel.DOI),
                    FirstDuty: pickText(sel.FIRST_DUTY)
                };
            } catch (e) {
                Logger.debug('PARSER', '解析详情HTML失败，返回空字段', e);
                return { Summary: '', Keyword: '', Fund: '', DOI: '', FirstDuty: '' };
            }
        },

        parseDetailHtml(html) {
            const base = PageParser.parseDetail(html);
            return { ...base, Organ: '' };
        },

        parseDetailDoc(doc) {
            try {
                const sel = GlobalConfig.SELECTORS.DETAIL || {};
                const pickText = (selectorOrList) => {
                    try {
                        if (!selectorOrList) return '';
                        const list = Array.isArray(selectorOrList) ? selectorOrList : [selectorOrList];
                        for (const s of list) {
                            if (!s) continue;
                            const el = doc.querySelector(s);
                            const text = Utils.normalizeWhitespace(el?.textContent || '');
                            if (text) return text;
                        }
                        return '';
                    } catch (e) {
                        Logger.debug('PARSER', 'pickText(doc) 失败（忽略）', e);
                        return '';
                    }
                };

                return {
                    Summary: pickText(sel.ABSTRACT),
                    Keyword: pickText(sel.KEYWORDS),
                    Fund: pickText(sel.FUNDS),
                    DOI: pickText(sel.DOI),
                    FirstDuty: pickText(sel.FIRST_DUTY),
                    Organ: pickText(sel.ORGAN)
                };
            } catch (e) {
                Logger.debug('PARSER', '解析详情Doc失败，返回空字段', e);
                return { Keyword: '', Summary: '', Fund: '', DOI: '', FirstDuty: '', Organ: '' };
            }
        },

        getCurrentQuerySummary() {
            // TODO(v4): 从页面提取搜索条件摘要，用于导出文件名与恢复信息
            return '';
        },
    };

    // ==================== ExportManager (stubs + utilities ready) ====================

    const ExportManager = {
        buildExportData(records, selectedFields) {
            const ordered = GlobalConfig.EXPORT.ORDERED_FIELDS;
            return records.map(r => Utils.pickFields(r, ordered, selectedFields));
        },

        exportCSV(records, selectedFieldsOrOptions = {}) {
            const normalized = Array.isArray(records) ? records : [];
            const opt = Array.isArray(selectedFieldsOrOptions) ? { selectedFields: selectedFieldsOrOptions } : (selectedFieldsOrOptions || {});
            const selectedFields = Array.isArray(opt.selectedFields) ? opt.selectedFields : null;
            const query = Utils.normalizeWhitespace(opt.query || 'cnki') || 'cnki';

            const fields = GlobalConfig.EXPORT.ORDERED_FIELDS.filter(f => !selectedFields || selectedFields.includes(f));
            const data = ExportManager.buildExportData(normalized, selectedFields);

            const header = fields
                .map(f => Utils.escapeCsvField(GlobalConfig.FIELD_CONFIG?.[f] || f))
                .join(',');
            const lines = [header];

            for (const row of data) {
                const line = fields.map(f => Utils.escapeCsvField(row?.[f] ?? '')).join(',');
                lines.push(line);
            }

            const csv = `\uFEFF${lines.join('\n')}`;
            const filename = Utils.generateExportFilename({ query, count: normalized.length, format: 'csv' });
            ExportManager.download(csv, filename, GlobalConfig.EXPORT.CSV_MIME);
        },

        exportJSON(records, selectedFieldsOrOptions = {}) {
            const normalized = Array.isArray(records) ? records : [];
            const opt = Array.isArray(selectedFieldsOrOptions) ? { selectedFields: selectedFieldsOrOptions } : (selectedFieldsOrOptions || {});
            const selectedFields = Array.isArray(opt.selectedFields) ? opt.selectedFields : null;
            const query = Utils.normalizeWhitespace(opt.query || 'cnki') || 'cnki';

            const data = ExportManager.buildExportData(normalized, selectedFields);
            const json = JSON.stringify(data, null, 2);
            const filename = Utils.generateExportFilename({ query, count: normalized.length, format: 'json' });
            ExportManager.download(json, filename, GlobalConfig.EXPORT.JSON_MIME);
        },

        download(content, filename, type) {
            const blob = new Blob([content], { type: type || 'application/octet-stream' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename || `cnki_export_${Utils.formatTimestamp()}`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 3000);
        }
    };

    // ==================== UIManager (stubs) ====================

    const UIManager = {
        mount() {
            const uiSel = GlobalConfig.SELECTORS.UI;
            const panelId = uiSel.panelId;

            if (document.getElementById(panelId)) return;

            const settings = Storage.getSettings();
            const uiState = settings.ui || { x: 24, y: 120, collapsed: false };

            // 1) 注入样式（单文件内聚，不依赖外部 CSS）
            const style = document.createElement('style');
            style.setAttribute('data-cnki-crawler-v4', '1');
            style.textContent = `
                #${panelId} { position: fixed; z-index: 2147483647; left: ${uiState.x || 24}px; top: ${uiState.y || 120}px; width: 320px; background: #fff; border-radius: 12px; box-shadow: 0 10px 30px rgba(0,0,0,.18); font-family: -apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,\"PingFang SC\",\"Microsoft YaHei\",sans-serif; }
                #${panelId} * { box-sizing: border-box; }
                #${panelId} .v4-header { cursor: move; user-select: none; padding: 10px 12px; background: #2563eb; color: #fff; border-radius: 12px 12px 0 0; display: flex; align-items: center; justify-content: space-between; }
                #${panelId} .v4-title { font-size: 14px; font-weight: 600; }
                #${panelId} .v4-actions { display: flex; gap: 8px; align-items: center; }
                #${panelId} .v4-btn-icon { background: rgba(255,255,255,.16); border: 1px solid rgba(255,255,255,.25); color: #fff; border-radius: 8px; padding: 4px 8px; font-size: 12px; cursor: pointer; }
                #${panelId} .v4-body { padding: 12px; display: block; }
                #${panelId} .v4-row { margin-bottom: 10px; }
                #${panelId} label { font-size: 12px; color: #111827; display: block; margin-bottom: 6px; }
                #${panelId} input[type=number] { width: 100%; padding: 8px; border: 1px solid #e5e7eb; border-radius: 10px; outline: none; }
                #${panelId} input[type=number]:focus { border-color: #93c5fd; box-shadow: 0 0 0 3px rgba(59,130,246,.15); }
                #${panelId} .v4-checkboxes { max-height: 160px; overflow: auto; border: 1px solid #f1f5f9; padding: 8px; border-radius: 10px; background: #fafafa; }
                #${panelId} .v4-check { display: flex; align-items: center; gap: 8px; padding: 6px 4px; }
                #${panelId} .v4-check input { transform: translateY(1px); }
                #${panelId} .v4-check span { font-size: 12px; color: #111827; }
                #${panelId} .v4-btns { display: flex; gap: 8px; }
                #${panelId} .v4-btn { flex: 1; padding: 8px 10px; border-radius: 10px; border: 1px solid #e5e7eb; background: #fff; cursor: pointer; font-size: 12px; }
                #${panelId} .v4-btn.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
                #${panelId} .v4-btn.danger { background: #ef4444; border-color: #ef4444; color: #fff; }
                #${panelId} .v4-progress { height: 10px; background: #eef2ff; border-radius: 999px; overflow: hidden; }
                #${panelId} .v4-progress > div { height: 100%; width: 0%; background: linear-gradient(90deg, #2563eb, #60a5fa); transition: width .2s ease; }
                #${panelId} .v4-progress-text { font-size: 12px; color: #374151; margin-top: 6px; }
                #${panelId} .v4-status { font-size: 12px; margin-top: 8px; padding: 8px; border-radius: 10px; background: #f3f4f6; color: #374151; }
                #${panelId} .v4-status.info { background: #f3f4f6; color: #374151; }
                #${panelId} .v4-status.success { background: #ecfdf5; color: #065f46; }
                #${panelId} .v4-status.error { background: #fef2f2; color: #991b1b; }
                #${panelId} .v4-status.warn { background: #fffbeb; color: #92400e; }
            `;
            document.head.appendChild(style);

            // 2) 渲染 DOM
            const panel = document.createElement('div');
            panel.id = panelId;
            panel.innerHTML = `
                <div class="v4-header" data-role="header">
                    <div class="v4-title">CNKI 爬虫助手 v4.0</div>
                    <div class="v4-actions">
                        <button class="v4-btn-icon" data-role="toggle">${uiState.collapsed ? '展开' : '折叠'}</button>
                    </div>
                </div>
                <div class="v4-body" data-role="body" style="display:${uiState.collapsed ? 'none' : 'block'}">
                    <div class="v4-row">
                        <label>爬取数量</label>
                        <input type="number" data-role="count" min="1" max="${GlobalConfig.LIMITS.MAX_COUNT}" value="${settings.crawlCount || 20}" />
                    </div>

                    <div class="v4-row">
                        <label>字段选择（动态生成）</label>
                        <div class="v4-checkboxes" data-role="checkboxes"></div>
                    </div>

                    <div class="v4-row v4-btns">
                        <button class="v4-btn primary" data-role="start">开始</button>
                        <button class="v4-btn danger" data-role="stop">停止</button>
                        <button class="v4-btn" data-role="export">导出</button>
                    </div>

                    <div class="v4-row">
                        <div class="v4-progress"><div data-role="bar"></div></div>
                        <div class="v4-progress-text" data-role="progressText">0 / 0</div>
                        <div class="v4-status info" data-role="status">就绪</div>
                    </div>
                </div>
            `;
            document.body.appendChild(panel);

            UIManager._renderCheckboxes();
            UIManager._initDragging();

            // 3) 折叠/展开
            const toggleBtn = panel.querySelector('[data-role="toggle"]');
            const body = panel.querySelector('[data-role="body"]');
            toggleBtn?.addEventListener('click', () => {
                const s = Storage.getSettings();
                const collapsed = !(s.ui && s.ui.collapsed);
                body.style.display = collapsed ? 'none' : 'block';
                toggleBtn.textContent = collapsed ? '展开' : '折叠';
                Storage.saveSettings({ ui: { ...(s.ui || {}), collapsed } });
            });

            // 4) 保存数量
            const countInput = panel.querySelector('[data-role="count"]');
            countInput?.addEventListener('change', () => {
                const v = parseInt(countInput.value, 10);
                if (!Number.isFinite(v) || v <= 0) return;
                Storage.saveSettings({ crawlCount: v });
            });
        },

        _initDragging() {
            const uiSel = GlobalConfig.SELECTORS.UI;
            const panel = document.getElementById(uiSel.panelId);
            if (!panel) return;

            const header = panel.querySelector('[data-role="header"]');
            if (!header) return;

            let dragging = false;
            let startX = 0;
            let startY = 0;
            let baseLeft = 0;
            let baseTop = 0;

            const onMouseMove = (e) => {
                if (!dragging) return;
                const dx = e.clientX - startX;
                const dy = e.clientY - startY;
                const left = Math.max(0, Math.min(baseLeft + dx, window.innerWidth - panel.offsetWidth));
                const top = Math.max(0, Math.min(baseTop + dy, window.innerHeight - panel.offsetHeight));
                panel.style.left = `${left}px`;
                panel.style.top = `${top}px`;
                panel.style.right = 'auto';
                panel.style.bottom = 'auto';
            };

            const onMouseUp = () => {
                if (!dragging) return;
                dragging = false;
                document.removeEventListener('mousemove', onMouseMove);
                document.removeEventListener('mouseup', onMouseUp);

                // 鼠标释放时持久化位置（避免拖动过程中频繁写入 GM 存储）
                const s = Storage.getSettings();
                const left = parseInt(panel.style.left || '0', 10) || 0;
                const top = parseInt(panel.style.top || '0', 10) || 0;
                Storage.saveSettings({ ui: { ...(s.ui || {}), x: left, y: top } });
            };

            header.addEventListener('mousedown', (e) => {
                // 兼容性：只对左键拖拽响应
                if (e.button !== 0) return;
                dragging = true;
                startX = e.clientX;
                startY = e.clientY;
                baseLeft = panel.offsetLeft;
                baseTop = panel.offsetTop;
                document.addEventListener('mousemove', onMouseMove);
                document.addEventListener('mouseup', onMouseUp);
                e.preventDefault();
            });
        },

        _renderCheckboxes() {
            const uiSel = GlobalConfig.SELECTORS.UI;
            const panel = document.getElementById(uiSel.panelId);
            if (!panel) return;

            const container = panel.querySelector('[data-role="checkboxes"]');
            if (!container) return;

            const settings = Storage.getSettings();
            const selected = new Set(settings.selectedFields || Object.keys(GlobalConfig.FIELD_CONFIG));

            container.innerHTML = '';
            for (const [key, label] of Object.entries(GlobalConfig.FIELD_CONFIG)) {
                const id = `cnki-v4-field-${key}`;
                const row = document.createElement('label');
                row.className = 'v4-check';
                row.innerHTML = `
                    <input type="checkbox" id="${id}" data-field="${key}" ${selected.has(key) ? 'checked' : ''} />
                    <span>${label}（${key}）</span>
                `;
                container.appendChild(row);
            }

            container.addEventListener('change', (e) => {
                const target = e.target;
                if (!(target instanceof HTMLInputElement)) return;
                const field = target.getAttribute('data-field');
                if (!field) return;

                const s = Storage.getSettings();
                const next = new Set(s.selectedFields || Object.keys(GlobalConfig.FIELD_CONFIG));
                if (target.checked) next.add(field);
                else next.delete(field);
                Storage.saveSettings({ selectedFields: Array.from(next) });
            });
        },

        updateStatus(text, type = 'info') {
            const uiSel = GlobalConfig.SELECTORS.UI;
            const panel = document.getElementById(uiSel.panelId);
            const el = panel?.querySelector('[data-role="status"]');
            if (!el) {
                Logger.info('UI', text);
                return;
            }
            el.textContent = text;
            el.classList.remove('info', 'success', 'error', 'warn');
            el.classList.add(type);
        },

        updateProgress(current, total) {
            const uiSel = GlobalConfig.SELECTORS.UI;
            const panel = document.getElementById(uiSel.panelId);
            const bar = panel?.querySelector('[data-role="bar"]');
            const text = panel?.querySelector('[data-role="progressText"]');
            const safeTotal = Number.isFinite(total) && total > 0 ? total : 0;
            const safeCurrent = Number.isFinite(current) && current >= 0 ? current : 0;
            const pct = safeTotal > 0 ? Math.min(100, Math.round((safeCurrent / safeTotal) * 100)) : 0;
            if (bar) bar.style.width = `${pct}%`;
            if (text) text.textContent = `${safeCurrent} / ${safeTotal || '?'}`;
        },

        bindEvents(coreStub) {
            const uiSel = GlobalConfig.SELECTORS.UI;
            const panel = document.getElementById(uiSel.panelId);
            if (!panel) return;

            const startBtn = panel.querySelector('[data-role="start"]');
            const stopBtn = panel.querySelector('[data-role="stop"]');
            const exportBtn = panel.querySelector('[data-role="export"]');
            const countInput = panel.querySelector('[data-role="count"]');

            startBtn?.addEventListener('click', async () => {
                const count = parseInt(countInput?.value || '0', 10);
                UIManager.updateStatus('准备开始...', 'info');
                try {
                    await coreStub.start({ count });
                } catch (e) {
                    Logger.error('UI', 'start 执行失败', e);
                    UIManager.updateStatus('启动失败（请查看控制台日志）', 'error');
                }
            });

            stopBtn?.addEventListener('click', () => {
                try {
                    coreStub.stop();
                } finally {
                    UIManager.updateStatus('已请求停止', 'warn');
                }
            });

            exportBtn?.addEventListener('click', () => {
                try {
                    const s = Storage.getSettings();
                    const selectedFields = s.selectedFields || Object.keys(GlobalConfig.FIELD_CONFIG);
                    const st = (typeof CrawlerCore !== 'undefined' && CrawlerCore.getState) ? CrawlerCore.getState() : {};
                    const records = Array.isArray(st.results) ? st.results : [];
                    if (records.length === 0) {
                        UIManager.updateStatus('暂无可导出的数据（请先开始爬取）', 'warn');
                        return;
                    }

                    const query = Utils.normalizeWhitespace(st.lastQuery || PageParser.getCurrentQuerySummary?.() || 'cnki') || 'cnki';
                    const useCsv = window.confirm('导出为 CSV？\n- 确定：CSV（推荐 Excel）\n- 取消：JSON');
                    if (useCsv) ExportManager.exportCSV(records, { selectedFields, query });
                    else ExportManager.exportJSON(records, { selectedFields, query });
                    UIManager.updateStatus('已触发下载，请检查浏览器下载栏', 'success');
                } catch (e) {
                    Logger.error('UI', '导出失败', e);
                    UIManager.updateStatus('导出失败（请查看控制台日志）', 'error');
                }
            });
        }
    };

    // ==================== CrawlerCore (stubs) ====================

    const CrawlerCore = (function () {
        const state = {
            isRunning: false,
            paused: false,
            crawledCount: 0,
            failedCount: 0,
            results: [],
            abortController: null,
            currentPage: 1,
            lastQuery: ''
        };

        function _resetForStart() {
            state.isRunning = true;
            state.paused = false;
            state.crawledCount = 0;
            state.failedCount = 0;
            state.results = [];
            state.abortController = new AbortController();
            state.currentPage = PageParser.getCurrentPage(document);
            state.lastQuery = Utils.normalizeWhitespace(PageParser.getCurrentQuerySummary?.() || '');
        }

        function _resetForStop() {
            state.isRunning = false;
            state.paused = false;
            state.abortController = null;
        }

        function _shouldUseIframeFallback(err) {
            // GM 请求失败的常见场景：超时、403/反爬、网络错误。
            // 这里不做过度猜测：只要不是“用户主动取消”，都允许尝试 iframe 兜底。
            if (!err) return true;
            if (err && err.code === Errors.Code.USER_ABORTED) return false;
            return true;
        }

        async function _fetchViaIframe(url, { timeoutMs = (GlobalConfig.CRAWL?.TIMEOUT_MS ?? GlobalConfig.LIMITS.DETAIL_TIMEOUT_MS), signal } = {}) {
            // Iframe 兜底策略：
            // 1) 动态创建隐藏 iframe
            // 2) 等待 load（或超时/abort）
            // 3) 读取 contentDocument 并序列化为 HTML
            // 4) 最终必须移除 iframe，防止内存泄漏
            return new Promise((resolve, reject) => {
                if (signal && signal.aborted) {
                    reject(Errors.create(Errors.Code.USER_ABORTED, 'iframe请求已被用户取消', { url }));
                    return;
                }

                const iframe = document.createElement('iframe');
                iframe.style.cssText = 'position:fixed;left:-99999px;top:-99999px;width:1px;height:1px;opacity:0;pointer-events:none;';
                iframe.setAttribute('aria-hidden', 'true');

                let done = false;
                let abortHandler = null;

                const cleanup = () => {
                    try {
                        iframe.onload = null;
                        iframe.onerror = null;
                        iframe.src = 'about:blank';
                    } catch {
                        // ignore
                    }
                    try {
                        iframe.remove();
                    } catch {
                        // ignore
                    }
                    if (abortHandler && signal) {
                        try {
                            signal.removeEventListener('abort', abortHandler);
                        } catch {
                            // ignore
                        }
                    }
                };

                const timer = setTimeout(() => {
                    if (done) return;
                    done = true;
                    cleanup();
                    reject(Errors.create(Errors.Code.REQUEST_TIMEOUT, `iframe超时(${timeoutMs}ms)`, { url }));
                }, timeoutMs);

                const finish = (fn) => {
                    if (done) return;
                    done = true;
                    clearTimeout(timer);
                    cleanup();
                    fn();
                };

                if (signal) {
                    abortHandler = () => {
                        finish(() => reject(Errors.create(Errors.Code.USER_ABORTED, 'iframe请求已被用户取消', { url })));
                    };
                    signal.addEventListener('abort', abortHandler, { once: true });
                }

                iframe.onload = () => {
                    try {
                        const doc = iframe.contentDocument;
                        if (!doc) {
                            finish(() => reject(Errors.create(Errors.Code.REQUEST_FAILED, 'iframe无contentDocument（可能跨域）', { url })));
                            return;
                        }
                        const html = doc.documentElement ? doc.documentElement.outerHTML : '';
                        finish(() => resolve(html));
                    } catch (e) {
                        finish(() => reject(Errors.create(Errors.Code.REQUEST_FAILED, '读取iframe内容失败（可能跨域）', { url }, e)));
                    }
                };

                iframe.onerror = (e) => {
                    finish(() => reject(Errors.create(Errors.Code.REQUEST_FAILED, 'iframe加载失败', { url }, e)));
                };

                document.body.appendChild(iframe);
                iframe.src = url;
            });
        }

        async function _fetchDetailHtml(url, { signal } = {}) {
            try {
                return await RequestClient.getHtml(url, { signal });
            } catch (e) {
                if (!GlobalConfig.FEATURES.ENABLE_IFRAME_FALLBACK) throw e;
                if (!_shouldUseIframeFallback(e)) throw e;
                Logger.warn('CORE', 'GM请求失败，尝试 iframe 兜底', { url, error: e });
                return await _fetchViaIframe(url, { signal });
            }
        }

        async function _processOneListItem(item, { signal } = {}) {
            // 失败不可中断主循环：由调用方负责吞掉异常并计数。
            const link = item?.link || '';
            if (!link) {
                throw Errors.create(Errors.Code.PARSE_FAILED, '列表条目缺少 link', { item });
            }

            const html = await _fetchDetailHtml(link, { signal });
            const detail = PageParser.parseDetail(html);

            // 合并策略：列表字段优先 + 详情字段补充。
            // 同时补齐“链接”字段，便于导出。
            return {
                ...item,
                ...detail,
                链接: link
            };
        }

        async function _runBatches(items, { batchSize, targetCount, signal } = {}) {
            // 并发控制策略：
            // - 不引入第三方库（p-map），用简单 chunk + Promise.allSettled。
            // - 每个 chunk 内并发 batchSize 个任务，chunk 之间 await 串行。
            for (let i = 0; i < items.length; i += batchSize) {
                if (!state.isRunning || (signal && signal.aborted)) return;

                const chunk = items.slice(i, i + batchSize);
                const settled = await Promise.allSettled(
                    chunk.map(it => _processOneListItem(it, { signal }))
                );

                for (const r of settled) {
                    if (!state.isRunning || (signal && signal.aborted)) return;

                    if (r.status === 'fulfilled') {
                        state.results.push(r.value);
                        state.crawledCount = state.results.length;
                    } else {
                        state.failedCount += 1;
                        Logger.warn('CORE', '抓取单条失败（已跳过）', r.reason);
                    }

                    UIManager.updateProgress(state.crawledCount, targetCount);
                    if (state.crawledCount >= targetCount) return;
                }
            }
        }

        return {
            getState() {
                return { ...state };
            },

            async start({ count }) {
                const settings = Storage.getSettings();
                const targetCount = Number.isFinite(count) ? count : (Number.isFinite(settings.crawlCount) ? settings.crawlCount : 20);

                if (state.isRunning) {
                    UIManager.updateStatus('正在运行中，请先停止再开始', 'warn');
                    return;
                }

                _resetForStart();
                const signal = state.abortController.signal;

                UIManager.updateStatus('开始爬取…', 'info');
                UIManager.updateProgress(0, targetCount);

                try {
                    while (state.isRunning && !signal.aborted && state.crawledCount < targetCount) {
                        // 1) 解析当前列表页
                        const listItems = PageParser.parseList(document);
                        if (!listItems || listItems.length === 0) {
                            Logger.warn('CORE', '当前页未解析到列表条目，结束循环', { page: state.currentPage });
                            break;
                        }

                        // 2) 本页抓取（按剩余数量裁剪）
                        const remaining = targetCount - state.crawledCount;
                        const pageTodo = listItems.slice(0, Math.max(0, remaining));
                        const batchSize = (GlobalConfig.CRAWL?.BATCH_SIZE ?? GlobalConfig.LIMITS.BATCH_SIZE ?? 2);

                        UIManager.updateStatus(`抓取中：第 ${state.currentPage} 页（本页 ${pageTodo.length} 条）`, 'info');
                        await _runBatches(pageTodo, { batchSize, targetCount, signal });

                        // 轻量恢复：保存页码/计数/查询摘要
                        try {
                            state.lastQuery = Utils.normalizeWhitespace(PageParser.getCurrentQuerySummary?.() || state.lastQuery);
                            CrawlerCore.saveLightProgress();
                        } catch (e) {
                            Logger.debug('CORE', '保存轻量恢复信息失败（忽略）', e);
                        }

                        if (!state.isRunning || signal.aborted || state.crawledCount >= targetCount) break;

                        // 3) 翻页
                        const ok = PageParser.gotoNextPage(document);
                        if (!ok) {
                            Logger.info('CORE', '无法翻到下一页，结束循环', { page: state.currentPage });
                            break;
                        }
                        state.currentPage += 1;

                        // 4) 等待页面加载完成
                        await Utils.sleep(GlobalConfig.LIMITS.LIST_PAGE_WAIT_MS);
                    }
                } catch (e) {
                    // 主循环本身不应该因单条失败退出；若到这里，多为不可恢复异常
                    Logger.error('CORE', '主循环异常退出', e);
                    UIManager.updateStatus('主循环异常退出（请查看控制台）', 'error');
                } finally {
                    const finishedByAbort = Boolean(signal.aborted);
                    const reachedTarget = state.crawledCount >= targetCount;

                    // stop() 也会触发 abort；这里统一收尾
                    state.isRunning = false;

                    if (reachedTarget) {
                        UIManager.updateStatus(`完成：成功 ${state.crawledCount} 条，失败 ${state.failedCount} 条。请点击“导出”`, 'success');
                    } else if (finishedByAbort) {
                        UIManager.updateStatus(`已停止：成功 ${state.crawledCount} 条，失败 ${state.failedCount} 条。可点击“导出”`, 'warn');
                    } else {
                        UIManager.updateStatus(`已结束：成功 ${state.crawledCount} 条，失败 ${state.failedCount} 条。可点击“导出”`, 'info');
                    }

                    _resetForStop();
                }
            },

            stop() {
                if (!state.isRunning) {
                    UIManager.updateStatus('当前未在运行', 'info');
                    return;
                }

                state.isRunning = false;
                try {
                    state.abortController?.abort();
                } catch (e) {
                    Logger.debug('CORE', 'abort() 失败（忽略）', e);
                }
                UIManager.updateStatus('已请求停止…', 'warn');
            },

            saveLightProgress() {
                if (!GlobalConfig.FEATURES.ENABLE_LIGHT_RECOVERY) return;
                Storage.saveProgress({
                    currentPage: state.currentPage,
                    crawledCount: state.crawledCount,
                    lastQuery: state.lastQuery
                });
            }
        };
    })();

    // ==================== Bootstrap ====================

    const Bootstrap = {
        isInIframe() {
            try {
                return window.self !== window.top;
            } catch {
                return true;
            }
        },

        initialize() {
            if (Bootstrap.isInIframe()) {
                return;
            }

            const settings = Storage.getSettings();
            Logger.setLevel(settings.loggerLevel || 'info');

            // 严禁多窗口/广播逻辑：v4 明确不支持
            // NOTE: 不允许出现 window.open / GM_openInTab / localStorage 广播协议

            Logger.info('BOOT', `${GlobalConfig.META.APP_NAME} ${GlobalConfig.META.VERSION} 已加载（v4骨架）`);

            UIManager.mount();
            UIManager.bindEvents({ start: CrawlerCore.start, stop: CrawlerCore.stop });

            // 轻量恢复信息仅用于未来逻辑：此处只打印
            const progress = Storage.getProgress();
            if (progress) {
                Logger.info('BOOT', '检测到轻量恢复信息', progress);
            }
        }
    };

    Bootstrap.initialize();
})();
