// ==UserScript==
// @name         CNKI数据爬取助手-增强版
// @namespace    http://tampermonkey.net/
// @version      2.0
// @description  CNKI知网数据批量爬取工具-支持自定义字段、可拖拽、可折叠
// @author       Your Name
// @match        *://kns.cnki.net/*
// @match        *://*.cnki.net/*
// @grant        GM_xmlhttpRequest
// @grant        GM_download
// @grant        GM_setClipboard
// @run-at document-end
// ==/UserScript==

(function () {
    'use strict';

    console.log('CNKI爬取助手增强版脚本已加载');

    // 字段配置 - 英文-中文格式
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

    // 默认选中的字段 - 按照CNKI原生顺序
    let selectedFields = Object.keys(FIELD_CONFIG);

    // 面板状态
    let isCollapsed = false;

    function createControlPanel() {
        const panel = document.createElement('div');
        panel.id = 'cnki-crawler-panel';
        panel.style.cssText = `
            position: fixed;
            top: 100px;
            right: 20px;
            width: 320px;
            background: #ffffff;
            border: 1px solid #e0e0e0;
            border-radius: 8px;
            box-shadow: 0 4px 12px rgba(0,0,0,0.15);
            z-index: 10000;
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            transition: all 0.3s ease;
        `;

        panel.innerHTML = `
            <!-- 拖拽头部 -->
            <div id="panel-header" style="
                background: #2c5cc5;
                color: white;
                padding: 12px 15px;
                border-radius: 8px 8px 0 0;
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
                max-height: 600px;
                overflow: hidden;
                transition: max-height 0.3s ease;
            ">
                <div style="padding: 20px;">
                    <!-- 基本设置 -->
                    <div style="margin-bottom: 15px;">
                        <label style="display: block; margin-bottom: 5px; color: #333; font-size: 13px; font-weight: 500;">爬取数量</label>
                        <input type="number" id="crawlCount" value="20" min="1" max="1000" style="width: 100%; padding: 8px; border: 1px solid #ddd; border-radius: 4px; font-size: 13px; outline: none; transition: border-color 0.3s;">
                    </div>

                    <!-- 翻页控制 -->
                    <div style="margin-bottom: 15px;">
                        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px;">
                            <label style="color: #333; font-size: 13px; font-weight: 500;">页面导航</label>
                            <span id="page-info" style="color: #666; font-size: 12px;">第1页</span>
                        </div>
                        <div style="display: flex; gap: 8px; margin-bottom: 8px;">
                            <button id="prev-page-btn" style="
                                flex: 1;
                                padding: 6px 12px;
                                background: #f5f5f5;
                                border: 1px solid #ddd;
                                border-radius: 4px;
                                cursor: pointer;
                                font-size: 12px;
                                transition: all 0.2s;
                            ">&lt; 上一页</button>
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
                            <button id="next-page-btn" style="
                                flex: 1;
                                padding: 6px 12px;
                                background: #f5f5f5;
                                border: 1px solid #ddd;
                                border-radius: 4px;
                                cursor: pointer;
                                font-size: 12px;
                                transition: all 0.2s;
                            ">下一页 &gt;</button>
                        </div>
                    </div>

                    <div style="margin-bottom: 15px;">
                        <label style="display: block; margin-bottom: 5px; color: #333; font-size: 13px; font-weight: 500;">数据格式</label>
                        <div style="display: flex; flex-direction: column; gap: 6px;">
                            <label style="cursor: pointer; font-size: 12px; display: flex; align-items: center;">
                                <input type="checkbox" id="format-csv" value="csv" checked style="margin-right: 6px;">
                                CSV格式
                            </label>
                            <label style="cursor: pointer; font-size: 12px; display: flex; align-items: center;">
                                <input type="checkbox" id="format-json" value="json" style="margin-right: 6px;">
                                JSON格式
                            </label>
                        </div>
                    </div>

                    <!-- 字段选择 -->
                    <div style="margin-bottom: 15px;">
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                            <label style="color: #333; font-size: 13px; font-weight: 500;">选择导出字段</label>
                            <div style="display: flex; gap: 5px;">
                                <label style="cursor: pointer; color: #2c5cc5; font-size: 12px; text-decoration: underline; display: flex; align-items: center;">
                                    <input type="checkbox" id="select-all-checkbox" style="margin-right: 4px;">
                                    全选
                                </label>
                                <label style="cursor: pointer; #999; font-size: 12px; text-decoration: underline; display: flex; align-items: center;">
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
                            ${Object.entries(FIELD_CONFIG).map(([key, label]) => `
                                <label style="display: block; margin-bottom: 4px; font-size: 12px; cursor: pointer;">
                                    <input type="checkbox" value="${key}" ${selectedFields.includes(key) ? 'checked' : ''} style="margin-right: 6px;">
                                    ${key}-${label}
                                </label>
                            `).join('')}
                        </div>
                    </div>

                    <!-- 操作按钮 -->
                    <div style="display: flex; gap: 10px; margin-bottom: 12px;">
                        <button id="startCrawl" style="flex: 1; background: #2c5cc5; color: white; border: none; padding: 10px; border-radius: 4px; cursor: pointer; font-size: 13px; transition: background-color 0.2s;">开始爬取</button>
                        <button id="stopCrawl" style="flex: 1; background: #95a5a6; color: white; border: none; padding: 10px; border-radius: 4px; cursor: pointer; font-size: 13px; transition: background-color 0.3s;">停止</button>
                    </div>

                    <!-- 状态显示 -->
                    <div id="progress" style="margin-bottom: 8px; font-size: 12px; color: #2c5cc5; font-weight: 500;"></div>
                    <div id="status" style="font-size: 11px; color: #7f8c8d; line-height: 1.4;"></div>
                </div>
            </div>
        `;

        document.body.appendChild(panel);

        // 初始化折叠功能
        initCollapsible();

        // 初始化字段选择
        initFieldSelection();

        return panel;
    }

    // 折叠功能
    function initCollapsible() {
        const toggleBtn = document.getElementById('toggle-btn');
        const content = document.getElementById('panel-content');

        toggleBtn.addEventListener('click', () => {
            isCollapsed = !isCollapsed;

            if (isCollapsed) {
                content.style.maxHeight = '0';
                toggleBtn.style.transform = 'rotate(-90deg)';
            } else {
                content.style.maxHeight = '600px';
                toggleBtn.style.transform = 'rotate(0deg)';
            }
        });
    }

    // 字段选择功能
    function initFieldSelection() {
        const selectAllCheckbox = document.getElementById('select-all-checkbox');
        const selectNoneCheckbox = document.getElementById('select-none-checkbox');
        const checkboxes = document.querySelectorAll('#field-checkboxes input[type="checkbox"]');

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
                // 同步全选/全不选状态
                const allChecked = Array.from(checkboxes).every(c => c.checked);
                const noneChecked = Array.from(checkboxes).every(c => !c.checked);
                selectAllCheckbox.checked = allChecked;
                selectNoneCheckbox.checked = noneChecked;
            });
        });
    }

    function updateSelectedFields() {
        const checkboxes = document.querySelectorAll('#field-checkboxes input[type="checkbox"]:checked');
        selectedFields = Array.from(checkboxes).map(cb => cb.value);
        console.log('当前选择的字段:', selectedFields);
    }

    function parseCurrentPage(globalCount) {
        const results = [];
        const titleElements = document.querySelectorAll('.fz14');

        titleElements.forEach((elem, index) => {
            try {
                const row = elem.closest('tr');
                if (!row) return;

                const cells = row.querySelectorAll('td');
                if (cells.length < 7) return;

                // 根据实际HTML结构调整索引
                const result = {
                    SrcDatabase: '期刊', // 默认值，可能需要从其他地方获取
                    Title: elem.textContent.trim(),
                    Author: cells[2]?.textContent.trim() || '', // cells[2] = author class
                    Organ: '', // 从详情页获取
                    Source: cells[3]?.textContent.trim() || '', // cells[3] = source class
                    Keyword: '', // 从详情页获取
                    Summary: '', // 从详情页获取
                    PubTime: cells[4]?.textContent.trim() || '', // cells[4] = date class
                    Quote: cells[5]?.querySelector('.quoteCnt')?.textContent.trim() || '0', // cells[5] = quote class
                    Download: cells[6]?.querySelector('.downloadCnt')?.textContent.trim() || '0', // cells[6] = download class
                    FirstDuty: '', // 从详情页获取
                    Fund: '', // 从详情页获取
                    Year: cells[4]?.textContent.trim().split('-')[0] || '',
                    DOI: '', // 从详情页获取
                    链接: elem.href || ''
                };

                results.push(result);
            } catch (error) {
                console.log(`解析第${globalCount + index + 1}条数据失败:`, error);
            }
        });

        return results;
    }

    async function startCrawling() {
        const count = parseInt(document.getElementById('crawlCount').value);
        const progressDiv = document.getElementById('progress');
        const statusDiv = document.getElementById('status');

        let allResults = [];
        let crawledCount = 0;
        let isStopped = false;
        let lastSaveCount = 0;
        let startTime = Date.now();
        let totalProcessTime = 0;

        window.stopCrawling = () => { isStopped = true; };

        statusDiv.textContent = '开始爬取...';

        // 计算预计剩余时间
        const updateProgressWithETA = () => {
            const elapsed = Date.now() - startTime;
            const avgTimePerItem = crawledCount > 0 ? elapsed / crawledCount : 0;
            const remainingItems = count - crawledCount;
            const etaSeconds = Math.round(avgTimePerItem * remainingItems / 1000);
            const etaMinutes = Math.floor(etaSeconds / 60);
            const etaSecs = etaSeconds % 60;

            let etaText = '';
            if (etaMinutes > 0) {
                etaText = `预计剩余: ${etaMinutes}分${etaSecs}秒`;
            } else if (etaSecs > 0) {
                etaText = `预计剩余: ${etaSecs}秒`;
            } else {
                etaText = '即将完成';
            }

            progressDiv.textContent = `已爬取: ${crawledCount}/${count} (${Math.round(crawledCount / count * 100)}%) | ${etaText}`;
        };

        // 大规模爬取优化：每100条自动保存进度
        const saveProgress = () => {
            if (crawledCount - lastSaveCount >= 100) {
                localStorage.setItem('cnki_crawler_progress', JSON.stringify({
                    allResults,
                    crawledCount,
                    timestamp: Date.now()
                }));
                lastSaveCount = crawledCount;
                console.log(`进度已保存：${crawledCount}条数据`);
            }
        };

        while (crawledCount < count && !isStopped) {
            try {
                const pageResults = parseCurrentPage(crawledCount);
                updateProgressWithETA();

                for (let i = 0; i < pageResults.length && crawledCount < count && !isStopped; i++) {
                    const titleElements = document.querySelectorAll('.fz14');
                    const detail = await getDetailInfoStable(titleElements[i]);

                    if (detail && Object.keys(detail).length > 0) {
                        allResults.push({
                            ...pageResults[i],
                            ...detail
                        });
                        crawledCount++;
                        updateProgressWithETA();
                        statusDiv.textContent = `正在处理: ${pageResults[i].Title.substring(0, 30)}...`;
                        saveProgress(); // 保存进度
                    } else {
                        allResults.push(pageResults[i]);
                        crawledCount++;
                        updateProgressWithETA();
                        statusDiv.textContent = `处理: ${pageResults[i].Title.substring(0, 30)}... (基础数据)`;
                        saveProgress(); // 保存进度
                    }

                    // 大规模爬取优化：动态调整延迟
                    let delay = 1500;
                    if (count > 500) {
                        delay = 2000; // 大规模爬取增加延迟
                        if (crawledCount % 200 === 0) {
                            console.log('30秒后继续爬取避免反爬虫...');
                            await new Promise(resolve => setTimeout(resolve, 30000));
                        }
                    }

                    if (i < pageResults.length - 1 && crawledCount < count) {
                        await new Promise(resolve => setTimeout(resolve, delay));
                    }
                }

                if (crawledCount < count && !isStopped) {
                    const nextButton = document.querySelector('#PageNext');
                    if (nextButton && !nextButton.classList.contains('disabled')) {
                        statusDiv.textContent = '正在翻页...';
                        nextButton.click();
                        await new Promise(resolve => setTimeout(resolve, 2000));
                    } else {
                        statusDiv.textContent = '已到达最后一页';
                        break;
                    }
                }

            } catch (error) {
                console.log('爬取过程出错:', error);
                statusDiv.textContent = `错误: ${error.message}`;
                break;
            }
        }

        window.stopCrawling = null;

        if (!isStopped) {
            // 获取选中的格式
            const csvChecked = document.getElementById('format-csv').checked;
            const jsonChecked = document.getElementById('format-json').checked;

            if (csvChecked) exportData(allResults, 'csv');
            if (jsonChecked) exportData(allResults, 'json');

            const formats = [];
            if (csvChecked) formats.push('CSV');
            if (jsonChecked) formats.push('JSON');

            statusDiv.textContent = `爬取完成! 共获取 ${allResults.length} 条数据，已导出${formats.join('和')}格式`;
        } else {
            statusDiv.textContent = '爬取已停止';
        }
    }

    // 获取详细信息 - 改进的iframe方法，添加延迟和重试
    async function getDetailInfoStable(titleElement) {
        return new Promise((resolve) => {
            const detailUrl = titleElement.href;
            if (!detailUrl) {
                console.log('详情URL为空');
                resolve({});
                return;
            }

            console.log('开始获取详情页:', detailUrl);

            const iframe = document.createElement('iframe');
            iframe.style.display = 'none';
            iframe.style.width = '0';
            iframe.style.height = '0';
            iframe.setAttribute('sandbox', 'allow-same-origin allow-scripts');

            let resolved = false;
            let timeoutId;

            const cleanup = () => {
                if (timeoutId) clearTimeout(timeoutId);
                if (iframe && iframe.parentNode) {
                    iframe.parentNode.removeChild(iframe);
                }
            };

            const tryExtract = (doc, attempt) => {
                console.log(`尝试提取数据 (attempt ${attempt})...`);

                try {
                    const detail = {
                        Organ: extractOrgan(doc) || '',
                        Keyword: extractKeywords(doc) || '',
                        Summary: extractAbstract(doc) || '',
                        FirstDuty: extractFirstAuthor(doc) || '',
                        Fund: extractFund(doc) || '',
                        DOI: extractDOI(doc) || ''
                    };

                    console.log('提取结果:', detail);

                    const hasData = Object.values(detail).some(v => v !== '');
                    if (hasData || attempt >= 3) {
                        resolved = true;
                        cleanup();
                        resolve(detail);
                    } else {
                        console.log('无数据，1秒后重试...');
                        setTimeout(() => tryExtract(doc, attempt + 1), 1000);
                    }
                } catch (error) {
                    console.log('提取过程中出错:', error.message);
                    if (attempt >= 3) {
                        resolved = true;
                        cleanup();
                        resolve({});
                    } else {
                        console.log('出错，1秒后重试...');
                        setTimeout(() => tryExtract(doc, attempt + 1), 1000);
                    }
                }
            };

            timeoutId = setTimeout(() => {
                if (!resolved) {
                    console.log('详情页加载超时');
                    resolved = true;
                    cleanup();
                    resolve({});
                }
            }, 15000);

            iframe.onload = function () {
                try {
                    const doc = iframe.contentDocument || iframe.contentWindow.document;
                    console.log('iframe加载完成，等待动态内容...');

                    setTimeout(() => {
                        if (!resolved) {
                            tryExtract(doc, 1);
                        }
                    }, 1500);
                } catch (error) {
                    console.log('iframe访问出错:', error.message);
                    if (!resolved) {
                        resolved = true;
                        cleanup();
                        resolve({});
                    }
                }
            };

            iframe.onerror = function (error) {
                console.log('iframe加载失败');
                if (!resolved) {
                    resolved = true;
                    cleanup();
                    resolve({});
                }
            };

            document.body.appendChild(iframe);
            iframe.src = detailUrl;
        });
    }

    // 提取各种信息的辅助函数 - 基于真实HTML分析
    function extractOrgan(doc) {
        // 单位信息在第二个h3.author中
        const selectors = [
            'h3.author:last-child a',
            'h3.author:nth-child(2) a',
            'h3.author:not(:first-child) a',
            '.author:last-child a',
            '.author:nth-child(2) a'
        ];
        for (const selector of selectors) {
            const elem = doc.querySelector(selector);
            if (elem && (elem.textContent.includes('学院') || elem.textContent.includes('大学') || elem.textContent.includes('研究所'))) {
                return elem.textContent.trim();
            }
        }
        return '';
    }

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

    function extractFirstAuthor(doc) {
        // 第一责任人是第一个作者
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
                // 去除数字角标（如"邹新娴1,2"→"邹新娴"）
                author = author.replace(/\d+[,，]?\d*$/, '').trim();
                return author;
            }
        }
        return '';
    }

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
            if (elem) return elem.textContent.trim();
        }
        return '';
    }

    function extractDOI(doc) {
        // 先查找包含DOI文本的li元素，然后在其内部查找p标签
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

    // 导出数据
    function exportData(data, format) {
        let content, filename, mimeType;

        // 根据选择的字段过滤和排序数据 - 严格按照CNKI原生格式
        const filteredData = data.map(item => {
            const filteredItem = {};
            // 确保严格按照CNKI原生顺序，链接字段在最后
            const orderedFields = ['SrcDatabase', 'Title', 'Author', 'Organ', 'Source', 'Keyword', 'Summary', 'PubTime', 'Quote', 'Download', 'FirstDuty', 'Fund', 'Year', 'DOI', '链接'];

            orderedFields.forEach(field => {
                if (selectedFields.includes(field)) {
                    // 内部保持英文键名，仅在导出时转换为英文-中文格式
                    filteredItem[field] = item[field] || '';
                }
            });
            return filteredItem;
        });

        // 在导出时转换为优化的列名
        const exportData = filteredData.map(item => {
            const exportItem = {};
            Object.keys(item).forEach(field => {
                // 优化列名：DOI-DOI改为DOI，链接-链接改为链接，其他保持英文-中文格式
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

        switch (format) {
            case 'json':
                content = JSON.stringify(exportData, null, 2);
                filename = `CNKI数据_${new Date().toISOString().slice(0, 10)}.json`;
                mimeType = 'application/json';
                break;

            case 'csv':
                if (exportData.length > 0) {
                    const headers = Object.keys(exportData[0]);
                    const BOM = '\uFEFF';
                    const csvContent = [
                        headers.join(','),
                        ...exportData.map(row => headers.map(h => `"${row[h] || ''}"`).join(','))
                    ].join('\n');
                    content = BOM + csvContent;
                } else {
                    content = '\uFEFF';
                }
                filename = `CNKI数据_${new Date().toISOString().slice(0, 10)}.csv`;
                mimeType = 'text/csv;charset=utf-8';
                break;
        }

        const blob = new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
    }

    // 翻页功能
    function initPagination() {
        const prevBtn = document.getElementById('prev-page-btn');
        const nextBtn = document.getElementById('next-page-btn');
        const goPageBtn = document.getElementById('go-page-btn');
        const pageInput = document.getElementById('page-input');
        const pageInfo = document.getElementById('page-info');

        // 更新页码信息
        const updatePageInfo = () => {
            const pageMark = document.querySelector('.countPageMark, .pager .curr');
            if (pageMark) {
                const pageText = pageMark.textContent.trim();
                const currentPage = pageText.includes('/') ? pageText.split('/')[0] : pageText;
                pageInfo.textContent = `第${currentPage}页`;
                pageInput.value = currentPage;
            } else {
                pageInfo.textContent = '第1页';
                pageInput.value = '1';
            }
        };

        // 翻页按钮事件
        prevBtn.addEventListener('click', () => {
            const prevBtn = document.querySelector('#PagePrev');
            if (prevBtn && !prevBtn.classList.contains('disabled')) {
                prevBtn.click();
                setTimeout(updatePageInfo, 1000);
            }
        });

        nextBtn.addEventListener('click', () => {
            const nextBtn = document.querySelector('#PageNext');
            if (nextBtn && !nextBtn.classList.contains('disabled')) {
                nextBtn.click();
                setTimeout(updatePageInfo, 1000);
            }
        });

        // 页码跳转事件
        goPageBtn.addEventListener('click', () => {
            const targetPage = parseInt(pageInput.value);
            if (targetPage && targetPage > 0) {
                // 尝试通过URL参数跳转或点击页码
                const pageLinks = document.querySelectorAll('.pager a, .countPageMark a');
                for (const link of pageLinks) {
                    if (link.textContent.trim() === targetPage.toString()) {
                        link.click();
                        setTimeout(updatePageInfo, 1000);
                        return;
                    }
                }

                // 如果找不到对应页码链接，尝试构造URL
                const currentUrl = window.location.href;
                const newUrl = currentUrl.replace(/([?&])page=\d+/, '$1page=' + targetPage);
                if (newUrl !== currentUrl) {
                    window.location.href = newUrl;
                } else {
                    // 如果URL中没有page参数，添加它
                    const separator = currentUrl.includes('?') ? '&' : '?';
                    window.location.href = currentUrl + separator + 'page=' + targetPage;
                }
            }
        });

        // 回车键跳转
        pageInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                goPageBtn.click();
            }
        });

        // 按钮状态更新
        const updateButtonStates = () => {
            const prevBtn = document.querySelector('#PagePrev');
            const nextBtn = document.querySelector('#PageNext');

            document.getElementById('prev-page-btn').disabled = !prevBtn || prevBtn.classList.contains('disabled');
            document.getElementById('next-page-btn').disabled = !nextBtn || nextBtn.classList.contains('disabled');

            document.getElementById('prev-page-btn').style.opacity =
                (!prevBtn || prevBtn.classList.contains('disabled')) ? '0.5' : '1';
            document.getElementById('next-page-btn').style.opacity =
                (!nextBtn || nextBtn.classList.contains('disabled')) ? '0.5' : '1';
        };

        // 初始化页码和按钮状态
        updatePageInfo();
        updateButtonStates();

        // 定期更新页码和按钮状态
        setInterval(() => {
            updatePageInfo();
            updateButtonStates();
        }, 2000);
    }

    // 简化稳定的拖拽功能
    function initDragging() {
        const panel = document.getElementById('cnki-crawler-panel');
        const header = document.getElementById('panel-header');

        console.log('初始化拖拽功能:', panel ? '找到面板' : '未找到面板', header ? '找到头部' : '未找到头部');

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

            // 使用left/top而不是transform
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

    // 初始化
    function init() {
        if (!document.body) {
            setTimeout(init, 1000);
            return;
        }

        if (document.getElementById('cnki-crawler-panel')) {
            return;
        }

        const panel = createControlPanel();

        if (panel) {
            const startButton = document.getElementById('startCrawl');
            const stopButton = document.getElementById('stopCrawl');

            if (startButton) {
                startButton.addEventListener('click', startCrawling);
            }

            if (stopButton) {
                stopButton.addEventListener('click', () => {
                    document.getElementById('status').textContent = '已停止爬取';
                });
            }

            // 初始化翻页和拖拽功能
            initPagination();
            initDragging();
        }
    }

    init();
})();
