# CNKI 爬虫助手 v4.0

`CNKI 爬虫助手 v4.0` 是一个运行在浏览器端的 Tampermonkey（油猴）脚本，用于在 CNKI 检索结果页中批量抓取条目并补全详情页元数据，最终导出为 **CSV（Excel 兼容）/ JSON** 文件。

本项目定位为 **单窗口稳定版**：不再支持历史版本中的“多窗口并发/多标签页通信”等高维护成本功能。

---

## 功能特性

- **自动抓取列表页与详情页**
  - 列表页解析：标题与入口链接等基础信息
  - 详情页解析（字段命中依赖 `GlobalConfig.SELECTORS.DETAIL`）：
    - 摘要（`Summary`）
    - 关键词（`Keyword`）
    - 基金（`Fund`）
    - DOI（`DOI`）
    - 第一责任人（`FirstDuty`）
    - 单位（`Organ`）

- **导出能力**
  - CSV 导出（带 BOM，Excel 打开不乱码）
  - JSON 导出（标准 JSON 序列化）

- **智能反爬请求策略（核心能力）**
  - **优先**使用 `GM_xmlhttpRequest` 拉取详情 HTML（轻量、快）
  - 失败时自动 **Iframe Fallback**（更接近真实浏览器加载）

- **断点记忆与轻量恢复**
  - 使用 `GM_setValue` 保存轻量进度（页码、已抓数量、查询摘要）
  - 避免保存大体量数据导致存储膨胀

---

## 安装

### 1) 安装 Tampermonkey

- Chrome / Edge / Firefox：安装 Tampermonkey 扩展

### 2) 安装脚本

1. 打开 Tampermonkey 控制台
2. 新建脚本
3. 将仓库根目录脚本文件内容复制粘贴进去并保存：

- `cnki-crawler-v4.0.js`

---

## 使用方法

### 1) 打开 CNKI 检索结果列表页

进入 CNKI 检索结果列表页面后，脚本会自动注入悬浮面板。

### 2) 设置爬取数量并开始

- 在面板中设置“爬取数量”
- 点击“开始”
- 面板会显示：
  - 当前进度（`current / total`）
  - 状态提示（抓取中/已停止/已结束/完成）

### 3) 停止

- 点击“停止”
- 脚本会通过 `AbortController` 尝试尽快取消正在进行中的网络请求

### 4) 导出

- 点击“导出”
- 弹窗选择：
  - **确定**：CSV（推荐 Excel）
  - **取消**：JSON

---

## 配置说明（关键参数）

配置集中在脚本内的 `GlobalConfig`。

### `GlobalConfig.CRAWL`

- `TIMEOUT_MS`
  - 详情请求的超时时间（毫秒）
  - 值越大越稳，但整体速度越慢
- `BATCH_SIZE`
  - 详情抓取并发数（每批同时处理多少条）
  - 反爬严格时建议调小到 `1`

### `GlobalConfig.LIMITS`

- `LIST_PAGE_WAIT_MS`
  - 翻页后等待页面加载的时间（毫秒）
  - 若翻页后列表解析为空，可适当增大

### `GlobalConfig.SELECTORS`

- `LIST` / `PAGINATION` / `DETAIL`
  - 页面 DOM 选择器集合
  - CNKI 页面结构存在变化风险，若解析不到字段，优先检查并更新该处选择器

---

## 常见问题（FAQ）

### 1) 详情字段为空/缺少

- 可能原因：
  - CNKI 页面模板变化导致 `GlobalConfig.SELECTORS.DETAIL` 未命中
- 解决：
  - 打开浏览器开发者工具，检查详情页对应字段的 DOM 结构并更新选择器

### 2) 频繁超时/403/验证码

- 解决建议：
  - 降低 `GlobalConfig.CRAWL.BATCH_SIZE`
  - 增大 `GlobalConfig.CRAWL.TIMEOUT_MS`
  - 若出现验证码，请先手动完成一次验证后再继续

---

## 免责声明

本项目仅用于学习与研究用途。请遵守 CNKI 及相关网站的服务条款与法律法规。由使用本脚本产生的一切后果由使用者自行承担。作者与贡献者不对任何滥用行为负责。

---

## 版本归档

- v4 主脚本：`cnki-crawler-v4.0.js`
- 历史版本：`legacy/`
