# 历史版本对照 / Legacy version comparison

**这些脚本仅供查阅，不建议安装或与当前版本同时启用。** 请使用 [根目录脚本](../cnki-crawler-v3.0.js)。有旧导出文件时，按实际表头或 JSON 键读取，不要只凭版本号判断格式。

**These snapshots are for reference, not installation. Do not enable them alongside the current script.** Use the [root userscript](../cnki-crawler-v3.0.js). When importing an old export, check its headers or JSON keys rather than relying on the version label.

| 归档文件 / Archive | 脚本头版本 / Userscript `@version` | 中文说明 | English notes |
| --- | --- | --- | --- |
| [`cnki-crawler-v1.0.js`](cnki-crawler-v1.0.js) | `2.0` | 可选导出字段，面板可拖动、折叠，有翻页控件和预计剩余时间。正常结束后自动导出所选 CSV / JSON，点击停止不会走这条自动导出流程。定期把已获取的记录数组连同进度写入页面本地存储。CSV 直接给值加引号，没有对字段内部的引号做成对转义。 | Selectable fields, a draggable and collapsible panel, pagination controls, and an estimated time remaining. A normal finish automatically exports the selected CSV/JSON formats; stopping skips that automatic export path. Progress checkpoints in browser local storage include the collected records. The CSV writer quotes field values but does not escape embedded double quotes. |
| [`cnki-crawler-v2.0.js`](cnki-crawler-v2.0.js) | `2.0` | 保留页码跳转、预计剩余时间和自动导出；代码按条目链接去重，CSV 写出时会转义字段内部的双引号。进度快照仍包含已获取的记录数组。归档代码包含多窗口实验，但默认关闭。 | Retains page navigation, an estimated time remaining, and automatic exports. It checks for duplicate record URLs and escapes embedded double quotes in CSV values. Progress snapshots still include the collected records. The archived code has an experimental multi-window path, disabled by default. |
| [`cnki-crawler-v4.0.js`](cnki-crawler-v4.0.js) | `3.0.0-alpha` | 单文件模块化试验，只支持单窗口。完成或停止后需手动点击「导出」，每次选择 CSV 或 JSON。Tampermonkey 保存面板设置和轻量进度；启动时会读取已有进度并记录到日志，不会恢复结果或自动续跑。 | A single-file modular prototype with no multi-window mode. After a run finishes or stops, the user selects **Export** and chooses CSV or JSON one at a time. Tampermonkey stores panel settings and a lightweight progress marker. Startup logs that marker, but does not restore results or resume the run. |

## 导出字段兼容性 / Export field compatibility

- **v1、v2 和当前根目录脚本**：常规字段用 `Title-题名` 这样的中英组合名；`DOI` 和 `链接` 保持原名。/ **v1, v2, and the current root script:** Most exported fields use combined names such as `Title-题名`; `DOI` and `链接` keep their original names.
- **v4 实验版**：CSV 使用中文字段标签，例如 `题名`；JSON 使用内部字段键，例如 `Title`。这两种导出不能按当前版本的表头或对象键直接读取。/ **v4 prototype:** CSV uses Chinese field labels such as `题名`; JSON uses internal keys such as `Title`. Use the appropriate headers or keys for the file you have.

归档文件名和 `@version` 不完全一致，这是历史文件的原样记录。对照基于源码，不代表这些版本在当前 CNKI 页面上可用。仅处理获准访问和导出的元数据；遇到访问限制请停止。

Archive filenames and `@version` values do not always match; the table records both as they appear. This is a source comparison, not a claim that legacy scripts work on today's CNKI pages. Only process metadata you are authorized to access and export, and stop if access is restricted.
