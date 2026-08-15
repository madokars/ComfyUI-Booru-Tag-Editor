# ComfyUI Booru Gallery Tag Editor

这是一个独立的 ComfyUI 插件，用于和 `Aaalice233/ComfyUI-Aaalice-Nodes` 中的 **Booru Gallery** 节点联动。它不会覆盖、修改或复制原插件的安装目录。

## 功能

- Gallery 选图后无需 Queue，标签通过真实连线实时同步。
- 保留图片、分类及标签原始顺序；支持编辑、删除、新增和拖动排序。
- 一键复制当前编辑并排序后的英文标签，复制格式与节点执行输出一致。
- 在新增标签输入框键入中文时，按本地映射的中文字段进行包含搜索；用空格分隔多个词时要求每个词都命中（例如 `白 色`）；下方候选栏返回全部匹配 Tag，并支持鼠标滚轮、拖动滚动条、方向键、Enter、Esc 和鼠标选择。
- 内置约 31 万条 Danbooru 中英映射；选图后自动从本地表补充中文，不需要联网。
- EN / 中文显示切换；点击 **补全翻译** 时只翻译本地表中缺失的标签。
- 中文只用于阅读，执行时始终输出编辑后的英文标签。
- 输出为单个 `STRING`，可直接连接 `CLIP Text Encode` 的 `text` 输入。
- 可连接到 `Prompt (LoraManager).trigger_wordsN`：主 `text` 为空时，排队执行会自动采用与手动填入主 `text` 完全相同的语义，不会产生末尾逗号；其他 trigger words 连接保持不变。
- 编辑状态、显示语言和翻译会随工作流保存，支持 Classic、Nodes 2.0 和同一 Subgraph 内联动。

## 安装

1. 保留原来的 `ComfyUI-Aaalice-Nodes` 插件不动。
2. 将本目录单独放到 `ComfyUI/custom_nodes/ComfyUI-Booru-Tag-Editor`。
3. 重启 ComfyUI，并在节点菜单中添加 `🏷️ Booru Gallery Tag Editor`。
4. 连接：`Booru Gallery.prompts → Tag Editor.source_tags → CLIP Text Encode.text`。

使用 LoraManager 时可以连接：`Tag Editor.Prompt → Prompt (LoraManager).trigger_wordsN`。请将 LoraManager 的主 `text` 留空；插件只修改本次排队数据，不会改动画布连线或 LoraManager 插件文件。

## 说明

- 实时联动要求 Gallery 与编辑器之间是同一图层级内的直接真实连线。
- 点击“重新同步”会放弃当前编辑内容，重新读取 Gallery 当前选择。
- 若主 `text` 已有内容，或同一个 LoraManager 同时连接了两个本标签编辑器，插件不会自动覆盖或猜测合并方式。
- 中文流程依次为：插件内 `data/danbooru-tags.zh.csv` → Google → Prompt Assistant → Gallery 支持的 Autocomplete-Plus。选图和切换中文只查询本地表；只有点击“补全翻译”才会为缺失标签使用后续服务。
- 中文联想只查询插件内 CSV，不调用任何在线翻译；选择结果后加入对应英文 Danbooru Tag，并保留中文预览。
- Google 请求会自动读取环境变量及 Windows 系统代理。全部翻译服务失败也不会修改英文标签或阻断工作流。
- 本插件针对 Booru Gallery 工作流状态版本 `1`，若原插件未来改变该数据协议，需要同步更新兼容层。
