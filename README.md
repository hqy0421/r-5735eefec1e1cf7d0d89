# FeatureClosure

FeatureClosure 审计自有展册前端的功能交付边界。它读取实际写盘的 ESM 包和区间报告，从已核验字节判断获准功能、合法共享依赖和仍需补证的材料。公开与工作室渠道有独立批准清单。关掉菜单或去掉入口后，仍出现在交付目录中的受限模块会阻止签发。

## Windows 本机启动

需要 Node.js 22 或更新版本及其附带的 npm。项目只使用 Node 内置模块，依赖清单已由 `package-lock.json` 锁定。用 PowerShell 在此目录执行：

```powershell
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run build
npm test
npm start
```

打开 `http://127.0.0.1:4173`。选择「公开标准展册」并运行成品预览，可以看到实际由产物包渲染的标题及 Chromium 记录的资源。「公开精选货架」会间接带入色板和注记，允许派工，发布按钮禁用。「公开展册附库存包」含未被任何入口使用的色板包，也会阻止签发。「工作室精选货架」在另一份批准清单下可签发。签发历史可复核被复制的文件并激活某份可用的收据。整改交接页可以比较两个公开渠道批次，并将续办、立单、结单动作记入整改登记簿。

浏览器探针通过本机安装的 Chromium 访问回环服务，运行真实入口并记录读取的 ESM 资源和业务动作。可用 `CHROME_BIN` 指定 Chrome 或 Edge 的可执行文件。默认只在 `.local-checks/` 创建临时浏览器和测试目录，退出后清理。若要保留 JSON 结果，把终端输出重定向到所需文件。

```powershell
npm run browser
```

## 命令行

`node cli.mjs --help` 查看全部命令。默认素材目录是 `demo`，默认工作目录是 `state`。需要独立的本地运行环境时，通过 `--source` 和 `--out` 指定目录。示例打印完整批次及审计戳，签发会重核已选批次是否仍匹配：

```powershell
$batch = (node cli.mjs build catalog | ConvertFrom-Json)[0]
$report = node cli.mjs review catalog $batch.build | ConvertFrom-Json
node cli.mjs file catalog $batch.build foundation.mjs
node cli.mjs issue catalog $batch.build $report.gate.stamp
node cli.mjs history public
```

构建内容寻址结果在 `state/builds/<计划>/<批次>/`，含 `report.json` 和 `chunks/`。发布副本在 `state/issued/<渠道>/<收据>/`。首办单和整改交接在各自的 `orders/`、`handoff/` 目录。相邻交接在同一渠道按登记顺序推进。

构建器针对本仓可读的工厂函数式 ESM 格式。源码目录是本地受信输入，审计器对构建结果静态取证。可运行预览来自已核验的自有合成样本。所有演示均为展册、纸样、货架和色板，不访问远程应用或线路。
