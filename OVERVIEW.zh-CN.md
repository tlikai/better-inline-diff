Better Inline Diff 将 Paseo Chat 模式下的 `edit` 任务行替换为可点击行内展开的文件 Diff 面板，视觉风格与 Better Paseo 保持一致。

点击任意 `edit` 行即可在原位展开或收起 Unified Diff，支持修改前后双栏行号、绿增红删行底色、行内字符级变化高亮、自动换行与横向滚动切换，以及一键复制 Diff 或文件路径。非 `edit` 类型的工具行会直接透传，继续由 Better Paseo 或原生 Paseo 渲染。

## 环境与兼容性

需要 Paseo 0.18.2 或更高版本，无需任何外部运行时依赖、账号或 Token。由于 Paseo 按插件 ID 字母序加载时间线转换器（`better-inline-diff` 排在 `better-paseo` 之前），即使同时开启了 Better Paseo 的 Chat 模式，也能优先接管 `edit` 行并保留其余工具的原有样式。

## 设置项

可在 **Settings -> Plugins -> Better Inline Diff** 中配置：启用或关闭插件、默认展开 Diff、是否显示文字动词标签、显示双栏行号、默认自动换行以及行内字符级高亮。

## 数据访问说明

插件仅读取当前聊天时间线中展示的 `tool_call` 数据（`filePath`、`oldString`、`newString`、`unifiedDiff`、`ReplacementChunks`）、当前 Agent 的工作目录（`cwd`，用于缩短相对路径显示）以及本插件自身的宿主设置。插件不发起任何外部网络请求，也不执行任何命令。
