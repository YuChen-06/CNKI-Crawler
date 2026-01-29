// ==UserScript==
// @name         CNKI爬虫助手
// @namespace    http://tampermonkey.net/
// @version      2.0
// @description  CNKI知网数据批量爬取工具-支持自定义字段、可拖拽、可折叠、多格式导出
// @author       Yuchen
// @match        *://kns.cnki.net/*
// @match        *://*.cnki.net/*
// @grant        GM_xmlhttpRequest
// @grant        GM_download
// @grant        GM_setClipboard
// @grant        GM_openInTab
// @run-at document-end
// ==/UserScript==

/**
 * CNKI数据爬取助手 - 专业版
 * 
 * 功能特性：
 * - 翻页导航和页码跳转
 * - 多格式导出（CSV/JSON）
 * - 预计剩余时间显示
 * - 大规模爬取优化
 * - 数据自动清洗
 * 
 * @author Yuchen
 * @version 2.0
 */

(function () {
    'use strict';

    // ==================== 配置常量 ====================

    /**
     * 字段配置映射表
     * @type {Object.<string, string>}
     */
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

    /**
     * 爬取配置参数（大规模优化版本）
     */
    const CRAWL_CONFIG = {
        DEFAULT_DELAY: 300,            // 进一步降低基础延迟
        MIN_DELAY: 150,                // 最小延迟
        MAX_DELAY: 1000,               // 最大延迟
        ERROR_BACKOFF: 1200,           // 错误退避延迟
        LARGE_SCALE_DELAY: 400,        // 大规模爬取延迟
        LARGE_SCALE_THRESHOLD: 1000,   // 大规模爬取阈值
        CONCURRENCY_LIMIT: 3,          // 提升并发数到4
        BATCH_SIZE: 3,                 // 增加批处理到4
        PAUSE_INTERVAL: 50,            // 每50条暂停一次
        PAUSE_DURATION: 5000,          // 暂停5秒
        SAVE_INTERVAL: 20,             // 更频繁保存
        RETRY_COUNT: 2,                // 减少重试次数
        TIMEOUT: 5000,                 // 减少超时时间

        // 性能优化配置
        DEBUG_ENABLED: true,           // 开启DEBUG日志排查问题
        MEMORY_MONITORING: true,       // 启用内存监控

        // 新增：多窗口并发配置（暂时禁用，使用高效单窗口模式）
        MULTI_WINDOW_ENABLED: false,   // 禁用多窗口模式，使用高效单窗口
        MAX_WINDOWS: 3,                // 最大窗口数
        WINDOW_STRATEGY: 'load_balance', // 窗口策略：load_balance, round_robin
        CROSS_WINDOW_DELAY: 200,       // 窗口间延迟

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

    /**
     * UI样式配置
     */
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

    // ==================== 全局状态 ====================

    let selectedFields = Object.keys(FIELD_CONFIG);
    let isCollapsed = false;
    let isCrawling = false;

    // 内存管理：跟踪所有活跃的iframe
    const activeIframes = new Set();
    let iframeCounter = 0;
    const MAX_CONCURRENT_IFRAMES = 6; // 最大同时存在的iframe数量

    /**
     * 清理所有残留的隐藏iframe（内存泄漏防护）
     */
    function cleanupOrphanedIframes() {
        const allIframes = document.querySelectorAll('iframe[data-iframe-id]');
        let cleanedCount = 0;

        allIframes.forEach(iframe => {
            const id = parseInt(iframe.dataset.iframeId);
            // 如果iframe不在活跃列表中，或者已经存在超过30秒，清理它
            if (!activeIframes.has(id)) {
                try {
                    if (iframe.contentWindow) {
                        iframe.contentWindow.stop?.();
                    }
                    iframe.src = 'about:blank';
                    iframe.parentNode?.removeChild(iframe);
                    cleanedCount++;
                } catch (e) {
                    // 忽略错误
                }
            }
        });

        // 同时清理没有data-iframe-id的隐藏iframe（可能是之前版本遗留的）
        document.querySelectorAll('iframe[style*="display: none"], iframe[style*="display:none"]').forEach(iframe => {
            if (!iframe.dataset.iframeId && iframe.src?.includes('cnki.net')) {
                try {
                    iframe.src = 'about:blank';
                    iframe.parentNode?.removeChild(iframe);
                    cleanedCount++;
                } catch (e) {
                    // 忽略错误
                }
            }
        });

        if (cleanedCount > 0 && CRAWL_CONFIG.DEBUG_ENABLED) {
            console.log(`[内存清理] 清理了 ${cleanedCount} 个残留iframe`);
        }

        return cleanedCount;
    }

    // 每30秒自动清理一次残留iframe
    setInterval(cleanupOrphanedIframes, 30000);

    // ==================== 工具函数 ====================

    /**
     * 获取当前搜索条件/筛选规则
     * @returns {string} 搜索条件描述
     */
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

    /**
     * 生成精确时间戳（包含时分）
     * @returns {string} 格式化的时间字符串 YYYY-MM-DD_HHmm
     */
    function getFormattedTimestamp() {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        const hour = String(now.getHours()).padStart(2, '0');
        const minute = String(now.getMinutes()).padStart(2, '0');
        return `${year}-${month}-${day}_${hour}${minute}`;
    }

    /**
     * 生成导出文件名
     * @param {number} count - 数据条数
     * @param {string} format - 文件格式 (csv/json)
     * @returns {string} 文件名
     */
    function generateExportFilename(count, format) {
        const timestamp = getFormattedTimestamp();
        const condition = getSearchCondition();
        // 格式: CNKI_搜索条件_条数_时间.格式
        return `CNKI_${condition}_${count}条_${timestamp}.${format}`;
    }

    /**
     * 格式化时间显示
     * @param {number} seconds - 秒数
     * @returns {string} 格式化的时间字符串
     */
    function formatTime(seconds) {
        if (seconds < 60) {
            return `${seconds}秒`;
        }
        const minutes = Math.floor(seconds / 60);
        const remainingSeconds = seconds % 60;
        return remainingSeconds > 0 ? `${minutes}分${remainingSeconds}秒` : `${minutes}分`;
    }

    /**
     * 计算预计剩余时间
     * @param {number} elapsed - 已用时间（毫秒）
     * @param {number} completed - 已完成数量
     * @param {number} remaining - 剩余数量
     * @returns {string} 预计剩余时间
     */
    function calculateETA(elapsed, completed, remaining) {
        if (completed === 0) return '计算中...';

        const avgTimePerItem = elapsed / completed;
        const etaSeconds = Math.round(avgTimePerItem * remaining / 1000);

        return etaSeconds > 0 ? `预计剩余: ${formatTime(etaSeconds)}` : '即将完成';
    }

    /**
     * 清洗作者姓名，去除数字角标
     * @param {string} author - 原始作者姓名
     * @returns {string} 清洗后的作者姓名
     */
    function cleanAuthorName(author) {
        if (!author) return '';
        // 移除末尾的数字角标，如"邹新娴1,2" → "邹新娴"
        return author.replace(/\d+[,，]?\d*$/, '').trim();
    }

    /**
     * 生成唯一ID
     * @returns {string} 唯一标识符
     */
    function generateId() {
        return Date.now().toString(36) + Math.random().toString(36).substr(2);
    }

    // ==================== UI组件 ====================

    /**
     * 创建控制面板
     * @returns {HTMLElement} 面板DOM元素
     */
    function createControlPanel() {
        const panel = document.createElement('div');
        panel.id = 'cnki-crawler-panel';
        panel.className = 'cnki-crawler-panel';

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

    /**
     * 生成面板HTML结构
     * @returns {string} HTML字符串
     */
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
                <span style="font-size: 14px; font-weight: 500;">CNKI爬取助手 v2.0</span>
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

    /**
     * 生成基础设置HTML
     * @returns {string} HTML字符串
     */
    function generateBasicSettingsHTML() {
        return `
            <div style="margin-bottom: 15px;">
                <label style="display: block; margin-bottom: 5px; color: #333; font-size: 13px; font-weight: 500;">爬取数量</label>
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
     * 生成翻页控制HTML
     * @returns {string} HTML字符串
     */
    function generatePaginationHTML() {
        return `
            <div style="margin-bottom: 15px;">
                <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px;">
                    <label style="color: #333; font-size: 13px; font-weight: 500;">页面导航</label>
                    <span id="page-info" style="color: #666; font-size: 12px;">第1页</span>
                </div>
                <div style="display: flex; gap: 8px; margin-bottom: 8px;">
                    ${createNavigationButton('prev-page-btn', '< 上一页', 'flex: 1;')}
                    <div style="display: flex; align-items: center; gap: 4px; flex: 1;">
                        <input type="number" id="page-input" value="1" min="1" style="
                            width: 60px;
                            padding: 6px 8px;
                            border: 1px solid #ddd;
                            border-radius: 4px;
                            font-size: 12px;
                            text-align: center;
                            outline: none;
                        ">
                        <button id="go-page-btn" style="
                            padding: 6px 12px;
                            background: #f5f5f5;
                            border: 1px solid #ddd;
                            border-radius: 4px;
                            cursor: pointer;
                            font-size: 12px;
                            transition: all 0.2s;
                        ">跳转</button>
                    </div>
                    ${createNavigationButton('next-page-btn', '下一页 >', 'flex: 1;')}
                </div>
            </div>
        `;
    }

    /**
     * 生成导航按钮HTML
     * @param {string} id - 按钮ID
     * @param {string} text - 按钮文本
     * @param {string} additionalStyle - 额外样式
     * @returns {string} HTML字符串
     */
    function createNavigationButton(id, text, additionalStyle = '') {
        return `
            <button id="${id}" style="
                ${additionalStyle}
                padding: 6px 12px;
                background: #f5f5f5;
                border: 1px solid #ddd;
                border-radius: 4px;
                cursor: pointer;
                font-size: 12px;
                transition: all 0.2s;
            ">${text}</button>
        `;
    }

    /**
     * 生成格式选择HTML
     * @returns {string} HTML字符串
     */
    function generateFormatSelectionHTML() {
        return `
            <div style="margin-bottom: 15px;">
                <label style="display: block; margin-bottom: 5px; color: #333; font-size: 13px; font-weight: 500;">数据格式</label>
                <div style="display: flex; flex-direction: column; gap: 6px;">
                    ${createFormatCheckbox('format-csv', 'csv', true, 'CSV格式')}
                    ${createFormatCheckbox('format-json', 'json', false, 'JSON格式')}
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
                    <label style="color: #333; font-size: 13px; font-weight: 500;">选择导出字段</label>
                    <div style="display: flex; gap: 5px;">
                        <label style="cursor: pointer; color: ${UI_STYLES.PRIMARY_COLOR}; font-size: 12px; text-decoration: underline; display: flex; align-items: center;">
                            <input type="checkbox" id="select-all-checkbox" style="margin-right: 4px;">
                            全选
                        </label>
                        <label style="cursor: pointer; color: #999; font-size: 12px; text-decoration: underline; display: flex; align-items: center;">
                            <input type="checkbox" id="select-none-checkbox" style="margin-right: 4px;">
                            全不选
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
                ${key}-${label}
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
                ">开始爬取</button>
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
                ">停止</button>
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
     * 初始化翻页功能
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
            pageInfo.textContent = totalPages > 1 ? `第${currentPage}/${totalPages}页` : `第${currentPage}页`;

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
         * 精准跳转到指定页面（使用CNKI的data-curpage机制）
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
                updateStatus(`页码超出范围，最大${totalPages}页`, 'warning');
                return false;
            }

            if (targetPage === currentPage) {
                console.log('[翻页] 已在目标页');
                return true;
            }

            console.log(`[翻页] 准备从第${currentPage}页跳转到第${targetPage}页`);
            updateStatus(`正在跳转到第${targetPage}页...`, 'info');

            // 方法1（核心）: 使用CNKI的data-curpage机制
            const pageLink = document.querySelector('.pagesnums a[data-curpage], #PageNext[data-curpage], #Page_next_top[data-curpage]');
            if (pageLink) {
                console.log('[翻页] 使用data-curpage机制跳转');
                pageLink.setAttribute('data-curpage', targetPage);
                pageLink.click();
                await sleep(1500);
                updatePageInfo();
                return true;
            }

            // 方法2: 查找已存在的目标页码链接直接点击
            const existingPageLink = document.querySelector(`.pagesnums a[data-curpage="${targetPage}"]`);
            if (existingPageLink) {
                console.log('[翻页] 找到目标页码链接，直接点击');
                existingPageLink.click();
                await sleep(1500);
                updatePageInfo();
                return true;
            }

            // 方法3: 逐页翻到目标页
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
                updateStatus('已停止爬取', 'warning');
            });
        }
    }

    /**
     * 多窗口管理器（内存优化版）
     */
    class MultiWindowManager {
        constructor() {
            this.windowId = Date.now().toString();
            this.isPrimary = false;
            this.windows = new Map();
            this.taskQueue = [];
            this.completedTasks = new Map();
            this.eventListener = null; // 存储事件监听器引用
            this.initializeWindow();
        }

        initializeWindow() {
            // 清理过期窗口记录（超过30秒未活动的窗口）
            const existingWindows = JSON.parse(localStorage.getItem('cnki_windows') || '{}');
            const now = Date.now();
            const activeWindows = {};

            for (const [id, win] of Object.entries(existingWindows)) {
                // 保留30秒内活跃的窗口
                if (now - win.createdAt < 30000) {
                    activeWindows[id] = win;
                }
            }

            if (Object.keys(activeWindows).length === 0) {
                // 第一个窗口成为主窗口
                this.isPrimary = true;
                activeWindows[this.windowId] = {
                    id: this.windowId,
                    type: 'primary',
                    status: 'active',
                    createdAt: Date.now()
                };
                localStorage.setItem('cnki_windows', JSON.stringify(activeWindows));
                console.log(' 主窗口已初始化:', this.windowId);
            } else {
                // 成为从窗口
                this.isPrimary = false;
                activeWindows[this.windowId] = {
                    id: this.windowId,
                    type: 'secondary',
                    status: 'active',
                    createdAt: Date.now()
                };
                localStorage.setItem('cnki_windows', JSON.stringify(activeWindows));
                console.log(' 从窗口已初始化:', this.windowId);
                this.setupTaskListener();
            }

            // 设置窗口关闭监听
            window.addEventListener('beforeunload', () => {
                this.cleanup();
            });
        }

        setupTaskListener() {
            // 监听跨窗口任务广播
            this.eventListener = (e) => {
                if (e.key === 'cnki_task_broadcast') {
                    this.handleTaskBroadcast(JSON.parse(e.newValue));
                }
            };
            window.addEventListener('storage', this.eventListener);
        }

        handleTaskBroadcast(message) {
            if (message.windowId === this.windowId) return;

            if (message.type === 'task_assignment' && message.task.targetWindow === this.windowId) {
                this.executeAssignedTask(message.task);
            }
        }

        broadcastTask(task) {
            if (!this.isPrimary) return;

            const message = {
                type: 'task_assignment',
                windowId: this.windowId,
                task: task,
                timestamp: Date.now()
            };

            localStorage.setItem('cnki_task_broadcast', JSON.stringify(message));
            localStorage.removeItem('cnki_task_broadcast');
        }

        handleTaskBroadcast(message) {
            if (message.windowId === this.windowId) return;

            if (message.type === 'task_assignment' && message.task.targetWindow === this.windowId) {
                this.executeAssignedTask(message.task);
            }
        }

        async distributeTasks(totalCount) {
            if (!this.isPrimary) return;

            const windows = JSON.parse(localStorage.getItem('cnki_windows') || '[]');
            const tasksPerWindow = Math.ceil(totalCount / windows.length);

            windows.forEach((windowId, index) => {
                const task = {
                    windowId: windowId,
                    startIndex: index * tasksPerWindow,
                    endIndex: Math.min((index + 1) * tasksPerWindow, totalCount),
                    targetWindow: windowId
                };

                if (windowId === this.windowId) {
                    this.executeAssignedTask(task);
                } else {
                    this.broadcastTask(task);
                }
            });
        }

        async executeAssignedTask(task) {
            console.log(`窗口 ${this.windowId} 执行任务: ${task.startIndex}-${task.endIndex}`);
            // 这里调用原有的爬取逻辑
        }

        cleanup() {
            // 移除storage事件监听器防止内存泄漏
            if (this.eventListener) {
                window.removeEventListener('storage', this.eventListener);
                this.eventListener = null;
            }

            // 清理数据结构释放内存
            this.windows.clear();
            this.taskQueue = [];
            this.completedTasks.clear();

            // 清理窗口信息
            const windows = JSON.parse(localStorage.getItem('cnki_windows') || '{}');
            const filtered = Object.keys(windows).filter(id => id !== this.windowId);
            const newWindows = {};
            filtered.forEach(id => {
                newWindows[id] = windows[id];
            });
            localStorage.setItem('cnki_windows', JSON.stringify(newWindows));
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
    let multiWindowManager;
    let antiDetectionManager;

    // ==================== 核心功能 ====================

    /**
     * 开始爬取数据（多窗口优化版本）
     */
    async function startCrawling() {
        console.log('[DEBUG] startCrawling函数开始执行');

        if (isCrawling) {
            console.log('[DEBUG] 爬取正在进行中，直接返回');
            return;
        }

        isCrawling = true;
        const count = parseInt(document.getElementById('crawlCount').value);
        console.log(`[DEBUG] 用户输入的爬取数量: ${count}`);
        console.log(`[DEBUG] CRAWL_CONFIG.MULTI_WINDOW_ENABLED: ${CRAWL_CONFIG.MULTI_WINDOW_ENABLED}`);

        // 扩展支持大规模爬取（单窗口模式也支持10000条）
        const maxCount = 10000;
        console.log(`[DEBUG] 最大允许数量: ${maxCount}`);

        if (count <= 0 || count > maxCount) {
            console.log(`[DEBUG] 数量验证失败: ${count} <= 0 或 ${count} > ${maxCount}`);
            updateStatus(`请输入有效的爬取数量（1-${maxCount}）`, 'error');
            isCrawling = false;
            return;
        }

        // 初始化管理器
        console.log('[DEBUG] 开始初始化MultiWindowManager');
        multiWindowManager = new MultiWindowManager();
        console.log(`[DEBUG] MultiWindowManager初始化完成，isPrimary: ${multiWindowManager.isPrimary}`);

        antiDetectionManager = new AntiDetectionManager();

        updateStatus('初始化多窗口并发系统...');

        try {
            let results;
            const shouldUseMultiWindow = CRAWL_CONFIG.MULTI_WINDOW_ENABLED && count > 500;
            console.log(`[DEBUG] 是否使用多窗口模式: ${shouldUseMultiWindow} (MULTI_WINDOW_ENABLED=${CRAWL_CONFIG.MULTI_WINDOW_ENABLED}, count=${count})`);

            if (shouldUseMultiWindow) {
                // 大规模数据启用多窗口并发
                console.log('[DEBUG] 进入多窗口并发模式');
                updateStatus(`启用多窗口并发模式 (${CRAWL_CONFIG.MAX_WINDOWS}个窗口)...`);
                results = await performMultiWindowCrawling(count);
            } else {
                // 小规模数据使用单窗口优化
                console.log('[DEBUG] 进入单窗口优化模式');
                updateStatus('使用单窗口优化模式...');
                results = await performCrawling(count);
            }

            console.log(`[DEBUG] 爬取完成，获得 ${results.length} 条结果`);

            await exportResults(results);
            updateStatus(`爬取完成! 共获取 ${results.length} 条数据`, 'success');
        } catch (error) {
            console.error('爬取过程出错:', error);
            updateStatus(`爬取失败: ${error.message}`, 'error');
        } finally {
            isCrawling = false;
            if (multiWindowManager) {
                multiWindowManager.cleanup();
            }
        }
    }

    /**
     * 多窗口并发爬取主控函数
     * @param {number} totalCount - 总爬取数量
     * @returns {Array} 爬取结果数组
     */
    async function performMultiWindowCrawling(totalCount) {
        console.log(`[DEBUG] performMultiWindowCrawling开始，totalCount=${totalCount}`);
        console.log(`[DEBUG] multiWindowManager.isPrimary=${multiWindowManager.isPrimary}`);

        // 获取当前活跃窗口数
        const windows = JSON.parse(localStorage.getItem('cnki_windows') || '{}');
        const windowCount = Object.keys(windows).length;
        console.log(`[DEBUG] 当前活跃窗口数: ${windowCount}`);

        // 如果只有一个窗口且数据量大，自动打开新窗口
        if (windowCount <= 1 && totalCount > 500 && multiWindowManager.isPrimary) {
            const shouldAutoOpen = confirm(`检测到需要爬取${totalCount}条数据，是否自动打开${CRAWL_CONFIG.MAX_WINDOWS - 1}个新窗口进行并发爬取？\n\n点击"确定"自动打开新窗口\n点击"取消"使用单窗口模式`);

            if (shouldAutoOpen) {
                console.log('[DEBUG] 用户选择自动打开多窗口');
                updateStatus('正在自动打开新窗口...');

                // 使用GM_openInTab打开新标签页
                const currentUrl = window.location.href;
                const windowsToOpen = Math.min(CRAWL_CONFIG.MAX_WINDOWS - 1, 2); // 最多打开2个新窗口

                for (let i = 0; i < windowsToOpen; i++) {
                    try {
                        // 打开新标签页，不激活（在后台打开）
                        GM_openInTab(currentUrl, { active: false, insert: true });
                        console.log(`[DEBUG] 已打开第${i + 1}个新窗口`);
                        await new Promise(resolve => setTimeout(resolve, 500)); // 间隔500ms
                    } catch (e) {
                        console.error('[DEBUG] 打开新窗口失败:', e);
                    }
                }

                // 等待新窗口初始化
                updateStatus('等待新窗口初始化...');
                await new Promise(resolve => setTimeout(resolve, 3000));

                // 重新获取窗口数
                const updatedWindows = JSON.parse(localStorage.getItem('cnki_windows') || '{}');
                const updatedCount = Object.keys(updatedWindows).length;
                console.log(`[DEBUG] 新窗口打开后，当前窗口数: ${updatedCount}`);

                if (updatedCount > 1) {
                    updateStatus(`成功打开${updatedCount}个窗口，开始分配任务...`);
                } else {
                    console.log('[DEBUG] 新窗口未能成功初始化，使用单窗口模式');
                    updateStatus('新窗口初始化失败，使用单窗口模式...');
                    return await performCrawlingWithAntiDetection(totalCount);
                }
            } else {
                console.log('[DEBUG] 用户选择单窗口模式');
                updateStatus('单窗口模式执行...');
                return await performCrawlingWithAntiDetection(totalCount);
            }
        } else if (windowCount <= 1) {
            console.log('[DEBUG] 只有一个窗口，使用单窗口模式');
            updateStatus('单窗口模式执行...');
            return await performCrawlingWithAntiDetection(totalCount);
        }

        if (!multiWindowManager.isPrimary) {
            // 从窗口只执行分配的任务
            console.log('[DEBUG] 从窗口模式，返回空数组');
            updateStatus('等待主窗口分配任务...');
            return [];
        }

        console.log('[DEBUG] 主窗口模式，开始任务分配');
        updateStatus('主窗口：开始分配任务...');

        // 等待从窗口连接
        await new Promise(resolve => setTimeout(resolve, 2000));

        // 获取所有窗口（重新获取最新状态）
        const allWindows = JSON.parse(localStorage.getItem('cnki_windows') || '{}');
        const windowIds = Object.keys(allWindows);
        const taskPerWindow = Math.ceil(totalCount / windowIds.length);

        console.log(`[DEBUG] 发现${windowIds.length}个窗口: ${windowIds.join(', ')}`);
        updateStatus(`发现${windowIds.length}个窗口，每个窗口分配${taskPerWindow}条任务`);

        // 主窗口执行自己的任务
        const primaryTask = {
            startIndex: 0,
            endIndex: Math.min(taskPerWindow, totalCount)
        };

        updateStatus(`主窗口执行任务: ${primaryTask.startIndex}-${primaryTask.endIndex}`);
        const primaryResults = await performCrawlingWithAntiDetection(primaryTask.endIndex);

        // 等待从窗口完成（简化版本，实际需要更复杂的协调）
        await new Promise(resolve => setTimeout(resolve, 5000));

        return primaryResults;
    }

    /**
     * 集成反检测的爬取函数
     * @param {number} targetCount - 目标爬取数量
     * @returns {Array} 爬取结果数组
     */
    async function performCrawlingWithAntiDetection(targetCount) {
        return await performCrawling(targetCount);
    }

    /**
     * 执行爬取操作（顺序保证并发优化版本）
     * @param {number} targetCount - 目标爬取数量
     * @returns {Array} 爬取结果数组
     */
    async function performCrawling(targetCount) {
        const allResults = [];
        let crawledCount = 0;
        const startTime = Date.now();
        let lastSaveCount = 0;
        let consecutiveErrors = 0;

        // URL去重和顺序保证机制
        const processedUrls = new Set();
        const processingUrls = new Set();
        let globalIndex = 0; // 全局索引保证顺序

        const updateProgress = () => {
            const elapsed = Date.now() - startTime;
            const eta = calculateETA(elapsed, crawledCount, targetCount - crawledCount);
            const percentage = Math.round(crawledCount / targetCount * 100);

            document.getElementById('progress').textContent =
                `已爬取: ${crawledCount}/${targetCount} (${percentage}%) | ${eta}`;
        };

        const saveProgress = () => {
            if (crawledCount - lastSaveCount >= CRAWL_CONFIG.SAVE_INTERVAL) {
                localStorage.setItem('cnki_crawler_progress', JSON.stringify({
                    results: allResults,
                    count: crawledCount,
                    timestamp: Date.now()
                }));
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

        // 内存优化：分批处理和定期清理
        const BATCH_EXPORT_SIZE = 500; // 每500条数据清理一次内存

        while (crawledCount < targetCount && isCrawling) {
            try {
                if (CRAWL_CONFIG.DEBUG_ENABLED) {
                    console.log(`[DEBUG] 主循环: crawledCount=${crawledCount}, targetCount=${targetCount}, isCrawling=${isCrawling}`);
                }
                MemoryMonitor.checkpoint('开始页面解析');
                const pageResults = await parseCurrentPage(crawledCount);
                MemoryMonitor.checkpoint('页面解析完成');
                if (CRAWL_CONFIG.DEBUG_ENABLED) {
                    console.log(`[DEBUG] parseCurrentPage返回了 ${pageResults.length} 条结果`);
                }
                updateProgress();

                if (pageResults.length === 0) {
                    console.log('[DEBUG] 页面没有解析到数据，可能需要检查页面结构或翻页');
                    break;
                }

                // 批处理并发
                const remainingNeeded = targetCount - crawledCount;
                const itemsToProcess = pageResults.slice(0, remainingNeeded);
                console.log(`[DEBUG] 本批次需要处理 ${itemsToProcess.length} 条数据`);

                // 分批处理
                for (let i = 0; i < itemsToProcess.length; i += CRAWL_CONFIG.BATCH_SIZE) {
                    if (!isCrawling) break;

                    const batch = itemsToProcess.slice(i, i + CRAWL_CONFIG.BATCH_SIZE);
                    updateStatus(`并发处理批次: ${Math.floor(i / CRAWL_CONFIG.BATCH_SIZE) + 1} (${batch.length}条)`, 'info');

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
                        updateProgress();
                        saveProgress();
                    }

                    // 内存优化：每500条数据清理一次内存
                    if (crawledCount % BATCH_EXPORT_SIZE === 0 && crawledCount < targetCount) {
                        updateStatus(`内存优化：已处理${crawledCount}条，清理内存中...`, 'info');

                        // 手动触发垃圾回收提示
                        if (window.gc) {
                            window.gc();
                        }

                        // 短暂暂停让浏览器有时间清理内存
                        await sleep(1000);
                    }

                    // 批次间延迟
                    if (i + CRAWL_CONFIG.BATCH_SIZE < itemsToProcess.length && crawledCount < targetCount) {
                        const delay = calculateDynamicDelay();
                        await sleep(delay);
                    }
                }

                // 反爬虫暂停（优化后更智能）
                if (crawledCount > 0 && crawledCount % CRAWL_CONFIG.PAUSE_INTERVAL === 0) {
                    updateStatus(`${CRAWL_CONFIG.PAUSE_DURATION / 1000}秒后继续爬取避免反爬虫...`, 'warning');
                    await sleep(CRAWL_CONFIG.PAUSE_DURATION);
                }

                // 自动翻页
                if (crawledCount < targetCount && isCrawling) {
                    const nextBtn = document.querySelector('#PageNext');
                    if (nextBtn && !nextBtn.classList.contains('disabled')) {
                        nextBtn.click();
                        await sleep(1500); // 优化：减少页面加载等待时间
                    } else {
                        break; // 没有更多页面
                    }
                }

            } catch (error) {
                console.error('爬取过程出错:', error);
                updateStatus(`错误: ${error.message}`, 'error');
                consecutiveErrors++;

                // 连续错误过多时停止
                if (consecutiveErrors >= 5) {
                    updateStatus('连续错误过多，停止爬取', 'error');
                    break;
                }
            }
        }

        return allResults;
    }

    /**
     * 计算延迟时间
     * @param {number} totalCount - 总数量
     * @param {number} currentCount - 当前数量
     * @returns {number} 延迟时间（毫秒）
     */
    function calculateDelay(totalCount, currentCount) {
        if (totalCount > CRAWL_CONFIG.LARGE_SCALE_THRESHOLD) {
            return CRAWL_CONFIG.LARGE_SCALE_DELAY;
        }
        return CRAWL_CONFIG.DEFAULT_DELAY;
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
     * 内存监控工具
     */
    const MemoryMonitor = {
        enabled: true,
        logs: [],

        start() {
            if (!this.enabled || !performance.memory) return;
            this.logs = [];
        },

        checkpoint(label) {
            if (!this.enabled || !performance.memory) return;
            const memory = performance.memory;
            this.logs.push({
                label,
                used: Math.round(memory.usedJSHeapSize / 1024 / 1024),
                total: Math.round(memory.totalJSHeapSize / 1024 / 1024),
                limit: Math.round(memory.jsHeapSizeLimit / 1024 / 1024),
                timestamp: Date.now()
            });

            // 内存使用超过80%时警告
            if (memory.usedJSHeapSize / memory.jsHeapSizeLimit > 0.8) {
                console.warn(`[内存警告] 当前内存使用: ${Math.round(memory.usedJSHeapSize / 1024 / 1024)}MB (${Math.round(memory.usedJSHeapSize / memory.jsHeapSizeLimit * 100)}%)`);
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

        console.log(`[DEBUG] parseCurrentPage: 找到 ${titleElements.length} 个 .fz14 元素`);

        if (titleElements.length === 0) {
            console.log('[DEBUG] 没有找到任何.fz14元素，检查页面结构');
            console.log('[DEBUG] 页面URL:', window.location.href);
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
     * 提取单位信息
     * @param {HTMLElement} row - 表格行元素
     * @returns {string} 单位信息
     */
    function extractOrganFromRow(row) {
        // 首先检查实际的HTML结构
        console.log('[DEBUG] 检查机构信息提取，row内容:', row.innerHTML.substring(0, 200));

        // 尝试多种选择器提取机构信息
        const selectors = [
            'td:nth-child(3) .organ',  // 第3个td中的organ类
            'td:nth-child(3) .institution', // 第3个td中的institution类
            '.author-info .organ',    // 作者信息中的机构
            'td:nth-child(3) span:last-child', // 第3个td中最后一个span
            'td:nth-child(3) a', // 第3个td中的链接
            'td:nth-child(3) .author', // 第3个td中的author类
            'td:nth-child(3)' // 直接使用第3个td的文本内容
        ];

        for (const selector of selectors) {
            const organElement = row.querySelector(selector);
            if (organElement) {
                let organ = organElement.textContent.trim();
                console.log(`[DEBUG] 选择器 "${selector}" 找到内容: "${organ}"`);

                // 移除开头的数字前缀和点号（如 "1.中国人民大学体育部" -> "中国人民大学体育部"）
                organ = organ.replace(/^\d+\.\s*/, '');

                // 尝试从作者信息中分离机构
                if (organ.includes(';')) {
                    const parts = organ.split(';');
                    // 机构通常在最后一个部分，或者包含特定关键词
                    for (let i = parts.length - 1; i >= 0; i--) {
                        const part = parts[i].trim();
                        if (part.length > 5 && (
                            part.includes('大学') || part.includes('学院') ||
                            part.includes('研究所') || part.includes('医院') ||
                            part.includes('学校') || part.includes('系') ||
                            part.includes('部') || part.includes('中心') ||
                            part.includes('实验室') || part.includes('院')
                        )) {
                            console.log(`[DEBUG] 机构信息提取成功: ${part}`);
                            return part;
                        }
                    }
                }

                // 如果没有分号，直接检查是否包含机构关键词
                if (organ.length > 5 && (
                    organ.includes('大学') || organ.includes('学院') ||
                    organ.includes('研究所') || organ.includes('医院') ||
                    organ.includes('学校') || organ.includes('系') ||
                    organ.includes('部') || organ.includes('中心') ||
                    organ.includes('实验室') || organ.includes('院')
                )) {
                    console.log(`[DEBUG] 机构信息提取成功: ${organ}`);
                    return organ;
                }

                if (organ && organ.length > 2) { // 确保机构名有意义
                    console.log(`[DEBUG] 机构信息提取（备用）: ${organ}`);
                    return organ;
                }
            }
        }

        console.log('[DEBUG] 机构信息提取失败，使用空字符串');
        return '';
    }

    /**
     * 清理作者姓名中的机构信息
     * @param {string} authorText - 作者文本
     * @returns {string} 清理后的作者姓名
     */
    function cleanAuthorName(authorText) {
        if (!authorText) return '';

        // 分割作者和机构信息
        const parts = authorText.split(/[\s;；,，]/);
        const authors = [];
        const institutions = [];

        for (const part of parts) {
            const cleanPart = part.trim();
            if (!cleanPart) continue;

            // 判断是否为机构（包含特定关键词）
            if ((part.includes('学校') || part.includes('院') || part.includes('所') ||
                part.includes('系') || part.includes('室') || part.includes('部') ||
                part.includes('局') || part.includes('署') || part.includes('委员会') ||
                /\d+/.test(part) || // 包含数字的通常是机构
                part.length > 8)) { // 较长的文本更可能是机构
                institutions.push(part);
            }
        }

        return institutions.join(';') || authorText; // 如果没提取到机构，返回原文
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

        // 使用稳定的iframe方法获取详情页（参考旧版本成功策略）
        console.log('[DEBUG] 使用iframe方法获取详情页');
        return await fetchDetailDataWithIframe(baseData);
    }

    /**
     * 使用iframe方法获取详情页数据（基于旧版本成功策略）
     * @param {Object} baseData - 基础数据
     * @returns {Promise<Object>} 详情数据
     */
    async function fetchDetailDataWithIframe(baseData) {
        const detailUrl = baseData.链接;
        if (!detailUrl) {
            console.log('[DEBUG] 详情URL为空');
            return getEmptyDetailData();
        }

        console.log(`[DEBUG] 开始获取详情页: ${detailUrl}`);

        // 等待iframe数量降低到安全范围
        while (activeIframes.size >= MAX_CONCURRENT_IFRAMES) {
            await new Promise(r => setTimeout(r, 100));
        }

        const iframeId = ++iframeCounter;

        return new Promise((resolve) => {
            let iframe = document.createElement('iframe');
            iframe.style.cssText = 'display:none;width:0;height:0;border:0;position:absolute;left:-9999px;';
            iframe.setAttribute('sandbox', 'allow-same-origin allow-scripts');
            iframe.dataset.iframeId = iframeId;

            // 注册到全局跟踪
            activeIframes.add(iframeId);

            let resolved = false;
            let timeoutId;
            let retryTimeoutIds = []; // 跟踪所有重试定时器

            const cleanup = () => {
                if (timeoutId) clearTimeout(timeoutId);
                // 清理所有重试定时器
                retryTimeoutIds.forEach(id => clearTimeout(id));
                retryTimeoutIds = [];

                if (iframe) {
                    try {
                        // 停止iframe加载
                        if (iframe.contentWindow) {
                            iframe.contentWindow.stop?.();
                        }

                        // 清理iframe内容 - 简化版本，避免过度操作
                        const doc = iframe.contentDocument || iframe.contentWindow?.document;
                        if (doc) {
                            // 清空文档内容
                            doc.open();
                            doc.write('');
                            doc.close();
                        }

                        // 清理iframe窗口引用
                        if (iframe.contentWindow) {
                            iframe.contentWindow.onbeforeunload = null;
                            iframe.contentWindow.onload = null;
                            iframe.contentWindow.onerror = null;
                        }
                    } catch (e) {
                        // 忽略跨域错误
                    }

                    // 移除DOM元素
                    if (iframe.parentNode) {
                        iframe.parentNode.removeChild(iframe);
                    }

                    // 清理所有属性和引用
                    iframe.onload = null;
                    iframe.onerror = null;
                    iframe.src = 'about:blank';
                    iframe.removeAttribute('src');

                    // 从全局跟踪中移除
                    activeIframes.delete(iframeId);

                    // 强制垃圾回收提示
                    iframe = null;
                }
            };

            const tryExtract = (doc, attempt) => {
                console.log(`[DEBUG] 尝试提取数据 (第${attempt}次)...`);

                try {
                    const detail = {
                        Keyword: extractKeywords(doc),
                        Summary: extractAbstract(doc),
                        Fund: extractFund(doc),
                        DOI: extractDOI(doc),
                        FirstDuty: extractFirstAuthor(doc),
                        Organ: extractOrgan(doc)
                    };

                    console.log(`[DEBUG] 提取结果:`, detail);

                    // 智能重试：只检查关键字段（机构、第一责任人、摘要）
                    const criticalFields = [detail.Organ, detail.FirstDuty, detail.Summary];
                    const hasCriticalData = criticalFields.some(v => v && v.length > 5);

                    if (hasCriticalData || attempt >= 3) {
                        resolved = true;
                        cleanup();
                        console.log(`[DEBUG] 详情页数据获取成功: ${baseData.Title?.substring(0, 30)}...`);
                        resolve(detail);
                    } else {
                        console.log(`[DEBUG] 关键字段缺失，1秒后重试(第${attempt + 1}次)...`);
                        const retryId = setTimeout(() => tryExtract(doc, attempt + 1), 1000);
                        retryTimeoutIds.push(retryId);
                    }
                } catch (error) {
                    console.log('[DEBUG] 提取过程中出错:', error.message);
                    if (attempt >= 3) {
                        resolved = true;
                        cleanup();
                        resolve(getEmptyDetailData());
                    } else {
                        console.log('[DEBUG] 出错，1秒后重试...');
                        const retryId = setTimeout(() => tryExtract(doc, attempt + 1), 1000);
                        retryTimeoutIds.push(retryId);
                    }
                }
            };

            timeoutId = setTimeout(() => {
                if (!resolved) {
                    console.log('[DEBUG] 详情页加载超时');
                    resolved = true;
                    cleanup();
                    resolve(getEmptyDetailData());
                }
            }, 15000);

            iframe.onload = function () {
                try {
                    const doc = iframe.contentDocument || iframe.contentWindow.document;
                    console.log('[DEBUG] iframe加载完成，等待动态内容...');

                    const loadTimeoutId = setTimeout(() => {
                        if (!resolved) {
                            tryExtract(doc, 1);
                        }
                    }, 800); // 优化等待时间：0.8秒让动态内容加载
                    retryTimeoutIds.push(loadTimeoutId); // 跟踪加载等待定时器
                } catch (error) {
                    console.log('[DEBUG] iframe访问出错:', error.message);
                    resolved = true;
                    cleanup();
                    resolve(getEmptyDetailData());
                }
            };

            iframe.onerror = function () {
                console.log('[DEBUG] iframe加载出错');
                resolved = true;
                cleanup();
                resolve(getEmptyDetailData());
            };

            document.body.appendChild(iframe);
            iframe.src = detailUrl;
        });
    }

    /**
     * 使用GM_xmlhttpRequest获取详情页数据（备用方法）
     * @param {Object} baseData - 基础数据
     * @returns {Promise<Object>} 详情数据
     */
    async function fetchDetailDataWithGM(baseData) {
        return new Promise((resolve) => {
            GM_xmlhttpRequest({
                method: 'GET',
                url: baseData.链接,
                headers: {
                    'User-Agent': navigator.userAgent,
                    'Referer': 'https://kns.cnki.net/',
                    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
                },
                timeout: CRAWL_CONFIG.TIMEOUT,
                onload: function (response) {
                    try {
                        if (response.status === 200) {
                            const detailData = parseDetailPageHTML(response.responseText);
                            console.log(`[DEBUG] 详情页数据获取成功: ${baseData.Title?.substring(0, 30)}...`);
                            resolve(detailData);
                        } else {
                            console.warn(`[DEBUG] 详情页请求失败，状态码: ${response.status}`);
                            resolve(getEmptyDetailData());
                        }
                    } catch (error) {
                        console.error('[DEBUG] 解析详情页HTML失败:', error);
                        resolve(getEmptyDetailData());
                    }
                },
                onerror: function (error) {
                    console.error('[DEBUG] GM_xmlhttpRequest请求失败:', error);
                    resolve(getEmptyDetailData());
                },
                ontimeout: function () {
                    console.warn('[DEBUG] 详情页请求超时');
                    resolve(getEmptyDetailData());
                }
            });
        });
    }

    /**
     * 使用fetch API获取详情页数据（备用方案）
     * @param {Object} baseData - 基础数据
     * @returns {Promise<Object>} 详情数据
     */
    async function fetchDetailDataWithFetch(baseData) {
        try {
            const response = await fetch(baseData.链接, {
                method: 'GET',
                headers: {
                    'User-Agent': navigator.userAgent,
                    'Referer': 'https://kns.cnki.net/',
                    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
                }
            });

            if (response.ok) {
                const html = await response.text();
                const detailData = parseDetailPageHTML(html);
                console.log(`[DEBUG] fetch API详情页数据获取成功: ${baseData.Title?.substring(0, 30)}...`);
                return detailData;
            } else {
                console.warn(`[DEBUG] fetch API请求失败，状态码: ${response.status}`);
                return getEmptyDetailData();
            }
        } catch (error) {
            console.error('[DEBUG] fetch API请求失败:', error);
            return getEmptyDetailData();
        }
    }

    /**
     * 解析详情页HTML内容
     * @param {string} html - 详情页HTML
     * @returns {Object} 详情数据
     */
    function parseDetailPageHTML(html) {
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');

        return {
            Keyword: extractKeywords(doc),
            Summary: extractAbstract(doc),
            Fund: extractFund(doc),
            DOI: extractDOI(doc),
            FirstDuty: extractFirstAuthor(doc),
            Organ: extractOrgan(doc)
        };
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
            '[data-field="doi"]',
            'meta[name="citation_doi"]'
        ];

        for (const selector of fallbackSelectors) {
            const elem = doc.querySelector(selector);
            if (elem && elem.textContent && elem.textContent.includes('.')) {
                return elem.textContent.trim();
            }
        }
        return '';
    }


    /**
     * 导出结果
     * @param {Array} data - 数据数组
     */
    async function exportResults(data) {
        const csvChecked = document.getElementById('format-csv').checked;
        const jsonChecked = document.getElementById('format-json').checked;

        if (!csvChecked && !jsonChecked) {
            updateStatus('请至少选择一种导出格式', 'warning');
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

        updateStatus(`已导出${formats.join('和')}格式`, 'success');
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
     * 初始化程序
     */
    function initialize() {
        if (!document.body) {
            setTimeout(initialize, 1000);
            return;
        }

        if (document.getElementById('cnki-crawler-panel')) {
            console.log('CNKI爬取助手面板已存在');
            return;
        }

        console.log('CNKI数据爬取助手 v2.0 已加载');

        try {
            const panel = createControlPanel();
            if (panel) {
                console.log('控制面板初始化成功');
            }
        } catch (error) {
            console.error('初始化失败:', error);
        }
    }

    // 启动程序
    initialize();

})();
