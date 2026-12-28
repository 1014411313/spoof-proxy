# 调节滑块（`tweaks.json`）

用户要求可调参数时，全套完成后挑 3–5 个最值得试的维度记录在项目约定的位置。以下 JSON 仅为数据建模示例，不代表设计工作区提供滑块面板或会自动读取此文件。实际支持的字段、数量上限与验证方式以项目工具文档为准：

```json
{ "tweaks": [
  { "id": "density", "label": "留白", "var": "--density", "min": 0.8, "max": 1.4, "step": 0.05, "value": 1 },
  { "id": "radius", "label": "圆角", "var": "--radius-md", "min": 0, "max": 24, "unit": "px", "value": 12 },
  { "id": "brand", "label": "主色", "var": "--color-primary", "type": "color", "value": "#c26a32" },
  { "id": "layout", "label": "排法", "attr": "data-layout", "options": [{ "label": "两列", "value": "grid" }, { "label": "大图", "value": "list" }], "value": "grid" }
] }
```

- **真实接线**：`var` 在 `tokens.css` 的 `:root` 设相同默认值（倍数类用 `calc(var(--space-4) * var(--density))`）；`attr`（须 `data-` 开头）给每项选项写对应 CSS 规则（`[data-layout="list"] …`）并在 `<html>` 标默认属性。
- **收到用户调节结果时**：将确认后的值写回样式源文件，并同步更新项目实际使用的配置记录；没有已接入调节能力时，不假装滑块已生效。
