# Aotenjo Agent 1.0.3

面向 Windows 的青天井本地游戏辅助项目。通过 Lua 模组连接游戏，Node.js 提供 MCP 服务、出牌分析与可选自动操作。项目与游戏开发商无关联。

## 功能

- 读取手牌、关卡、库存、商店和首领规则，调用游戏原生组合与计分分析。
- 比较出牌、弃牌、道具和关间选择，结合章底首领预览评估构筑与采购。
- 记录中文操作日志，核对会话、状态版本与操作回执，支持有界自动运行和恢复。
- 提供本地 MCP 服务、命令行工具和测试。AI 顾问接口为可选接口，默认不调用外部模型。

## 环境

需要 Windows、Node.js 20.11 或更高版本、Python 3，以及合法安装的青天井。模组清单声明支持游戏 0.7.1.2，游戏更新后可能需要适配。请先关闭游戏。

本仓库只包含项目源码、配置和测试。游戏本体、可执行文件、动态库、游戏资源、提取出的图鉴与历史实机日志均不随仓库发布。图鉴由使用者从自己的游戏安装目录在本地生成。

## 部署

在 PowerShell 中进入仓库目录，将路径改为自己的游戏安装目录。

```powershell
$GameDir = 'C:\Program Files (x86)\Steam\steamapps\common\Aotenjo'
python -m pip install UnityPy TypeTreeGeneratorAPI
python scripts/extract-collection.py --game-root "$GameDir" --output data/collection-zh-hans.json
python scripts/extract-yaku-packs.py --resources (Join-Path $GameDir 'Aotenjo_Data\resources.assets') --output data/yaku-packs.json
& .\scripts\install.ps1 -GameDir "$GameDir"
```

已有本项目模组时，关闭游戏后使用 `-Update`，安装脚本会先备份现有模组。随后启动游戏，确认模组已加载。

```powershell
& .\scripts\install.ps1 -GameDir "$GameDir" -Update
node scripts/doctor.mjs --game-dir "$GameDir"
node mcp/cli.mjs state
node scripts/smoke-mcp.mjs
```

若 PowerShell 阻止脚本运行，请先检查脚本内容和本机执行策略。不要以管理员身份运行游戏。游戏或模组版本不匹配时，先检查诊断输出。

## MCP 与使用

在支持 MCP 的客户端中配置 Node.js 启动命令，参数使用仓库中 `mcp/server.mjs` 的绝对路径。例如 Codex 的 TOML 配置如下，请替换路径并重新加载配置。

```toml
[mcp_servers.aotenjo]
command = "node"
args = ['C:\path\to\Aotenjo Agent\mcp\server.mjs']
```

```powershell
node mcp/cli.mjs state
node mcp/cli.mjs suggest
node mcp/auto.mjs --steps 10
node mcp/auto.mjs --steps 10 --max-minutes 30 --execute --policy config/v5.json
```

默认仅提供建议。执行会推进游戏并消耗资源。新局和结束选择由配置显式控制，`config/v5.json` 默认关闭自动开新局。动作超时后先检查回执与游戏状态，避免重复提交。运行记录保存在本机应用数据目录下的 `AotenjoAgent/runs`。

## 测试与目录

生成本地图鉴后运行 `npm test`。依赖未公开历史日志的回归用例会跳过。Lua 测试可通过 `python scripts/test-lua.py --xlua <游戏目录的 xlua.dll 路径>` 在本机运行。

- `mcp/` 包含 MCP、策略、搜索与单元测试。
- `mod/aotenjo_agent/` 包含 Lua 模组。
- `config/` 包含默认策略和配置示例。
- `scripts/` 包含安装、诊断、图鉴提取及离线工具。历史批次复盘工具需要本地另行提供对应数据。

## 许可

项目原创代码采用 MIT 许可证。游戏及其资源、商标和本地提取内容的权利属于各自权利人，许可证不授予这些内容的使用权。
