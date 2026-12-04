// ==UserScript==
// @name         CNKI爬虫助手
// @namespace    http://tampermonkey.net/
// @name:en      CNKI Crawler Assistant
// @version      3.1.1
// @description  CNKI知网数据批量爬取工具-漏页检测、精准翻页、内存优化版
// @description:en  Collect and export bibliographic metadata from CNKI search results.
// @author       Yuchen
// @match        *://kns.cnki.net/*
// @match        *://*.cnki.net/*
// @grant        GM_xmlhttpRequest
// @grant        GM_download
// @grant        GM_setClipboard
// @grant        GM_openInTab
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @run-at document-end
// ==/UserScript==

/**
 * CNKI数据爬取助手 v3.1.1
 * 
 * 核心特性：漏页检测 | 精准翻页 | 自动全选 | 内存优化
 * 
 * @author Yuchen
 * @version 3.1.1
 */

(function () {
    'use strict';

    // ==================== 配置 ====================

    /** 字段配置映射 */
    const FIELD_CONFIG = {
        'SrcDatabase': '来源库',
        'Title': '题名',
        'Author': '作者',
        'Organ': '单位',
        'Source': '文献来源',
        'Keyword': '关键词',
        'Summary': '摘要',
        'PubTime': '发表时间',
        'Quote': '被引',
        'Download': '下载',
        'FirstDuty': '第一责任人',
        'Fund': '基金',
        'Year': '年',
        'DOI': 'DOI',
        '链接': '链接'
    };

    /** 爬取配置 */
    const CRAWL_CONFIG = {
        DEFAULT_DELAY: 400,            // 适当延迟保护内存
        MIN_DELAY: 200,                // 最小延迟
        MAX_DELAY: 1000,               // 最大延迟
        ERROR_BACKOFF: 1500,           // 错误退避延迟
        LARGE_SCALE_DELAY: 500,        // 大规模爬取延迟
        LARGE_SCALE_THRESHOLD: 500,    // 大规模爬取阈值（降低）
        CONCURRENCY_LIMIT: 2,          // 降低并发数防止内存溢出
        BATCH_SIZE: 2,                 // 降低批处理数量
        PAUSE_INTERVAL: 30,            // 每30条暂停一次（更频繁）
        PAUSE_DURATION: 3000,          // 暂停3秒
        SAVE_INTERVAL: 50,             // 每50条保存一次（减少localStorage压力）
        RETRY_COUNT: 1,                // 减少重试次数
        TIMEOUT: 8000,                 // 超时时间

        // 性能优化配置
        DEBUG_ENABLED: true,           // 开启DEBUG日志排查问题
        MEMORY_MONITORING: true,       // 启用内存监控

        // 单窗口优化模式（稳定高效）

        // 新增：反检测配置
        ANTI_DETECTION: {
            enabled: true,
            randomUA: true,
            randomDelay: true,
            simulateScroll: true,
            minPageStay: 1000,         // 最小页面停留时间
            maxPageStay: 3000          // 最大页面停留时间
        }
    };

    /** UI样式 */
    const UI_STYLES = {
        PANEL_WIDTH: 320,
        PANEL_HEIGHT: 600,
        HEADER_HEIGHT: 50,
        BORDER_RADIUS: 8,
        PRIMARY_COLOR: '#2c5cc5',
        SUCCESS_COLOR: '#27ae60',
        WARNING_COLOR: '#f39c12',
        ERROR_COLOR: '#e74c3c'
    };

    // Localize the panel without changing parsed values, field IDs or export headers.
    const LANGUAGE_KEY = 'cnki_crawler_ui_language';
    const uiLanguage = typeof GM_getValue === 'function' && GM_getValue(LANGUAGE_KEY) === 'en'
        ? 'en'
        : 'zh-CN';
    const ui = (chinese, english) => uiLanguage === 'en' ? english : chinese;
    const SCRIPT_VERSION = '3.1.1';
    const ENGLISH_FIELDS = {
        SrcDatabase: 'Database', Title: 'Title', Author: 'Authors', Organ: 'Affiliations',
        Source: 'Publication', Keyword: 'Keywords', Summary: 'Abstract', PubTime: 'Publication date',
        Quote: 'Citations', Download: 'Downloads', FirstDuty: 'First responsible author',
        Fund: 'Funding', Year: 'Year', DOI: 'DOI', '链接': 'Link'
    };
    let inFlightCrawls = 0;

    function registerLanguageMenu() {
        if (typeof GM_registerMenuCommand !== 'function' || typeof GM_setValue !== 'function') return;
        GM_registerMenuCommand('Language / 界面语言', () => {
            if (inFlightCrawls > 0) {
                window.alert(ui('当前任务尚未结束，请在任务结束后切换语言。', 'Wait for the current task to finish before switching languages.'));
                return;
            }

            const nextLanguage = uiLanguage === 'en' ? 'zh-CN' : 'en';
            const confirmed = window.confirm(ui(
                '切换至英文并刷新此页面？当前面板设置将重置。',
                'Switch to Chinese and reload this page? Current panel settings will reset.'
            ));
            if (!confirmed) return;

            try {
                GM_setValue(LANGUAGE_KEY, nextLanguage);
                window.location.reload();
            } catch (error) {
                console.error('Could not save the interface language:', error);
                window.alert(ui('未能保存界面语言设置。', 'Could not save the interface language.'));
            }
        });
    }

    // ==================== 状态 ====================

    let selectedFields = Object.keys(FIELD_CONFIG);
    let isCollapsed = false;
    let isCrawling = false;

    // iframe内存管理（严格控制）
    const activeIframes = new Set();
    let iframeCounter = 0;
    const MAX_CONCURRENT_IFRAMES = 4; // 适当限制iframe数量，参考v2.0

    // ==================== 漏页检测 ====================

    /** 页面爬取跟踪器 */
    const PageTracker = {
        pages: new Map(),           // 记录每页状态: {pageNum: {expected, actual, status, retries}}
        missingPages: [],           // 漏掉的页面列表
        currentPage: 1,             // 当前页码
        totalPages: 0,              // 总页数
        itemsPerPage: 0,            // 每页条数（自动检测）

        /**
         * 自动检测每页条数
         */
        detectItemsPerPage() {
            // 方法1: 从页面下拉框获取
            const perPageSelect = document.querySelector('#perPageDiv select, select[name="countPageMark"], .sort-default select');
            if (perPageSelect) {
                const val = parseInt(perPageSelect.value);
                if (val > 0) return val;
            }

            // 方法2: 从URL参数获取
            const urlParams = new URLSearchParams(window.location.search);
            const pageSize = urlParams.get('pagesize') || urlParams.get('pageSize') || urlParams.get('size');
            if (pageSize && parseInt(pageSize) > 0) {
                return parseInt(pageSize);
            }

            // 方法3: 统计当前页面实际条目数
            const items = document.querySelectorAll('.fz14');
            if (items.length > 0) {
                return items.length;
            }

            // 默认20条
            return 20;
        },

        /**
         * 初始化跟踪器
         */
        init(totalCount) {
            this.pages.clear();
            this.missingPages = [];
            this.currentPage = 1;
            this.itemsPerPage = this.detectItemsPerPage();
            this.totalPages = Math.ceil(totalCount / this.itemsPerPage);
            console.log(`[漏页检测] 初始化: 预计${this.totalPages}页，每页${this.itemsPerPage}条（自动检测）`);
        },

        /**
         * 记录页面开始爬取
         */
        startPage(pageNum, expectedCount) {
            this.pages.set(pageNum, {
                expected: expectedCount,
                actual: 0,
                status: 'crawling',
                retries: 0,
                startTime: Date.now()
            });
            this.currentPage = pageNum;
        },

        /**
         * 记录页面爬取完成
         */
        completePage(pageNum, actualCount) {
            const page = this.pages.get(pageNum);
            if (page) {
                page.actual = actualCount;
                page.status = actualCount > 0 ? 'completed' : 'empty';
                page.endTime = Date.now();

                // 检测是否漏页（获取数量为0或明显不足）
                if (actualCount === 0 || (page.expected > 0 && actualCount < page.expected * 0.5)) {
                    page.status = 'missing';
                    if (!this.missingPages.includes(pageNum)) {
                        this.missingPages.push(pageNum);
                        console.warn(`[漏页检测] 第${pageNum}页疑似漏页: 预期${page.expected}条，实际${actualCount}条`);
                    }
                }
            }
        },

        /**
         * 标记页面需要重试
         */
        markRetry(pageNum) {
            const page = this.pages.get(pageNum);
            if (page) {
                page.retries++;
                page.status = 'retry';
            }
        },

        /**
         * 获取漏页信息
         */
        getMissingPagesInfo() {
            if (this.missingPages.length === 0) {
                return '';
            }
            return ui(`漏页: ${this.missingPages.join(', ')}页`, `Missing pages: ${this.missingPages.join(', ')}`);
        },

        /**
         * 获取需要重试的页面
         */
        getPagesToRetry(maxRetries = 2) {
            return this.missingPages.filter(pageNum => {
                const page = this.pages.get(pageNum);
                return page && page.retries < maxRetries;
            });
        },

        /**
         * 获取爬取统计
         */
        getStats() {
            let completed = 0, missing = 0, total = 0;
            this.pages.forEach(page => {
                total++;
                if (page.status === 'completed') completed++;
                if (page.status === 'missing') missing++;
            });
            return { completed, missing, total, missingPages: [...this.missingPages] };
        }
    };

    /** 简化版iframe清理（参考v2.0高效策略） */
    function deepCleanIframe(iframe) {
        if (!iframe) return;

        try {
            // 1. 停止加载
            if (iframe.contentWindow) {
                iframe.contentWindow.stop?.();
            }

            // 2. 断开连接（v2.0核心策略）
            iframe.src = 'about:blank';

            // 3. 清理事件
            iframe.onload = null;
            iframe.onerror = null;

            // 4. 从DOM移除
            if (iframe.parentNode) {
                iframe.parentNode.removeChild(iframe);
            }
        } catch (e) {
            // 静默处理错误
        }
    }

    /** 清理残留iframe（只清理我们创建的iframe） */
    function cleanupOrphanedIframes() {
        let cleanedCount = 0;
        const now = Date.now();

        // 只查询我们创建的iframe（有data-iframeid标记）
        const ourIframes = document.querySelectorAll('iframe[data-iframeid]');

        ourIframes.forEach(iframe => {
            try {
                const id = parseInt(iframe.dataset.iframeid || '0');
                const createTime = parseInt(iframe.dataset.createtime || '0');

                // 条件1: 不在活跃列表中
                const isOrphaned = !activeIframes.has(id);

                // 条件2: 超过10秒的iframe（更激进）
                const isStale = createTime > 0 && (now - createTime > 10000);

                if (isOrphaned || isStale) {
                    deepCleanIframe(iframe);
                    activeIframes.delete(id);
                    cleanedCount++;
                }
            } catch (e) {
                // 忽略错误
            }
        });

        return cleanedCount;
    }

    // 每15秒自动清理一次残留iframe（比v2.0更频繁，防止OOM）
    // 注意：定时器只在主窗口中启动，不在iframe中启动
    if (window.self === window.top) {
        setInterval(() => {
            const cleaned = cleanupOrphanedIframes();
            if (cleaned > 0) {
                console.log(`[自动清理] 清理了${cleaned}个残留iframe`);
            }
        }, 15000);
    }

    /** 强制内存清理（简化版，参考v2.0） */
    function forceMemoryCleanup() {
        // 1. 清理所有残留iframe（已包含超时检测）
        const cleanedIframes = cleanupOrphanedIframes();

        // 2. 尝试触发GC（v2.0核心策略）
        if (window.gc) {
            try { window.gc(); } catch (e) { }
        }

        // 3. 清理activeIframes中的无效引用
        activeIframes.forEach(id => {
            const iframe = document.querySelector(`iframe[data-iframeid="${id}"]`);
            if (!iframe) {
                activeIframes.delete(id);
            }
        });

        return cleanedIframes;
    }

    // 每30秒执行一次强制内存清理（只在主窗口）
    if (window.self === window.top) {
        setInterval(forceMemoryCleanup, 30000);
    }

    // ==================== 工具函数 ====================

    /** 获取搜索条件 */
    function getSearchCondition() {
        try {
            // 方法1: 从URL参数提取
            const urlParams = new URLSearchParams(window.location.search);
            const searchText = urlParams.get('kw') || urlParams.get('txt') || urlParams.get('searchText') || '';

            // 方法2: 从页面搜索框提取
            const searchInput = document.querySelector('#txt_search') ||
                document.querySelector('input[name="txt_1_value1"]') ||
                document.querySelector('.search-input input');
            const inputValue = searchInput?.value?.trim() || '';

            // 方法3: 从页面标题或面包屑提取
            const breadcrumb = document.querySelector('.search-result-title, .result-title, .search-tips');
            const breadcrumbText = breadcrumb?.textContent?.trim() || '';

            // 方法4: 从高级检索条件提取
            const advancedConditions = [];
            document.querySelectorAll('.search-condition, .filter-item, .adv-search-item').forEach(item => {
                const text = item.textContent?.trim();
                if (text && text.length < 50) {
                    advancedConditions.push(text);
                }
            });

            // 优先级: URL参数 > 搜索框 > 面包屑 > 高级检索
            let condition = searchText || inputValue || '';

            // 如果没有找到，尝试从URL的kOrder等参数推断
            if (!condition) {
                const subject = urlParams.get('subject') || '';
                const source = urlParams.get('source') || '';
                if (subject) condition = `学科_${subject}`;
                if (source) condition = condition ? `${condition}_${source}` : source;
            }

            // 清理特殊字符，保留中文、英文、数字
            condition = condition.replace(/[\\/:*?"<>|]/g, '_').substring(0, 30);

            return condition || '全部';
        } catch (e) {
            console.error('[DEBUG] 获取搜索条件失败:', e);
            return '未知';
        }
    }

    /** 生成时间戳 YYYY-MM-DD_HHmm */
    function getFormattedTimestamp() {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        const hour = String(now.getHours()).padStart(2, '0');
        const minute = String(now.getMinutes()).padStart(2, '0');
        return `${year}-${month}-${day}_${hour}${minute}`;
    }

    /** 生成导出文件名 */
    function generateExportFilename(count, format) {
        const timestamp = getFormattedTimestamp();
        const condition = getSearchCondition();
        // 格式: CNKI_搜索条件_条数_时间.格式
        return `CNKI_${condition}_${count}条_${timestamp}.${format}`;
    }

    /** 格式化时间显示 */
    function formatTime(seconds) {
        if (seconds < 60) {
            return ui(`${seconds}秒`, `${seconds}s`);
        }
        const minutes = Math.floor(seconds / 60);
        const remainingSeconds = seconds % 60;
        return remainingSeconds > 0
            ? ui(`${minutes}分${remainingSeconds}秒`, `${minutes}m ${remainingSeconds}s`)
            : ui(`${minutes}分`, `${minutes}m`);
    }

    /** 计算预计剩余时间 */
    function calculateETA(elapsed, completed, remaining) {
        if (completed === 0) return ui('计算中...', 'Calculating…');

        const avgTimePerItem = elapsed / completed;
        const etaSeconds = Math.round(avgTimePerItem * remaining / 1000);

        if (etaSeconds <= 0) return ui('即将完成', 'Almost done');
        const time = formatTime(etaSeconds);
        return ui(`预计剩余: ${time}`, `Estimated time left: ${time}`);
    }

    /** 清洗作者姓名，去除数字角标 */
    function cleanAuthorName(author) {
        if (!author) return '';
        // 移除末尾的数字角标，如"邹新娴1,2" → "邹新娴"
        return author.replace(/\d+[,，]?\d*$/, '').trim();
    }

    /** 生成唯一ID */
    function generateId() {
        return Date.now().toString(36) + Math.random().toString(36).substr(2);
    }

    // ==================== UI组件 ====================

    /** 创建控制面板 */
    function createControlPanel() {
        const panel = document.createElement('div');
        panel.id = 'cnki-crawler-panel';
        panel.className = 'cnki-crawler-panel';
        panel.lang = uiLanguage;

        // 应用基础样式
        Object.assign(panel.style, {
            position: 'fixed',
            top: '100px',
            right: '20px',
            width: `${UI_STYLES.PANEL_WIDTH}px`,
            background: '#ffffff',
            border: '1px solid #e0e0e0',
            borderRadius: `${UI_STYLES.BORDER_RADIUS}px`,
            boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
            zIndex: '10000',
            fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
            transition: 'all 0.3s ease',
            fontSize: '13px'
        });

        panel.innerHTML = generatePanelHTML();
        document.body.appendChild(panel);

        // 初始化组件
        initializeComponents();

        return panel;
    }

    /** 生成面板HTML */
    function generatePanelHTML() {
        return `
            <!-- 拖拽头部 -->
            <div class="panel-header" style="
                background: ${UI_STYLES.PRIMARY_COLOR};
                color: white;
                padding: 12px 15px;
                border-radius: ${UI_STYLES.BORDER_RADIUS}px ${UI_STYLES.BORDER_RADIUS}px 0 0;
                cursor: move;
                display: flex;
                justify-content: space-between;
                align-items: center;
                user-select: none;
            ">
                <span style="font-size: 14px; font-weight: 500;">${ui('CNKI爬取助手', 'CNKI Crawler Assistant')} v${SCRIPT_VERSION}</span>
                <div style="display: flex; gap: 8px;">
                    <span id="toggle-btn" style="cursor: pointer; font-size: 16px; transition: transform 0.2s;">▼</span>
                </div>
            </div>

            <!-- 内容区域 -->
            <div id="panel-content" style="
                max-height: ${UI_STYLES.PANEL_HEIGHT}px;
                overflow: hidden;
                transition: max-height 0.3s ease;
            ">
                <div style="padding: 20px;">
                    ${generateBasicSettingsHTML()}
                    ${generatePaginationHTML()}
                    ${generateFormatSelectionHTML()}
                    ${generateFieldSelectionHTML()}
                    ${generateActionButtonsHTML()}
                    ${generateStatusDisplayHTML()}
                </div>
            </div>
        `;
    }

    /** 生成基础设置HTML */
    function generateBasicSettingsHTML() {
        return `
            <div style="margin-bottom: 15px;">
                <label for="crawlCount" style="display: block; margin-bottom: 5px; color: #333; font-size: 13px; font-weight: 500;">${ui('爬取数量', 'Record limit')}</label>
                <input type="number" id="crawlCount" value="20" min="1" max="10000" style="
                    width: 100%;
                    padding: 8px;
                    border: 1px solid #ddd;
                    border-radius: 4px;
                    font-size: 13px;
                    outline: none;
                    transition: border-color 0.3s;
                ">
            </div>
        `;
    }

    /**
     * 生成翻页控制HTML（简洁版）
     * @returns {string} HTML字符串
     */
    function generatePaginationHTML() {
        return `
            <div style="margin-bottom: 12px; padding: 10px; background: #f8f9fa; border-radius: 6px;">
                <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px;">
                    <span style="color: #333; font-size: 12px; font-weight: 500;">${ui('翻页', 'Page navigation')}</span>
                    <span id="page-info" style="color: ${UI_STYLES.PRIMARY_COLOR}; font-size: 12px; font-weight: 500;">1/1</span>
                </div>
                <div style="display: flex; align-items: center; gap: 6px;">
                    <button id="prev-page-btn" aria-label="${ui('上一页', 'Previous page')}" style="
                        width: 32px; height: 28px;
                        background: #fff; border: 1px solid #e0e0e0; border-radius: 4px;
                        cursor: pointer; font-size: 14px; color: #666;
                        display: flex; align-items: center; justify-content: center;
                    ">‹</button>
                    <input type="number" id="page-input" aria-label="${ui('页码', 'Page number')}" value="1" min="1" style="
                        flex: 1; height: 28px; padding: 0 8px;
                        border: 1px solid #e0e0e0; border-radius: 4px;
                        font-size: 12px; text-align: center; outline: none;
                        background: #fff;
                    ">
                    <button id="go-page-btn" aria-label="${ui('跳转到指定页', 'Go to page')}" style="
                        padding: 0 12px; height: 28px;
                        background: ${UI_STYLES.PRIMARY_COLOR}; border: none; border-radius: 4px;
                        cursor: pointer; font-size: 12px; color: #fff;
                    ">GO</button>
                    <button id="next-page-btn" aria-label="${ui('下一页', 'Next page')}" style="
                        width: 32px; height: 28px;
                        background: #fff; border: 1px solid #e0e0e0; border-radius: 4px;
                        cursor: pointer; font-size: 14px; color: #666;
                        display: flex; align-items: center; justify-content: center;
                    ">›</button>
                </div>
                <label style="display: flex; align-items: center; margin-top: 8px; cursor: pointer; font-size: 11px; color: #666;">
                    <input type="checkbox" id="auto-select-all" style="margin-right: 6px;">
                    ${ui('翻页后自动全选当前页', 'Select all results after changing pages')}
                </label>
            </div>
        `;
    }

    /**
     * 生成格式选择HTML
     * @returns {string} HTML字符串
     */
    function generateFormatSelectionHTML() {
        return `
            <div style="margin-bottom: 15px;">
                <label style="display: block; margin-bottom: 5px; color: #333; font-size: 13px; font-weight: 500;">${ui('数据格式', 'Export formats')}</label>
                <div style="display: flex; flex-direction: column; gap: 6px;">
                    ${createFormatCheckbox('format-csv', 'csv', true, ui('CSV格式', 'CSV'))}
                    ${createFormatCheckbox('format-json', 'json', false, ui('JSON格式', 'JSON'))}
                </div>
            </div>
        `;
    }

    /**
     * 生成格式复选框HTML
     * @param {string} id - 复选框ID
     * @param {string} value - 复选框值
     * @param {boolean} checked - 是否选中
     * @param {string} label - 显示标签
     * @returns {string} HTML字符串
     */
    function createFormatCheckbox(id, value, checked, label) {
        return `
            <label style="cursor: pointer; font-size: 12px; display: flex; align-items: center;">
                <input type="checkbox" id="${id}" value="${value}" ${checked ? 'checked' : ''} style="margin-right: 6px;">
                ${label}
            </label>
        `;
    }

    /**
     * 生成字段选择HTML
     * @returns {string} HTML字符串
     */
    function generateFieldSelectionHTML() {
        return `
            <div style="margin-bottom: 15px;">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                    <label style="color: #333; font-size: 13px; font-weight: 500;">${ui('选择导出字段', 'Export fields')}</label>
                    <div style="display: flex; gap: 5px;">
                        <label style="cursor: pointer; color: ${UI_STYLES.PRIMARY_COLOR}; font-size: 12px; text-decoration: underline; display: flex; align-items: center;">
                            <input type="checkbox" id="select-all-checkbox" style="margin-right: 4px;">
                            ${ui('全选', 'All')}
                        </label>
                        <label style="cursor: pointer; color: #999; font-size: 12px; text-decoration: underline; display: flex; align-items: center;">
                            <input type="checkbox" id="select-none-checkbox" style="margin-right: 4px;">
                            ${ui('全不选', 'None')}
                        </label>
                    </div>
                </div>
                <div id="field-checkboxes" style="
                    max-height: 120px;
                    overflow-y: auto;
                    border: 1px solid #eee;
                    border-radius: 4px;
                    padding: 8px;
                    background: #fafafa;
                ">
                    ${generateFieldCheckboxes()}
                </div>
            </div>
        `;
    }

    /**
     * 生成字段复选框列表
     * @returns {string} HTML字符串
     */
    function generateFieldCheckboxes() {
        return Object.entries(FIELD_CONFIG).map(([key, label]) => `
            <label style="display: block; margin-bottom: 4px; font-size: 12px; cursor: pointer;">
                <input type="checkbox" value="${key}" ${selectedFields.includes(key) ? 'checked' : ''} style="margin-right: 6px;">
                ${ui(`${key}-${label}`, ENGLISH_FIELDS[key])}
            </label>
        `).join('');
    }

    /**
     * 生成操作按钮HTML
     * @returns {string} HTML字符串
     */
    function generateActionButtonsHTML() {
        return `
            <div style="display: flex; gap: 10px; margin-bottom: 12px;">
                <button id="startCrawl" style="
                    flex: 1;
                    background: ${UI_STYLES.PRIMARY_COLOR};
                    color: white;
                    border: none;
                    padding: 10px;
                    border-radius: 4px;
                    cursor: pointer;
                    font-size: 13px;
                    transition: background-color 0.2s;
                ">${ui('开始爬取', 'Start')}</button>
                <button id="stopCrawl" style="
                    flex: 1;
                    background: #95a5a6;
                    color: white;
                    border: none;
                    padding: 10px;
                    border-radius: 4px;
                    cursor: pointer;
                    font-size: 13px;
                    transition: background-color 0.3s;
                ">${ui('停止', 'Stop')}</button>
            </div>
        `;
    }

    /**
     * 生成状态显示HTML
     * @returns {string} HTML字符串
     */
    function generateStatusDisplayHTML() {
        return `
            <div id="progress" style="margin-bottom: 8px; font-size: 12px; color: ${UI_STYLES.PRIMARY_COLOR}; font-weight: 500;"></div>
            <div id="missing-pages" style="margin-bottom: 6px; font-size: 11px; color: ${UI_STYLES.ERROR_COLOR}; font-weight: 500; display: none;"></div>
            <div id="status" style="font-size: 11px; color: #7f8c8d; line-height: 1.4;"></div>
        `;
    }

    // ==================== 组件初始化 ====================

    /**
     * 初始化所有组件
     */
    function initializeComponents() {
        initializeCollapsible();
        initializeFieldSelection();
        initializePagination();
        initializeDragging();
        initializeEventListeners();
    }

    /**
     * 初始化折叠功能
     */
    function initializeCollapsible() {
        const toggleBtn = document.getElementById('toggle-btn');
        const content = document.getElementById('panel-content');

        toggleBtn.addEventListener('click', () => {
            isCollapsed = !isCollapsed;

            if (isCollapsed) {
                content.style.maxHeight = '0';
                toggleBtn.style.transform = 'rotate(-90deg)';
            } else {
                content.style.maxHeight = `${UI_STYLES.PANEL_HEIGHT}px`;
                toggleBtn.style.transform = 'rotate(0deg)';
            }
        });
    }

    /**
     * 初始化字段选择功能
     */
    function initializeFieldSelection() {
        const selectAllCheckbox = document.getElementById('select-all-checkbox');
        const selectNoneCheckbox = document.getElementById('select-none-checkbox');
        const checkboxes = document.querySelectorAll('#field-checkboxes input[type="checkbox"]');

        const updateSelectedFields = () => {
            const checkedBoxes = document.querySelectorAll('#field-checkboxes input[type="checkbox"]:checked');
            selectedFields = Array.from(checkedBoxes).map(cb => cb.value);
            console.log('当前选择的字段:', selectedFields);
        };

        const syncCheckboxStates = () => {
            const allChecked = Array.from(checkboxes).every(cb => cb.checked);
            const noneChecked = Array.from(checkboxes).every(cb => !cb.checked);
            selectAllCheckbox.checked = allChecked;
            selectNoneCheckbox.checked = noneChecked;
        };

        selectAllCheckbox.addEventListener('change', () => {
            if (selectAllCheckbox.checked) {
                checkboxes.forEach(cb => cb.checked = true);
                selectNoneCheckbox.checked = false;
                updateSelectedFields();
            }
        });

        selectNoneCheckbox.addEventListener('change', () => {
            if (selectNoneCheckbox.checked) {
                checkboxes.forEach(cb => cb.checked = false);
                selectAllCheckbox.checked = false;
                updateSelectedFields();
            }
        });

        checkboxes.forEach(cb => {
            cb.addEventListener('change', () => {
                updateSelectedFields();
                syncCheckboxStates();
            });
        });
    }

    /**
     * 初始化翻页功能（增强版 - 支持精准跳转）
     */
    function initializePagination() {
        const prevBtn = document.getElementById('prev-page-btn');
        const nextBtn = document.getElementById('next-page-btn');
        const goPageBtn = document.getElementById('go-page-btn');
        const pageInput = document.getElementById('page-input');
        const pageInfo = document.getElementById('page-info');

        /**
         * 获取当前页码和总页数
         */
        const getPageInfo = () => {
            let currentPage = 1;
            let totalPages = 1;

            // 方法1: 从countPageMark获取 (格式: "1/100")
            const pageMark = document.querySelector('.countPageMark');
            if (pageMark) {
                const text = pageMark.textContent.trim();
                const match = text.match(/(\d+)\s*\/\s*(\d+)/);
                if (match) {
                    currentPage = parseInt(match[1]);
                    totalPages = parseInt(match[2]);
                }
            }

            // 方法2: 从pager中获取当前页
            if (currentPage === 1) {
                const currElem = document.querySelector('.pager .curr, .pagerTitleCell b');
                if (currElem) {
                    currentPage = parseInt(currElem.textContent.trim()) || 1;
                }
            }

            // 方法3: 从URL参数获取
            const urlParams = new URLSearchParams(window.location.search);
            const urlPage = urlParams.get('curpage') || urlParams.get('page');
            if (urlPage) {
                currentPage = parseInt(urlPage) || currentPage;
            }

            return { currentPage, totalPages };
        };

        // 标记用户是否正在编辑输入框
        let isUserEditing = false;

        /**
         * 更新页面信息显示
         */
        const updatePageInfo = () => {
            const { currentPage, totalPages } = getPageInfo();
            pageInfo.textContent = totalPages > 1
                ? ui(`第${currentPage}/${totalPages}页`, `Page ${currentPage} of ${totalPages}`)
                : ui(`第${currentPage}页`, `Page ${currentPage}`);

            // 只有用户没有在编辑时才更新输入框的值
            if (!isUserEditing) {
                pageInput.value = currentPage;
            }
            pageInput.max = totalPages;
        };

        // 监听输入框焦点事件
        pageInput.addEventListener('focus', () => {
            isUserEditing = true;
        });

        pageInput.addEventListener('blur', () => {
            isUserEditing = false;
            // 如果用户没有输入有效值，恢复为当前页码
            const val = parseInt(pageInput.value);
            if (!val || val <= 0) {
                const { currentPage } = getPageInfo();
                pageInput.value = currentPage;
            }
        });

        /**
         * 触发CNKI页面全选
         */
        const triggerSelectAll = () => {
            const selectAllCheckbox = document.querySelector('#selectCheckAll1, input[name="selectCheckbox"][id*="selectCheckAll"]');
            if (selectAllCheckbox && !selectAllCheckbox.checked) {
                selectAllCheckbox.click();
                console.log('[自动全选] 已勾选当前页全选');
                return true;
            }
            return false;
        };

        /**
         * 根据设置尝试自动全选
         */
        const tryAutoSelectAll = async () => {
            const autoSelectCheckbox = document.getElementById('auto-select-all');
            if (autoSelectCheckbox && autoSelectCheckbox.checked) {
                await sleep(500);
                triggerSelectAll();
            }
        };

        /**
         * 精准跳转到指定页面（修复版 - 使用CNKI的data-curpage机制）
         */
        const navigateToPage = async (targetPage) => {
            if (!targetPage || targetPage <= 0) {
                console.log('[翻页] 无效页码:', targetPage);
                return false;
            }

            const { currentPage, totalPages } = getPageInfo();

            // 检查页码范围
            if (totalPages > 0 && targetPage > totalPages) {
                console.log(`[翻页] 目标页${targetPage}超出总页数${totalPages}`);
                updateStatus(ui(`页码超出范围，最大${totalPages}页`, `Page out of range (maximum: ${totalPages}).`), 'warning');
                return false;
            }

            if (targetPage === currentPage) {
                console.log('[翻页] 已在目标页');
                return true;
            }

            console.log(`[翻页] 准备从第${currentPage}页跳转到第${targetPage}页`);
            updateStatus(ui(`正在跳转到第${targetPage}页...`, `Opening page ${targetPage}…`), 'info');

            // 方法1（核心）: 使用CNKI的data-curpage机制
            // 找到任意一个分页链接，修改其data-curpage属性然后点击
            const pageLink = document.querySelector('.pagesnums a[data-curpage], #PageNext[data-curpage], #Page_next_top[data-curpage]');
            if (pageLink) {
                console.log('[翻页] 使用data-curpage机制跳转');
                pageLink.setAttribute('data-curpage', targetPage);
                pageLink.click();
                await sleep(1500);
                updatePageInfo();
                await tryAutoSelectAll();
                return true;
            }

            // 方法2: 查找已存在的目标页码链接直接点击
            const existingPageLink = document.querySelector(`.pagesnums a[data-curpage="${targetPage}"]`);
            if (existingPageLink) {
                console.log('[翻页] 找到目标页码链接，直接点击');
                existingPageLink.click();
                await sleep(1500);
                updatePageInfo();
                await tryAutoSelectAll();
                return true;
            }

            // 方法3: 逐页翻到目标页（适用于相邻页或无法直接跳转时）
            const pageDiff = targetPage - currentPage;
            console.log(`[翻页] 使用逐页翻页方式，需要翻${Math.abs(pageDiff)}页`);

            if (pageDiff > 0) {
                // 向后翻页
                for (let i = 0; i < pageDiff; i++) {
                    const nextBtn = document.querySelector('#PageNext[data-curpage]');
                    if (nextBtn) {
                        nextBtn.click();
                        await sleep(1000);
                    } else {
                        console.log('[翻页] 下一页按钮不可用');
                        break;
                    }
                }
            } else {
                // 向前翻页
                console.log('[翻页] 需要向前翻页');
                for (let i = 0; i < Math.abs(pageDiff); i++) {
                    const prevBtn = document.querySelector('#PagePrev[data-curpage]');
                    if (prevBtn) {
                        prevBtn.click();
                        await sleep(1000);
                    } else {
                        console.log('[翻页] 上一页按钮不可用');
                        break;
                    }
                }
            }

            updatePageInfo();
            // 自动全选
            await tryAutoSelectAll();
            return true;
        };

        // 绑定事件
        prevBtn.addEventListener('click', async () => {
            const { currentPage } = getPageInfo();
            if (currentPage > 1) {
                await navigateToPage(currentPage - 1);
            }
        });

        nextBtn.addEventListener('click', async () => {
            const { currentPage, totalPages } = getPageInfo();
            if (currentPage < totalPages) {
                await navigateToPage(currentPage + 1);
            }
        });

        goPageBtn.addEventListener('click', async () => {
            const targetPage = parseInt(pageInput.value);
            await navigateToPage(targetPage);
        });

        pageInput.addEventListener('keypress', async (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                const targetPage = parseInt(pageInput.value);
                await navigateToPage(targetPage);
            }
        });

        // 初始化状态
        updatePageInfo();
        setInterval(updatePageInfo, 2000);

        // 暴露navigateToPage供爬取函数使用
        window.cnkiNavigateToPage = navigateToPage;
    }

    /**
     * 初始化拖拽功能
     */
    function initializeDragging() {
        const panel = document.getElementById('cnki-crawler-panel');
        const header = document.querySelector('.panel-header');

        if (!panel || !header) {
            console.error('拖拽初始化失败：找不到DOM元素');
            return;
        }

        let isDragging = false;
        let offsetX, offsetY;

        header.addEventListener('mousedown', (e) => {
            isDragging = true;
            offsetX = e.clientX - panel.offsetLeft;
            offsetY = e.clientY - panel.offsetTop;

            panel.style.cursor = 'grabbing';
            panel.style.transition = 'none';
            e.preventDefault();
        });

        document.addEventListener('mousemove', (e) => {
            if (!isDragging) return;

            let newX = e.clientX - offsetX;
            let newY = e.clientY - offsetY;

            // 边界检测
            const maxX = window.innerWidth - panel.offsetWidth;
            const maxY = window.innerHeight - panel.offsetHeight;

            newX = Math.max(0, Math.min(newX, maxX));
            newY = Math.max(0, Math.min(newY, maxY));

            panel.style.left = newX + 'px';
            panel.style.top = newY + 'px';
            panel.style.right = 'auto';
        });

        document.addEventListener('mouseup', () => {
            if (isDragging) {
                isDragging = false;
                panel.style.cursor = 'move';
                panel.style.transition = 'all 0.3s ease';
            }
        });
    }

    /**
     * 初始化事件监听器
     */
    function initializeEventListeners() {
        const startButton = document.getElementById('startCrawl');
        const stopButton = document.getElementById('stopCrawl');

        if (startButton) {
            startButton.addEventListener('click', startCrawling);
        }

        if (stopButton) {
            stopButton.addEventListener('click', () => {
                isCrawling = false;
                updateStatus(ui('已停止爬取', 'Collection stopped.'), 'warning');
            });
        }
    }


    /**
     * 反检测管理器
     */
    class AntiDetectionManager {
        constructor() {
            this.userAgents = [
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:109.0) Gecko/20100101 Firefox/121.0'
            ];
        }

        getRandomDelay() {
            if (!CRAWL_CONFIG.ANTI_DETECTION.randomDelay) {
                return CRAWL_CONFIG.DEFAULT_DELAY;
            }

            const min = CRAWL_CONFIG.MIN_DELAY;
            const max = CRAWL_CONFIG.MAX_DELAY;
            return Math.floor(Math.random() * (max - min + 1)) + min;
        }

        async simulateHumanBehavior() {
            if (!CRAWL_CONFIG.ANTI_DETECTION.enabled) return;

            // 模拟页面停留
            const stayTime = Math.random() *
                (CRAWL_CONFIG.ANTI_DETECTION.maxPageStay - CRAWL_CONFIG.ANTI_DETECTION.minPageStay) +
                CRAWL_CONFIG.ANTI_DETECTION.minPageStay;

            await new Promise(resolve => setTimeout(resolve, stayTime));

            // 模拟滚动行为
            if (CRAWL_CONFIG.ANTI_DETECTION.simulateScroll) {
                window.scrollBy(0, Math.random() * 200 - 100);
                await new Promise(resolve => setTimeout(resolve, 200));
                window.scrollBy(0, -(Math.random() * 200 - 100));
            }
        }

        getRandomUserAgent() {
            return this.userAgents[Math.floor(Math.random() * this.userAgents.length)];
        }
    }

    // 全局实例
    let antiDetectionManager;

    // ==================== 核心功能 ====================

    /**
     * 开始爬取数据（单窗口优化版本）
     */
    async function startCrawling() {
        console.log('[DEBUG] startCrawling函数开始执行');

        if (inFlightCrawls > 0) {
            if (!isCrawling) {
                updateStatus(ui('上一次任务正在收尾，请稍候。', 'The previous run is still finishing. Please wait.'), 'warning');
            }
            return;
        }

        const count = Number(document.getElementById('crawlCount')?.value);
        if (!Number.isInteger(count) || count < 1 || count > 10000) {
            updateStatus(ui('请输入 1 到 10000 之间的整数。', 'Enter a whole number from 1 to 10,000.'), 'warning');
            return;
        }

        isCrawling = true;
        inFlightCrawls++;

        // 初始化反检测管理器
        antiDetectionManager = new AntiDetectionManager();

        updateStatus(ui('初始化爬取系统...', 'Preparing to collect records…'));

        try {
            // 直接使用单窗口优化模式
            updateStatus(ui('开始爬取...', 'Collecting records…'));
            const results = await performCrawling(count);

            await exportResults(results);
            if (!isCrawling) {
                updateStatus(ui(`已停止，共获取 ${results.length} 条数据。`, `Stopped. Records collected: ${results.length}.`), 'warning');
            } else {
                updateStatus(ui(`处理结束，共获取 ${results.length}/${count} 条数据。`, `Finished. Records collected: ${results.length}/${count}.`), results.length < count ? 'warning' : 'success');
            }
        } catch (error) {
            console.error('爬取过程出错:', error);
            updateStatus(ui(`爬取失败: ${error.message}`, 'Collection failed. See the browser console for details.'), 'error');
        } finally {
            inFlightCrawls--;
            isCrawling = false;
        }
    }

    /**
     * 执行爬取操作（顺序保证并发优化版本 + 漏页检测）
     * @param {number} targetCount - 目标爬取数量
     * @returns {Array} 爬取结果数组
     */
    async function performCrawling(targetCount) {
        const allResults = [];
        let crawledCount = 0;
        const startTime = Date.now();
        let lastSaveCount = 0;
        let consecutiveErrors = 0;
        let currentPageNum = 1; // 当前页码跟踪

        // 初始化漏页检测
        PageTracker.init(targetCount);

        // URL去重和顺序保证机制
        const processedUrls = new Set();
        const processingUrls = new Set();
        let globalIndex = 0; // 全局索引保证顺序

        /**
         * 更新漏页信息显示
         */
        const updateMissingPagesDisplay = () => {
            const missingPagesElem = document.getElementById('missing-pages');
            if (missingPagesElem) {
                const missingInfo = PageTracker.getMissingPagesInfo();
                if (missingInfo) {
                    missingPagesElem.textContent = missingInfo;
                    missingPagesElem.style.display = 'block';
                } else {
                    missingPagesElem.style.display = 'none';
                }
            }
        };

        const updateProgress = () => {
            const elapsed = Date.now() - startTime;
            const eta = calculateETA(elapsed, crawledCount, targetCount - crawledCount);
            const percentage = Math.round(crawledCount / targetCount * 100);

            // 显示当前页码和漏页信息
            const pageInfo = ui(`第${currentPageNum}页`, `Page ${currentPageNum}`);
            const missingInfo = PageTracker.missingPages.length > 0
                ? ` | ⚠️ ${PageTracker.getMissingPagesInfo()}`
                : '';

            document.getElementById('progress').textContent =
                `${ui('已爬取', 'Collected')}: ${crawledCount}/${targetCount} (${percentage}%) | ${pageInfo} | ${eta}${missingInfo}`;

            updateMissingPagesDisplay();
        };

        const saveProgress = () => {
            if (crawledCount - lastSaveCount >= CRAWL_CONFIG.SAVE_INTERVAL) {
                // 只保存进度信息，不保存全部数据（防止localStorage溢出）
                try {
                    localStorage.setItem('cnki_crawler_progress', JSON.stringify({
                        count: crawledCount,
                        currentPage: currentPageNum,
                        timestamp: Date.now()
                    }));
                } catch (e) {
                    console.warn('[存储] localStorage可能已满，清理旧数据');
                    localStorage.removeItem('cnki_crawler_progress');
                }
                lastSaveCount = crawledCount;
            }
        };

        // URL去重检查
        function isUrlProcessed(url) {
            return processedUrls.has(url) || processingUrls.has(url);
        }

        // 标记URL正在处理
        function markUrlProcessing(url) {
            processingUrls.add(url);
        }

        // 标记URL处理完成
        function markUrlCompleted(url) {
            processingUrls.delete(url);
            processedUrls.add(url);
        }

        // 顺序保证的批处理并发函数
        async function processBatchConcurrently(batch, startIndex) {
            // 为每个项目添加原始索引和URL去重检查
            const indexedBatch = batch.map((item, batchIndex) => {
                const url = item.链接;
                if (!url || isUrlProcessed(url)) {
                    return null; // 跳过无效或重复的URL
                }
                markUrlProcessing(url);
                return {
                    ...item,
                    originalIndex: startIndex + batchIndex,
                    batchIndex,
                    url
                };
            }).filter(item => item !== null); // 过滤掉null项

            if (indexedBatch.length === 0) return [];

            // 并发处理保持索引
            const promises = indexedBatch.map(async (indexedItem) => {
                try {
                    const detailData = await fetchDetailData(indexedItem);
                    consecutiveErrors = 0; // 重置错误计数
                    markUrlCompleted(indexedItem.url);
                    return {
                        ...indexedItem,
                        ...detailData,
                        success: true
                    };
                } catch (error) {
                    consecutiveErrors++;
                    console.warn(`批次处理失败: ${indexedItem.Title?.substring(0, 30)}...`, error.message);
                    markUrlCompleted(indexedItem.url); // 即使失败也要标记完成，避免重复
                    return {
                        ...indexedItem,
                        success: false,
                        error: error.message
                    };
                }
            });

            const results = await Promise.allSettled(promises);
            const settledResults = results.map(result =>
                result.status === 'fulfilled' ? result.value : result.reason
            );

            // 按原始索引排序保证顺序
            settledResults.sort((a, b) => a.originalIndex - b.originalIndex);

            return settledResults;
        }

        // 动态计算延迟
        function calculateDynamicDelay() {
            if (consecutiveErrors >= 3) {
                return CRAWL_CONFIG.ERROR_BACKOFF; // 连续错误时增加延迟
            }
            if (consecutiveErrors === 0) {
                return CRAWL_CONFIG.MIN_DELAY; // 无错误时使用最小延迟
            }
            return CRAWL_CONFIG.DEFAULT_DELAY;
        }

        // 内存优化：减少清理频率，优先性能（支持大规模爬取）
        const BATCH_EXPORT_SIZE = 500; // 每500条数据清理一次内存（接近v2.0性能）
        const MAX_URL_CACHE = 1000; // URL缓存最大数量（减少清理频率）

        while (crawledCount < targetCount && isCrawling) {
            try {
                // 内存安全检查
                if (MemoryMonitor.isMemoryCritical()) {
                    console.log('内存清理中...');
                    updateStatus(ui('内存不足，正在清理...', 'Low memory. Cleaning up…'), 'warning');
                    forceMemoryCleanup();
                    await sleep(2000);

                    if (MemoryMonitor.isMemoryCritical()) {
                        console.log('内存仍不足，建议刷新页面');
                        updateStatus(ui('内存不足！建议刷新页面后减少爬取数量', 'Low memory. Reload the page and try a smaller record limit.'), 'error');
                    }
                }

                if (CRAWL_CONFIG.DEBUG_ENABLED) {
                    console.log(`[DEBUG] 主循环: crawledCount=${crawledCount}, targetCount=${targetCount}, 内存:${MemoryMonitor.getMemoryUsage()}%`);
                }

                // 记录页面开始爬取
                const expectedItemsOnPage = Math.min(PageTracker.itemsPerPage, targetCount - crawledCount);
                PageTracker.startPage(currentPageNum, expectedItemsOnPage);

                MemoryMonitor.checkpoint('开始页面解析');
                const pageResults = await parseCurrentPage(crawledCount);
                if (!isCrawling) break;
                MemoryMonitor.checkpoint('页面解析完成');

                if (CRAWL_CONFIG.DEBUG_ENABLED) {
                    console.log(`[DEBUG] 第${currentPageNum}页解析返回了 ${pageResults.length} 条结果`);
                }
                updateProgress();

                // 检测漏页情况
                if (pageResults.length === 0) {
                    console.warn(`[漏页检测] 第${currentPageNum}页没有解析到数据`);

                    // 尝试重试当前页（最多2次）
                    const retryCount = PageTracker.pages.get(currentPageNum)?.retries || 0;
                    if (retryCount < 2) {
                        console.log(`[漏页重试] 第${currentPageNum}页重试第${retryCount + 1}次`);
                        PageTracker.markRetry(currentPageNum);
                        updateStatus(ui(`第${currentPageNum}页数据为空，刷新重试...`, `Page ${currentPageNum} is empty. Reloading to retry…`), 'warning');

                        // 刷新当前页重新加载
                        const refreshBtn = document.querySelector('#PageNext[data-curpage]');
                        if (refreshBtn) {
                            refreshBtn.setAttribute('data-curpage', currentPageNum);
                            refreshBtn.click();
                            await sleep(1500);
                        } else {
                            await sleep(1000);
                        }
                        continue; // 重试当前页
                    }

                    // 重试失败，标记为漏页并翻到下一页
                    PageTracker.completePage(currentPageNum, 0);
                    updateStatus(ui(`第${currentPageNum}页数据为空，跳转下一页`, `Page ${currentPageNum} is empty. Moving to the next page.`), 'warning');

                    // 关键修复：翻到下一页，避免死循环
                    const nextBtn = document.querySelector('#PageNext');
                    if (nextBtn && !nextBtn.classList.contains('disabled')) {
                        currentPageNum++;
                        nextBtn.click();
                        await sleep(1500);
                    } else {
                        console.log('[翻页] 已到最后一页');
                        break;
                    }
                    continue; // 继续下一页循环
                } else {
                    // 记录页面完成
                    PageTracker.completePage(currentPageNum, pageResults.length);
                }

                // 批处理并发
                const remainingNeeded = targetCount - crawledCount;
                const itemsToProcess = pageResults.slice(0, remainingNeeded);
                const pageStartCount = crawledCount; // 记录本页开始时的数量

                // 分批处理
                for (let i = 0; i < itemsToProcess.length; i += CRAWL_CONFIG.BATCH_SIZE) {
                    if (!isCrawling) break;

                    const batch = itemsToProcess.slice(i, i + CRAWL_CONFIG.BATCH_SIZE);
                    updateStatus(ui(`第${currentPageNum}页 - 处理批次: ${Math.floor(i / CRAWL_CONFIG.BATCH_SIZE) + 1} (${batch.length}条)`, `Page ${currentPageNum}: batch ${Math.floor(i / CRAWL_CONFIG.BATCH_SIZE) + 1} (records: ${batch.length}).`), 'info');

                    // 传递当前globalIndex给批处理函数
                    const batchResults = await processBatchConcurrently(batch, globalIndex);

                    // 处理批次结果并更新globalIndex
                    for (const result of batchResults) {
                        // 清理临时字段，保持数据干净
                        const cleanedResult = { ...result };
                        delete cleanedResult.originalIndex;
                        delete cleanedResult.batchIndex;
                        delete cleanedResult.url;

                        allResults.push(cleanedResult);
                        crawledCount++;
                        globalIndex++; // 关键：正确递增全局索引

                        // 内存优化：每500条数据强制清理
                        if (crawledCount % BATCH_EXPORT_SIZE === 0 && crawledCount < targetCount) {
                            forceMemoryCleanup();

                            // 清理URL缓存防止内存膨胀
                            if (processedUrls.size > MAX_URL_CACHE) {
                                const excess = processedUrls.size - MAX_URL_CACHE;
                                const iterator = processedUrls.values();
                                for (let i = 0; i < excess; i++) {
                                    processedUrls.delete(iterator.next().value);
                                }
                            }
                        }

                        updateProgress();
                        const delay = calculateDynamicDelay();
                        await sleep(delay);
                    }
                }

                // 检查本页实际获取数量，判断是否漏页
                const pageActualCount = crawledCount - pageStartCount;
                if (pageActualCount < expectedItemsOnPage * 0.5 && expectedItemsOnPage > 5) {
                    console.warn(`[漏页检测] 第${currentPageNum}页实际获取${pageActualCount}条，预期${expectedItemsOnPage}条`);
                }

                // 反爬虫暂停（优化后更智能）
                if (crawledCount > 0 && crawledCount % CRAWL_CONFIG.PAUSE_INTERVAL === 0) {
                    updateStatus(ui(`${CRAWL_CONFIG.PAUSE_DURATION / 1000}秒后继续爬取避免反爬虫...`, `Pausing for ${CRAWL_CONFIG.PAUSE_DURATION / 1000}s…`), 'warning');
                    await sleep(CRAWL_CONFIG.PAUSE_DURATION);
                }

                // 自动翻页
                if (crawledCount < targetCount && isCrawling) {
                    const nextBtn = document.querySelector('#PageNext');
                    if (nextBtn && !nextBtn.classList.contains('disabled')) {
                        currentPageNum++; // 递增页码
                        console.log(`[翻页] 翻到第${currentPageNum}页`);
                        nextBtn.click();
                        await sleep(1500); // 优化：减少页面加载等待时间
                    } else {
                        console.log('[翻页] 没有更多页面，结束爬取');
                        break; // 没有更多页面
                    }
                }

            } catch (error) {
                console.error('爬取过程出错:', error);
                updateStatus(ui(`错误: ${error.message}`, 'An error occurred. See the browser console for details.'), 'error');
                consecutiveErrors++;

                // 标记当前页为漏页
                PageTracker.completePage(currentPageNum, 0);

                // 连续错误过多时停止
                if (consecutiveErrors >= 5) {
                    updateStatus(ui('连续错误过多，停止爬取', 'Too many consecutive errors. Collection stopped.'), 'error');
                    break;
                }
            }
        }

        // 爬取完成后，尝试重新爬取漏页
        const pagesToRetry = PageTracker.getPagesToRetry();
        if (pagesToRetry.length > 0 && isCrawling && crawledCount < targetCount) {
            console.log(`[漏页重试] 发现${pagesToRetry.length}个漏页需要重试: ${pagesToRetry.join(', ')}`);
            updateStatus(ui(`正在重试${pagesToRetry.length}个漏页...`, `Retrying missing pages: ${pagesToRetry.length}…`), 'warning');

            for (const pageNum of pagesToRetry) {
                if (!isCrawling) break;

                console.log(`[漏页重试] 跳转到第${pageNum}页重新爬取`);
                updateStatus(ui(`重试第${pageNum}页...`, `Retrying page ${pageNum}…`), 'info');

                // 使用data-curpage机制精准跳转（v3.0增强版）
                const pageLink = document.querySelector('.pagesnums a[data-curpage], #PageNext[data-curpage]');
                if (pageLink) {
                    pageLink.setAttribute('data-curpage', pageNum);
                    pageLink.click();
                    await sleep(1500);
                    if (!isCrawling) break;
                    currentPageNum = pageNum;

                    // 重新解析页面
                    const retryResults = await parseCurrentPage(crawledCount);
                    if (!isCrawling) break;
                    if (retryResults.length > 0) {
                        console.log(`[漏页重试] 第${pageNum}页重试成功，获取${retryResults.length}条`);
                        PageTracker.completePage(pageNum, retryResults.length);

                        // 从漏页列表中移除
                        const idx = PageTracker.missingPages.indexOf(pageNum);
                        if (idx > -1) PageTracker.missingPages.splice(idx, 1);

                        // 处理重试获取的数据
                        for (const item of retryResults) {
                            if (!isCrawling || crawledCount >= targetCount) break;
                            if (!isUrlProcessed(item.链接)) {
                                try {
                                    markUrlProcessing(item.链接);
                                    const detailData = await fetchDetailData(item);
                                    markUrlCompleted(item.链接);
                                    allResults.push({ ...item, ...detailData });
                                    crawledCount++;
                                    updateProgress();
                                } catch (e) {
                                    markUrlCompleted(item.链接);
                                }
                            }
                        }
                    } else {
                        console.warn(`[漏页重试] 第${pageNum}页重试仍失败`);
                    }
                } else {
                    console.warn(`[漏页重试] 无法跳转到第${pageNum}页`);
                }
            }
        }

        // 显示最终漏页统计
        const stats = PageTracker.getStats();
        if (stats.missing > 0) {
            console.warn(`[爬取完成] 共${stats.total}页，成功${stats.completed}页，漏页${stats.missing}页: ${stats.missingPages.join(', ')}`);
            updateStatus(ui(`完成! 漏页: ${stats.missingPages.join(', ')}页`, `Finished with missing pages: ${stats.missingPages.join(', ')}.`), 'warning');
        }

        return allResults;
    }

    /**
     * 睡眠函数
     * @param {number} ms - 毫秒数
     * @returns {Promise} Promise对象
     */
    function sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    /**
     * 内存监控工具（增强版）
     */
    const MemoryMonitor = {
        enabled: true,
        logs: [],
        warningThreshold: 0.8,  // 80%警告（提高阈值）
        criticalThreshold: 0.9, // 90%紧急（提高阈值）

        start() {
            if (!this.enabled || !performance.memory) return;
            this.logs = [];
        },

        /** 检查内存是否危险 */
        isMemoryCritical() {
            if (!performance.memory) return false;
            return performance.memory.usedJSHeapSize / performance.memory.jsHeapSizeLimit > this.criticalThreshold;
        },

        /** 获取当前内存使用百分比 */
        getMemoryUsage() {
            if (!performance.memory) return 0;
            return Math.round(performance.memory.usedJSHeapSize / performance.memory.jsHeapSizeLimit * 100);
        },

        checkpoint(label) {
            if (!this.enabled || !performance.memory) return;
            const memory = performance.memory;
            const usagePercent = memory.usedJSHeapSize / memory.jsHeapSizeLimit;

            // 只保留最近10条日志防止日志本身占用内存
            if (this.logs.length > 10) {
                this.logs.shift();
            }

            this.logs.push({
                label,
                used: Math.round(memory.usedJSHeapSize / 1024 / 1024),
                total: Math.round(memory.totalJSHeapSize / 1024 / 1024),
                limit: Math.round(memory.jsHeapSizeLimit / 1024 / 1024),
                timestamp: Date.now()
            });

            // 内存警告
            if (usagePercent > this.criticalThreshold) {
                console.log('内存使用过高，自动清理');
                forceMemoryCleanup();
            }
        },

        getReport() {
            if (!this.enabled || this.logs.length === 0) return null;
            const start = this.logs[0];
            const end = this.logs[this.logs.length - 1];
            return {
                startMemory: start.used,
                endMemory: end.used,
                peakMemory: Math.max(...this.logs.map(l => l.used)),
                memoryGrowth: end.used - start.used,
                checkpoints: this.logs
            };
        }
    };

    /**
     * 解析当前页面数据
     * @param {number} globalCount - 全局计数
     * @returns {Array} 页面数据数组
     */
    async function parseCurrentPage(globalCount) {
        const results = [];
        const titleElements = document.querySelectorAll('.fz14');

        if (titleElements.length === 0) {
            return results;
        }

        for (let index = 0; index < titleElements.length; index++) {
            const elem = titleElements[index];
            try {
                const row = elem.closest('tr');
                if (!row) {
                    if (CRAWL_CONFIG.DEBUG_ENABLED) {
                        console.log(`[DEBUG] 第${index}个元素找不到父级tr`);
                    }
                    continue;
                }

                const cells = row.querySelectorAll('td');
                if (cells.length < 7) {
                    if (CRAWL_CONFIG.DEBUG_ENABLED) {
                        console.log(`[DEBUG] 第${index}个元素单元格数量不足 (${cells.length} < 7)`);
                    }
                    continue;
                }

                // 获取引用量 - 直接从页面获取
                const quoteElement = cells[5]?.querySelector('.quoteCnt, a[href*="cite"]');
                let quoteCount = quoteElement?.textContent?.trim() || '0';
                // 如果引用量为空或非数字，尝试其他方式
                if (!quoteCount || quoteCount === '' || isNaN(parseInt(quoteCount))) {
                    const quoteText = cells[5]?.textContent?.trim() || '0';
                    const quoteMatch = quoteText.match(/\d+/);
                    quoteCount = quoteMatch ? quoteMatch[0] : '0';
                }

                // 获取下载量 - 使用更可靠的等待策略
                const downloadElement = cells[6]?.querySelector('.downloadCnt, a[href*="download"]');
                let downloadCount = '0';

                if (downloadElement) {
                    // 使用setTimeout进行可靠等待，最多等待2秒
                    const waitForDownload = () => {
                        return new Promise(resolve => {
                            let attempts = 0;
                            const maxAttempts = 40; // 2秒，每50ms检查一次

                            const checkDownload = () => {
                                const text = downloadElement.textContent?.trim();
                                // 检查是否有有效数字
                                if (text && /^\d+$/.test(text) && text !== '0') {
                                    resolve(text);
                                } else if (attempts < maxAttempts) {
                                    attempts++;
                                    setTimeout(checkDownload, 50);
                                } else {
                                    // 最后尝试直接获取
                                    const finalText = downloadElement.textContent?.trim();
                                    resolve(finalText && /^\d+$/.test(finalText) ? finalText : '0');
                                }
                            };
                            checkDownload();
                        });
                    };

                    downloadCount = await waitForDownload();
                } else {
                    // 尝试从cells[6]直接获取数字
                    const downloadText = cells[6]?.textContent?.trim() || '0';
                    const downloadMatch = downloadText.match(/\d+/);
                    downloadCount = downloadMatch ? downloadMatch[0] : '0';
                }

                const result = {
                    SrcDatabase: '期刊',
                    Title: elem.textContent?.trim() || '',
                    Author: cells[2]?.textContent.trim() || '', // cells[2] = author class
                    Organ: '', // 将从详情页获取
                    Source: cells[3]?.textContent.trim() || '', // cells[3] = source class
                    Keyword: '', // 将从详情页获取
                    Summary: '', // 将从详情页获取
                    PubTime: cells[4]?.textContent.trim() || '', // cells[4] = date class
                    Quote: quoteCount, // 使用提取的引用量
                    Download: downloadCount, // 使用等待后的下载量数据
                    FirstDuty: '', // 将从详情页获取
                    Fund: '', // 将从详情页获取
                    Year: cells[4]?.textContent.trim().split('-')[0] || '',
                    DOI: '', // 将从详情页获取
                    链接: elem.href || ''
                };

                // 批量DEBUG日志：每5条或最后一条输出一次
                if (CRAWL_CONFIG.DEBUG_ENABLED && (index % 5 === 0 || index === titleElements.length - 1)) {
                    console.log(`[DEBUG] 第${index}个元素: ${result.Title?.substring(0, 30)}... | 下载量: ${result.Download} | 引用量: ${result.Quote}`);
                }

                results.push(result);
            } catch (error) {
                console.log(`解析第${globalCount + index + 1}条数据失败:`, error);
            }
        }

        console.log(`[DEBUG] parseCurrentPage完成，总共返回 ${results.length} 条结果`);
        return results;
    }

    /**
     * 提取年份
     * @param {string} pubTime - 发表时间
     * @returns {string} 年份
     */
    function extractYear(pubTime) {
        const yearMatch = pubTime.match(/(\d{4})/);
        return yearMatch ? yearMatch[1] : '';
    }

    /**
     * 获取详情数据
     * @param {Object} baseData - 基础数据
     * @returns {Promise<Object>} 详情数据
     */
    async function fetchDetailData(baseData) {
        if (!baseData.链接) {
            console.log('[DEBUG] 没有详情页链接，返回空数据');
            return getEmptyDetailData();
        }

        console.log(`[DEBUG] 开始获取详情页数据: ${baseData.Title?.substring(0, 30)}...`);

        // 优先使用GM_xmlhttpRequest（轻量级，不加载资源）
        let result;
        try {
            result = await fetchDetailDataWithGM(baseData);
            if (result && (result.Summary || result.Organ || result.Keyword)) {
                return result;
            }
        } catch (e) {
            console.log('[DEBUG] GM请求失败，回退到iframe');
        }

        // 回退只补缺失值；不能丢掉静态页面中已有的 DOI 等字段。
        try {
            const fallback = await fetchDetailDataWithIframe(baseData);
            return Object.fromEntries(Object.keys(getEmptyDetailData()).map(
                key => [key, result?.[key] || fallback?.[key] || '']
            ));
        } catch (error) {
            if (result && Object.values(result).some(Boolean)) return result;
            throw error;
        }
    }

    /**
     * 使用GM_xmlhttpRequest获取详情页（轻量级，不加载图片/脚本）
     * @param {Object} baseData - 基础数据
     * @returns {Promise<Object>} 详情数据
     */
    async function fetchDetailDataWithGM(baseData) {
        const detailUrl = baseData.链接;
        if (!detailUrl) return getEmptyDetailData();

        return new Promise((resolve) => {
            const timeoutId = setTimeout(() => {
                resolve(getEmptyDetailData());
            }, 5000);

            GM_xmlhttpRequest({
                method: 'GET',
                url: detailUrl,
                timeout: 5000,
                onload: function (response) {
                    clearTimeout(timeoutId);
                    try {
                        // 创建临时DOM解析HTML（不会加载任何资源）
                        const parser = new DOMParser();
                        const doc = parser.parseFromString(response.responseText, 'text/html');

                        const detail = {
                            Keyword: extractKeywords(doc),
                            Summary: extractAbstract(doc),
                            Fund: extractFund(doc),
                            DOI: extractDOI(doc),
                            FirstDuty: extractFirstAuthor(doc),
                            Organ: extractOrgan(doc)
                        };

                        resolve(detail);
                    } catch (e) {
                        resolve(getEmptyDetailData());
                    }
                },
                onerror: function () {
                    clearTimeout(timeoutId);
                    resolve(getEmptyDetailData());
                },
                ontimeout: function () {
                    clearTimeout(timeoutId);
                    resolve(getEmptyDetailData());
                }
            });
        });
    }

    /**
     * 使用iframe方法获取详情页数据（基于旧版本成功策略 - 内存优化版）
     * @param {Object} baseData - 基础数据
     * @returns {Promise<Object>} 详情数据
     */
    async function fetchDetailDataWithIframe(baseData) {
        const detailUrl = baseData.链接;
        if (!detailUrl) {
            console.log('[DEBUG] 详情URL为空');
            return getEmptyDetailData();
        }

        // 等待iframe数量降低到安全范围（带超时和主动清理）
        let waitCount = 0;
        while (activeIframes.size >= MAX_CONCURRENT_IFRAMES) {
            await new Promise(r => setTimeout(r, 100));
            waitCount++;

            // 每等待500ms主动触发一次清理
            if (waitCount % 5 === 0) {
                cleanupOrphanedIframes();
            }

            // 等待超过3秒，强制清理并继续
            if (waitCount > 30) {
                console.log('[iframe] 等待超时，强制清理');
                forceMemoryCleanup();
                break;
            }
        }

        const iframeId = ++iframeCounter;

        return new Promise((resolve) => {
            let iframe = document.createElement('iframe');
            iframe.style.cssText = 'display:none;width:0;height:0;border:0;position:absolute;left:-9999px;';
            iframe.setAttribute('sandbox', 'allow-same-origin allow-scripts');
            iframe.dataset.iframeid = iframeId;
            iframe.dataset.createtime = Date.now().toString();

            activeIframes.add(iframeId);

            let resolved = false;
            let timeoutId;
            let retryTimeoutIds = [];

            const cleanup = () => {
                // 清理所有定时器
                if (timeoutId) clearTimeout(timeoutId);
                retryTimeoutIds.forEach(id => clearTimeout(id));
                retryTimeoutIds = [];

                // 从跟踪列表移除（优先执行，确保不会阻塞新iframe创建）
                activeIframes.delete(iframeId);

                if (iframe) {
                    try {
                        // v2.0核心清理策略：简单直接
                        if (iframe.contentWindow) {
                            iframe.contentWindow.stop?.();
                        }
                        iframe.src = 'about:blank';
                        iframe.onload = null;
                        iframe.onerror = null;
                        if (iframe.parentNode) {
                            iframe.parentNode.removeChild(iframe);
                        }
                    } catch (e) { }
                    iframe = null;
                }
            };

            const tryExtract = (doc, attempt) => {
                try {
                    const detail = {
                        Keyword: extractKeywords(doc),
                        Summary: extractAbstract(doc),
                        Fund: extractFund(doc),
                        DOI: extractDOI(doc),
                        FirstDuty: extractFirstAuthor(doc),
                        Organ: extractOrgan(doc)
                    };

                    const criticalFields = [detail.Organ, detail.FirstDuty, detail.Summary];
                    const hasCriticalData = criticalFields.some(v => v && v.length > 5);

                    if (hasCriticalData || attempt >= 3) {
                        resolved = true;
                        cleanup();
                        resolve(detail);
                    } else {
                        const retryId = setTimeout(() => tryExtract(doc, attempt + 1), 1000);
                        retryTimeoutIds.push(retryId);
                    }
                } catch (error) {
                    if (attempt >= 3) {
                        resolved = true;
                        cleanup();
                        resolve(getEmptyDetailData());
                    } else {
                        const retryId = setTimeout(() => tryExtract(doc, attempt + 1), 1000);
                        retryTimeoutIds.push(retryId);
                    }
                }
            };

            timeoutId = setTimeout(() => {
                if (!resolved) {
                    resolved = true;
                    cleanup();
                    resolve(getEmptyDetailData());
                }
            }, 5000); // iframe仅作备用，缩短超时到5秒

            iframe.onload = function () {
                try {
                    const doc = iframe.contentDocument || iframe.contentWindow.document;
                    const loadTimeoutId = setTimeout(() => {
                        if (!resolved) {
                            tryExtract(doc, 1);
                        }
                    }, 800);
                    retryTimeoutIds.push(loadTimeoutId);
                } catch (error) {
                    resolved = true;
                    cleanup();
                    resolve(getEmptyDetailData());
                }
            };

            iframe.onerror = function () {
                resolved = true;
                cleanup();
                resolve(getEmptyDetailData());
            };

            document.body.appendChild(iframe);
            iframe.src = detailUrl;
        });
    }

    /**
     * 获取空的详情数据结构
     * @returns {Object} 空的详情数据
     */
    function getEmptyDetailData() {
        return {
            Keyword: '',
            Summary: '',
            Fund: '',
            DOI: '',
            FirstDuty: '',
            Organ: ''
        };
    }

    /**
     * 提取机构信息（从详情页）
     * @param {Document} doc - 文档对象
     * @returns {string} 机构信息
     */
    function extractOrgan(doc) {
        console.log('[DEBUG] 开始从详情页提取机构信息');

        // 增强的机构信息选择器，覆盖CNKI所有可能的页面结构
        const selectors = [
            'h3.author:last-child a',      // 单位信息在第二个h3.author中
            'h3.author:nth-child(2) a',    // 第h3.author:nth-child(2) a
            'h3.author:not(:first-child) a', // 非第一个h3.author
            '.author:last-child a',
            '.author:nth-child(2) a',
            'h3.author a',                 // 任何h3.author中的链接
            '.author a',                   // 任何.author中的链接
            'h3:nth-child(3) a',           // 第三个h3中的链接
            'h3:nth-last-child(2) a',      // 倒数第二个h3中的链接
            '.orgn a',                     // 机构类中的链接
            '.organization a',             // 机构类中的链接
            '.unit a',                     // 单位类中的链接
            '.affiliation a',              // 所属机构类中的链接
            'span[class*="author"] a',     // 作者相关span中的链接
            'div[class*="author"] a',      // 作者相关div中的链接
            'p[class*="author"] a'         // 作者相关p中的链接
        ];

        let selectorIndex = 0;
        let triedSelectors = [];
        for (const selector of selectors) {
            selectorIndex++;
            const elem = doc.querySelector(selector);
            if (elem) {
                let organ = elem.textContent.trim();
                if (CRAWL_CONFIG.DEBUG_ENABLED) {
                    console.log(`[DEBUG] 选择器${selectorIndex} "${selector}" 找到内容: "${organ}"`);
                }

                // 清理和验证机构信息
                organ = organ.replace(/^\d+\.\s*/, ''); // 移除数字前缀
                organ = organ.replace(/[:：]\s*$/, ''); // 移除结尾冒号

                if (organ && organ.length > 3 && (
                    organ.includes('大学') || organ.includes('学院') ||
                    organ.includes('研究所') || organ.includes('医院') ||
                    organ.includes('学校') || organ.includes('系') ||
                    organ.includes('部') || organ.includes('中心') ||
                    organ.includes('实验室') || organ.includes('院') ||
                    organ.includes('公司') || organ.includes('企业') ||
                    organ.includes('集团') || organ.includes('有限')
                )) {
                    if (CRAWL_CONFIG.DEBUG_ENABLED) {
                        console.log(`[DEBUG] 机构信息提取成功(选择器${selectorIndex}): ${organ}`);
                    }
                    return organ;
                }
            } else {
                triedSelectors.push(selectorIndex);
            }
        }

        // 只在DEBUG模式下输出失败的选择器汇总
        if (CRAWL_CONFIG.DEBUG_ENABLED && triedSelectors.length > 0) {
            console.log(`[DEBUG] 选择器${triedSelectors.join(',')}未找到有效机构，尝试回退逻辑`);
        }

        // 尝试从作者信息中提取机构
        const authorElements = doc.querySelectorAll('.author, .author-info, h3.author');
        for (const authorElem of authorElements) {
            const text = authorElem.textContent.trim();

            // 查找包含机构关键词的部分
            const parts = text.split(/[\s;；,，]/);
            for (const part of parts) {
                const cleanPart = part.trim();
                if (cleanPart.length > 5 && (
                    cleanPart.includes('大学') || cleanPart.includes('学院') ||
                    cleanPart.includes('研究所') || cleanPart.includes('医院') ||
                    cleanPart.includes('学校') || cleanPart.includes('系') ||
                    cleanPart.includes('部') || cleanPart.includes('中心') ||
                    cleanPart.includes('实验室') || cleanPart.includes('院')
                )) {
                    if (CRAWL_CONFIG.DEBUG_ENABLED) {
                        console.log(`[DEBUG] 从作者信息中提取机构成功: ${cleanPart}`);
                    }
                    return cleanPart;
                }
            }
        }

        if (CRAWL_CONFIG.DEBUG_ENABLED) {
            console.log('[DEBUG] 详情页机构信息提取失败');
        }
        return '';
    }


    /**
     * 提取关键词
     * @param {Document} doc - 文档对象
     * @returns {string} 关键词
     */
    function extractKeywords(doc) {
        const selectors = [
            'p.keywords',
            '.keywords',
            '.keyword',
            '[data-field="keywords"]',
            'meta[name="keywords"]'
        ];

        for (const selector of selectors) {
            const elem = doc.querySelector(selector);
            if (elem) return elem.textContent.trim().replace(/[:：]\s*$/, '');
        }
        return '';
    }

    /**
     * 提取摘要
     * @param {Document} doc - 文档对象
     * @returns {string} 摘要
     */
    function extractAbstract(doc) {
        const selectors = [
            'span.abstract-text',
            '.abstract-text',
            '.abstract',
            '.summary',
            '[data-field="abstract"]'
        ];

        for (const selector of selectors) {
            const elem = doc.querySelector(selector);
            if (elem) return elem.textContent.trim();
        }
        return '';
    }

    /**
     * 提取第一作者
     * @param {Document} doc - 文档对象
     * @returns {string} 第一作者
     */
    function extractFirstAuthor(doc) {
        const selectors = [
            'h3.author span:first-child a',
            'h3.author span a:first-child',
            '.author span:first-child a',
            '.author a:first-child',
            '[class*="author"] span:first-child a',
            '[class*="author"] a:first-child'
        ];

        for (const selector of selectors) {
            const elem = doc.querySelector(selector);
            if (elem) {
                let author = elem.textContent.trim();
                author = author.replace(/[\d,，]+$/, '').trim();
                console.log(`[DEBUG] 第一责任人提取: "${author}"`);
                return author;
            }
        }
        return '';
    }

    /**
     * 提取基金信息
     * @param {Document} doc - 文档对象
     * @returns {string} 基金信息
     */
    function extractFund(doc) {
        const selectors = [
            'p.funds',
            '.funds',
            '.fund-info',
            '.funding',
            '.fund',
            '[data-field="fund"]'
        ];

        for (const selector of selectors) {
            const elem = doc.querySelector(selector);
            if (elem) {
                let fund = elem.textContent.trim();
                console.log(`[DEBUG] 基金信息原始提取: "${fund}"`);

                // 规范化分号间隔空格，将多个空格改为单个空格
                fund = fund.replace(/；\s+/g, '； ').replace(/\s+/g, ' ').trim();

                console.log(`[DEBUG] 基金信息格式化后: "${fund}"`);
                return fund;
            }
        }
        return '';
    }

    /**
     * 提取DOI
     * @param {Document} doc - 文档对象
     * @returns {string} DOI
     */
    function extractDOI(doc) {
        // 查找包含DOI的li元素
        const doiLis = doc.querySelectorAll('li.top-space');
        for (const li of doiLis) {
            const rowtit = li.querySelector('span.rowtit');
            if (rowtit && rowtit.textContent.includes('DOI')) {
                const p = li.querySelector('p');
                if (p && p.textContent.includes('.')) {
                    return p.textContent.trim();
                }
            }
        }

        // 备用选择器
        const fallbackSelectors = [
            '.doi',
            '[data-field="doi"]'
        ];

        for (const selector of fallbackSelectors) {
            const elem = doc.querySelector(selector);
            if (elem && elem.textContent && elem.textContent.includes('.')) {
                return elem.textContent.trim();
            }
        }
        const metadata = doc.querySelector('meta[name="citation_doi"]');
        const doi = metadata?.getAttribute('content')?.trim() || '';
        return /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?10\.\d{4,9}\/\S+$/i.test(doi) ? doi : '';
    }


    /**
     * 导出结果
     * @param {Array} data - 数据数组
     */
    async function exportResults(data) {
        const csvChecked = document.getElementById('format-csv').checked;
        const jsonChecked = document.getElementById('format-json').checked;

        if (!csvChecked && !jsonChecked) {
            updateStatus(ui('请至少选择一种导出格式', 'Select at least one export format.'), 'warning');
            return;
        }

        const processedData = processExportData(data);

        if (csvChecked) {
            await exportToCSV(processedData);
        }

        if (jsonChecked) {
            await exportToJSON(processedData);
        }

        const formats = [];
        if (csvChecked) formats.push('CSV');
        if (jsonChecked) formats.push('JSON');

        updateStatus(ui(`已导出${formats.join('和')}格式`, `Exported: ${formats.join(' and ')}.`), 'success');
    }

    /**
     * 处理导出数据
     * @param {Array} data - 原始数据
     * @returns {Array} 处理后的数据
     */
    function processExportData(data) {
        const orderedFields = ['SrcDatabase', 'Title', 'Author', 'Organ', 'Source', 'Keyword', 'Summary', 'PubTime', 'Quote', 'Download', 'FirstDuty', 'Fund', 'Year', 'DOI', '链接'];

        return data.map(item => {
            const filteredItem = {};
            orderedFields.forEach(field => {
                if (selectedFields.includes(field)) {
                    filteredItem[field] = item[field] || '';
                }
            });
            return filteredItem;
        });
    }

    /**
     * 导出为CSV格式
     * @param {Array} data - 数据数组
     */
    async function exportToCSV(data) {
        if (data.length === 0) return;

        const exportData = data.map(item => {
            const exportItem = {};
            Object.keys(item).forEach(field => {
                if (field === 'DOI') {
                    exportItem['DOI'] = item[field];
                } else if (field === '链接') {
                    exportItem['链接'] = item[field];
                } else if (FIELD_CONFIG[field]) {
                    exportItem[`${field}-${FIELD_CONFIG[field]}`] = item[field];
                }
            });
            return exportItem;
        });

        const headers = Object.keys(exportData[0]);
        const BOM = '\uFEFF';

        // 改进的CSV转义函数，正确处理引号、换行符和长文本
        const escapeCsvField = (field) => {
            if (field === null || field === undefined) return '';
            let str = String(field);

            // 检查是否需要引号包围（在转义之前检查）
            const needsQuotes = str.includes(',') || str.includes('"') || str.includes('\n') || str.length > 1000;

            // 转义字段内的双引号（CSV标准要求）
            str = str.replace(/"/g, '""');
            // 规范化换行符为单个\n
            str = str.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

            // 根据需要添加引号包围
            return needsQuotes ? `"${str}"` : str;
        };

        const csvContent = [
            headers.join(','),
            ...exportData.map(row => headers.map(h => escapeCsvField(row[h])).join(','))
        ].join('\n');

        // 添加UTF-8 BOM头确保Excel正确识别中文
        const csvWithBOM = '\uFEFF' + csvContent;
        const filename = generateExportFilename(data.length, 'csv');
        downloadFile(csvWithBOM, filename, 'text/csv;charset=utf-8');
    }

    /**
     * 导出为JSON格式
     * @param {Array} data - 数据数组
     */
    async function exportToJSON(data) {
        const exportData = data.map(item => {
            const exportItem = {};
            Object.keys(item).forEach(field => {
                if (field === 'DOI') {
                    exportItem['DOI'] = item[field];
                } else if (field === '链接') {
                    exportItem['链接'] = item[field];
                } else {
                    exportItem[`${field}-${FIELD_CONFIG[field]}`] = item[field];
                }
            });
            return exportItem;
        });

        const content = JSON.stringify(exportData, null, 2);
        const filename = generateExportFilename(data.length, 'json');
        downloadFile(content, filename, 'application/json');
    }

    /**
     * 下载文件
     * @param {string} content - 文件内容
     * @param {string} filename - 文件名
     * @param {string} mimeType - MIME类型
     */
    function downloadFile(content, filename, mimeType) {
        const blob = new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
    }

    /**
     * 更新状态显示
     * @param {string} message - 状态消息
     * @param {string} type - 状态类型
     */
    function updateStatus(message, type = 'info') {
        const statusElement = document.getElementById('status');
        if (!statusElement) return;

        const colors = {
            info: '#7f8c8d',
            success: UI_STYLES.SUCCESS_COLOR,
            warning: UI_STYLES.WARNING_COLOR,
            error: UI_STYLES.ERROR_COLOR
        };

        statusElement.style.color = colors[type] || colors.info;
        statusElement.textContent = message;
    }

    // ==================== 主程序入口 ====================

    /**
     * 检测是否在iframe中运行
     * @returns {boolean} 是否在iframe中
     */
    function isInIframe() {
        try {
            return window.self !== window.top;
        } catch (e) {
            return true; // 跨域iframe也返回true
        }
    }

    /**
     * 初始化程序
     */
    function initialize() {
        // 关键修复：在iframe中不运行脚本，避免iframe雪崩
        if (isInIframe()) {
            return; // 直接退出，不在iframe中运行
        }

        if (!document.body) {
            setTimeout(initialize, 1000);
            return;
        }

        if (document.getElementById('cnki-crawler-panel')) {
            console.log('CNKI爬取助手面板已存在');
            return;
        }

        console.log(`CNKI数据爬取助手 v${SCRIPT_VERSION} 已加载`);

        try {
            const panel = createControlPanel();
            if (panel) {
                registerLanguageMenu();
                console.log('控制面板初始化成功');
            }
        } catch (error) {
            console.error('初始化失败:', error);
        }
    }

    // 启动程序
    initialize();

})();
