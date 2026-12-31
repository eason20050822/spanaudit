# SpanAudit

在浏览器里核对实体提及、字符边界、类型和知识库链接。支持单份标注质检、Gold 与预测对比、双人标注一致性分析。内置 40 条中文专利与石油地质仿真样本，可任意切换 Gold、Model A 和 Model B。

[打开审校台](https://eason20050822.github.io/spanaudit/) · [下载离线单文件](https://github.com/eason20050822/spanaudit/raw/refs/heads/main/standalone/SpanAudit.html) · [MIT](LICENSE)

![审校台中的中文实体高亮、链接错误与边界差异](docs/assets/review.png)

## 开始审校

1. 直接打开网页，或将 `standalone/SpanAudit.html` 保存到本机，断网后双击。Windows 也可运行 `.\start_local.ps1`。推荐使用桌面 Chrome 或 Edge。
2. 点击「导入数据」或拖入 1–2 份 UTF-8 文件。检查字段映射和偏移单位，选择「开始审校」。左右版本可以互换。
3. 选择「分歧」或「未审」，按类型、置信度上限、状态和关键词缩小范围。悬停高亮查看链接与位置。进入「评测看板」，点击柱形或矩阵格可筛出相关样本。
4. 用下表中的快捷键逐条审校。未审队列会在决策后移除已审项。其他队列保留当前样本，方便继续写评语。

| 按键 | 操作 |
| --- | --- |
| J / K | 下一条 / 上一条 |
| A / B | 采纳左侧 / 右侧，单文件用 A 确认 |
| X | 标为存疑 |
| N / Esc | 编辑意见 / 结束编辑 |
| ? | 显示快捷键 |

**本地保存**　原文、实体、关系和审核记录留在当前浏览器的 IndexedDB。示例和最近一次导入分别保存，审核记录按左右版本组合隔离。新导入会替换上次导入，切换示例不会。清除浏览器数据会清除进度。网页与离线文件的进度相互独立。

**数据边界**　网页版仅加载本站静态资源。生产构建禁止网络连接，无分析脚本、远程字体或推理服务。处理敏感文件时建议直接使用离线版和独立浏览器配置，遵守所在机构的数据要求。浏览器本地存储不提供额外的文件加密，存储不可用时界面会提示及时导出。

## 数据约定

支持 JSONL、JSON 对象或数组、带表头的 CSV。以下是一条可直接导入的内嵌对照记录。

```json
{"id":"s1","text":"塔里木盆地","gold":[{"start":0,"end":5,"label":"地区","kb_id":"G1"}],"pred":[{"start":0,"end":5,"label":"地区","kb_id":"G2","confidence":0.42}]}
```

- 普通单文件使用 `id`、`text`、`entities` 和可选的 `relations`。也识别 `spans`、`type`、`entity_id`、`kb_name`、`triples` 等别名。字段可以改成点号路径。CSV 可使用 JSON 数组字符串，或每行一实体、同 ID 合并。
- 两份文件按 ID 取并集。缺失侧按空实体处理，同 ID 原文冲突、非法偏移及提及不符会中止导入并定位。无偏移的提及需在原文中唯一。偏移为从 0 开始的 `[start, end)`，默认按 Unicode 码点计数，可切换 UTF-16 输入。输出统一用码点。
- Web Worker 按 256 KiB 分块解码，逐条解析 JSONL、顶层 JSON 数组和 CSV。单个外层 JSON 对象需整体解析。归一化后的样本和对齐结果保留在 Worker 内存中，容量取决于浏览器内存与本地存储配额。列表每页 60 条。

## 评测与导出

完整原始版本参与评测，A 作为参考，B 作为预测。实体按样本一对一配对，先保留同区间的完全一致、错链和类型错误，再对剩余重叠区间求最大匹配，余项计为漏标或多标。

| 口径 | 命中条件 |
| --- | --- |
| Strict Span | 边界和类型相同 |
| Relaxed Overlap | 类型相同且区间相交，独立求最大匹配 |
| Entity Linking | 严格匹配且非空 KB ID 相同 |

Precision = TP / B 数量，Recall = TP / A 数量，Micro-F1 = 2TP / (A 数量 + B 数量)。Macro-F1 按两侧类型并集等权平均，零分母计 0。双方都无 KB ID 可判标注一致，链接得分不计命中。

矩阵行对应 A、列对应 B。按精确区间并集对齐类型，边界偏移产生两张缺失票，缺失用 ∅ 表示。Cohen’s κ = (观察一致率 − 期望一致率) / (1 − 期望一致率)，期望值由行列边际分布计算，分母为零显示「—」。矩阵计区间，筛选列表按样本去重。

- **实体标注审核意见汇总.md** 包含评测表、差异占比、加粗原句和评语。按类别收录所有已审或有评语的样本，同一样本可出现在多个类别中。
- **清洗后数据集.jsonl** 每行保留 `id/text/entities/relations`。未审和存疑默认保留 A，缺 A 则保留 B。显式采纳缺失侧会清空标注。两种导出均覆盖当前组合的全部样本，忽略界面筛选。

## 开发与验证

项目使用 Vite、React、TypeScript、Tailwind CSS、Web Worker、IndexedDB、Recharts 和 Lucide。使用 Node.js 24 在项目目录运行以下命令。

```sh
npm ci
npm run dev
npm run typecheck
npm test
npm run build
npm run build:offline
npx playwright install chromium
npm run e2e
```

`start_local.ps1 -Dev` 启动仅绑定本机的开发服务。推送 main 后，[Pages 工作流](.github/workflows/deploy-pages.yml) 依次运行校验、构建和浏览器测试，再发布 `dist/`。路径采用相对资源和 Hash 路由。
