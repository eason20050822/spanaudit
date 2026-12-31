# SpanAudit Pro v3

在浏览器里复核跨文档实体簇、关系端点与双人标注分歧。单文档模式可逐条审校 NER、实体链接和三元组。

[打开审校台](https://eason20050822.github.io/spanaudit/) · [下载单文件离线版](https://github.com/eason20050822/spanaudit/raw/refs/heads/main/standalone/SpanAudit.html) · [输入格式与评测口径](docs/groups.md) · [单文档手册](docs/single.md) · [MIT](LICENSE)

**离线使用**　把 `SpanAudit.html` 存到本机，用 Chrome 或 Edge 双击打开。Windows 也可运行 `.\start_local.ps1`。导入、对齐、评测和报告生成均在本机 Worker 中执行。默认不请求模型，断网可完成全部人工审校与出图。

## 先看一个争议组

打开「导入数据 → 双人裁决演示 · 6 组」。第一组中，研究员和编剧都叫林舟。展开「原文依据」，为人物簇和机构簇分别采纳 A 或 B，按 `N` 记录理由，按 `A` 确认本组。切到「评测看板」可查看[原始双审一致性](docs/assets/agreement.png)。

![双人裁决台。对照原图、两个修订版本与原文依据](docs/assets/adjudication.png)

## 一批数据怎样交给两个人审

1. **独立审校**　两位标注员用各自的浏览器配置或设备，分别打开同一批原图 G0。进入「导入数据 → 批量文件与文件夹 → 单批审校」，拖入文件夹、多份 Group JSON、数组或 JSONL。盲审时只发原图。
2. **记录与交接**　在[组队列](docs/assets/batch.png)里按冲突、未审、精修或存疑筛选，按误合并、漏合并、端点错误或风险分排序。勾选多组可批量标记。各自导出 `review.json` 或「整批汇总包」，后者还含 Markdown 统计与 LaTeX 三线表。
3. **三方对照**　裁决员选择「双人裁决」，依次放入 G0、A、B。两份修订都可用交接 JSON、ZIP 或独立图谱。按组 ID 配对，文件顺序可不同。默认列出有争议的组，双方一致且无人标为待审或存疑的组计为共识。
4. **处理分歧**　逐簇选择或整组采纳。需要第三种方案时，点「自定义最终裁决」调整拆合，或在裁决页手动改端点，再确认自定义方案。未决单元以 A 为编辑起点。修改已通过的图会重新进入待审。
5. **交付**　随时可导出双审报告。全部确认后，下载「最终交付包」即可取得 `Adjudicated Gold.json`、`agreement.md`、`agreement.tex` 和 `decisions.json`。三线表需载入 `booktabs`。原始一致性分数在裁决中保持不变。

**保存进度**　IndexedDB 保留最近一次导入、队列位置、筛选、意见和撤销记录。切换演示不覆盖导入，新导入会替换上次数据。重新导入自己的修订包可接着审，旧操作保留为记录，撤销从这次导入开始。网页和本地文件的存储独立。清理浏览器数据前请导出，本地存储和下载文件均未额外加密。

## 拆合与论文图

在「多文档同名混淆演示」中，勾选 N01 的 m4 拆出编剧，再合并 N02 与 N06。四条关系会随提及改挂。打开「关系 → 合并/拆分前后」，点边回看证据。可保留一跳或两跳子图、勾选隐藏节点，再拖动节点调整布局。

[浅色论文预览](docs/assets/paper.png)可导出 SVG 或 2× PNG。点「300 DPI PNG」直接生成白底图，按 180 mm 宽输出 2126 像素，写入打印密度。下图是演示数据的实际导出结果。

![拆分同名人物并归并机构别名。红色虚线显示原跨身份关系，蓝色为重分配后的边，绿色双框为合并节点](docs/assets/case-study.png)

| 多文档快捷键 | 操作 |
| --- | --- |
| `J` / `K`，`[` / `]` | 下一组 / 上一组，上一文档 / 下一文档 |
| `S` / `M`，`G` | 拆分勾选的提及 / 合并勾选的簇，切换关系图 |
| `Ctrl+Z` / `Ctrl+Y` | 撤销 / 重做 |
| `A` / `X`，`N` | 通过 / 存疑，填写原因与意见 |

## 单文档与模型辅助

- **单文档**　默认打开 40 条专利与地质仿真样本。拖入 JSONL、JSON 或 CSV，按 `E` 修正边界和链接。评测含 Strict Span、Relaxed Overlap、Entity Linking 与 Cohen’s κ。支持导出审核意见和清洗后 JSONL。
- **多文档冲突诊断**　手动启用本机模型，核对候选簇的[请求预览与证据范围](docs/groups.md#本机诊断)。只接受回环地址。模型仅生成建议，预填后仍需人工确认。
- **单文档 AI 预审**　默认关闭。此模式还支持手动授权的外部 HTTPS 接口，会向所选服务发送筛选样本。敏感材料请保持关闭或使用可信且不转发的本机服务。

## 本地验证

使用 Node.js 24。`npm run dev` 启动开发版。推送 main 后，[Pages 工作流](.github/workflows/deploy-pages.yml)依次检查、构建、运行 Chromium 验收并发布 `dist/`。

```sh
npm ci
npm run typecheck
npm test
npm run test:clusters
npm run test:agreement
npm run test:diagnosis
npm run build
npm run build:offline
npx playwright install chromium
npm run e2e
```

三个专项覆盖率检查分别针对聚类与端点、双审统计与争议划分、诊断上下文与响应校验。仓库中的样本、测试和插图均为仿真数据。
