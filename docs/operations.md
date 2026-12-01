# 夜读日常运维手册

适用：Windows、PowerShell、Node.js 22.15+（22.x）；更新日期：2026-12-02。
本手册以仓库实际脚本为准。命令中的路径与网卡名要按部署机器调整。

## 1. 先分清运行目录和 Git 仓库

Casper 当前电脑有两份目录，**拉取仓库不会自动更新正在运行的服务**。

| 位置 | 用途 | 启动方式 |
| --- | --- | --- |
| `D:\模型` | 当前使用的便携版；本地 MongoDB、Ollama、手机入口 | 计划任务 `Local SillyTavern` → `Keep-Tavern-Running.ps1` |
| `D:\模型\Sundown-Tender` | Git 仓库副本；通过 `.env` 的 `MONGODB_URI` 连接数据库 | `Run.ps1` |

仓库版与便携版的 `Novel/mongo.mjs`、Android 默认地址和工具链设置存在部署差异，不能把整个目录相互覆盖。
同机两份服务使用相同端口，不能同时启动。日常只维护当前选定的一份。

## 2. 常用入口与端口

| 服务 | 默认入口 | 说明 |
| --- | --- | --- |
| 手机夜读 | `http://电脑局域网IP:8001/novel/` | 需要登录，电脑和手机须互通 |
| 电脑预览 | `http://127.0.0.1:8002/novel/` | 仅本机，不要将 8002 转发到公网 |
| 电脑诊断页 | `http://127.0.0.1:8002/novel/control` | 查看运行状态 |
| 诊断接口 | `http://127.0.0.1:8002/novel/api/diagnostics` | 不会主动生成聊天 |
| SillyTavern | `http://127.0.0.1:8000/` | 独立酒馆界面 |
| Ollama（便携版） | `http://127.0.0.1:11435` | 云文本模型不依赖本地推理 |
| MongoDB（当前便携版） | `127.0.0.1:27028` | 副本集 `nightread`；仅本机 |

查当前地址和监听者：

```powershell
Get-NetIPConfiguration | Where-Object IPv4DefaultGateway |
    Select-Object InterfaceAlias, IPv4Address
Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
    Where-Object LocalPort -in 8000,8001,8002,11435,27028 |
    Select-Object LocalAddress, LocalPort, OwningProcess
```

局域网 IP 会变化，不要照抄以前的 IP。当前守护脚本固定查找 `WLAN` 网卡；换电脑或网卡名时先核对脚本。

## 3. 启动

### 当前电脑：已有计划任务

```powershell
Get-ScheduledTask -TaskName 'Local SillyTavern' |
    Select-Object TaskName, State
Get-ScheduledTaskInfo -TaskName 'Local SillyTavern'
# 只有任务未运行时才启动，避免重复启动另一份守护进程。
if ((Get-ScheduledTask -TaskName 'Local SillyTavern').State -ne 'Running') {
    Start-ScheduledTask -TaskName 'Local SillyTavern'
}
```

守护进程每约 12 秒检查一次服务；发现指定进程失败后恢复。启动可能需要多个检查周期。
锁屏和熄屏可以继续运行；守护进程会阻止空闲自动睡眠。手动睡眠、关机、断电、网络断开仍会中断访问。
检查计划任务的实际启动路径：

```powershell
(Get-ScheduledTask -TaskName 'Local SillyTavern').Actions |
    Select-Object Execute, Arguments, WorkingDirectory
```

没有计划任务、但已经准备好便携运行时的机器，可以手动执行下面命令；它不会替你安装系统级自启动任务：

```powershell
Set-Location 'D:\模型'
powershell -NoProfile -ExecutionPolicy Bypass -File .\Start-Mobile.ps1 -InterfaceAlias WLAN
```

### 仓库版：新机器或独立部署

先按 [README](../README.md) 准备 Node、`.env`、Mongo 副本集及自己的模型配置，再执行：

```powershell
Set-Location 'D:\模型\Sundown-Tender'
node --version
powershell -NoProfile -ExecutionPolicy Bypass -File .\Run.ps1
# 多网卡时显式指定真实网卡名称：
# powershell -NoProfile -ExecutionPolicy Bypass -File .\Run.ps1 -InterfaceAlias WLAN
```

`Run.ps1` 会在锁文件变化或依赖未准备好时运行 npm ci，需要联网；会初始化示例卡，必要时启动酒馆，并在当前窗口运行网关。
它要求 `MONGODB_URI`，不会自动安装或启动本地 Mongo，也不会安装计划任务。关闭此启动窗口会影响服务。
本次更新带有语音解码依赖，其他机器升级后应通过该脚本安装与锁文件一致的依赖。

## 4. 查看健康状态与日志

```powershell
$health = Invoke-RestMethod 'http://127.0.0.1:8002/novel/api/diagnostics' -TimeoutSec 10
$health | Select-Object running, lastGeneration
(Invoke-WebRequest 'http://127.0.0.1:8002/novel/' -UseBasicParsing -TimeoutSec 10).StatusCode
```

`running` 是活动文本回合数，**不代表生图、配音任务数**。查看详情页上的图片任务和配音状态，再决定是否重启。
返回首页 200 只能说明网页可访问；不能证明模型厂商可用或数据库写入正常。

当前便携版日志：

```powershell
Set-Location 'D:\模型'
Get-Content .\logs\watchdog.log -Tail 60
Get-Content .\logs\watch-mobile.err.log -Tail 80
Get-Content .\logs\watch-mobile.out.log -Tail 80
Get-Content .\logs\mongodb.log -Tail 50
# 持续查看，Ctrl+C 结束查看，不会停止服务：
Get-Content .\logs\watch-mobile.err.log -Tail 30 -Wait
```

酒馆与 Ollama 对应 `watch-tavern.*.log`、`watch-ollama.*.log`。仓库版 `Run.ps1` 的网关日志输出到启动窗口，不保证存在这些守护日志。
分享故障日志前删除凭据、连接串、私人聊天内容。

## 5. 安全重启与停止

先让用户结束当前回合，等待图片、配音任务完成。页面退出可以续接的前提是服务进程仍在；**服务重启不会保留内存中的流式生成任务**。

### 当前便携版：只重启手机入口

以下命令先核对进程归属，再停止网关，让已运行的守护进程恢复；不会按名称杀掉其他 Node 程序：

```powershell
$serviceRoot = 'D:\模型'
if ((Get-ScheduledTask -TaskName 'Local SillyTavern').State -ne 'Running') {
    throw '守护任务未运行，先恢复它再重启网关。'
}
$health = Invoke-RestMethod 'http://127.0.0.1:8002/novel/api/diagnostics' -TimeoutSec 10
if ($health.running -ne 0) { throw '仍有文本生成，请等待完成。' }
$listener = Get-NetTCPConnection -LocalPort 8001 -State Listen | Select-Object -First 1
if (!$listener) { throw '入口未监听，先查守护日志。' }
$gateway = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
$expectedNode = (Resolve-Path (Join-Path $serviceRoot 'runtime/node/node.exe')).Path
$expectedScript = Join-Path $serviceRoot 'runtime/mobile-access.mjs'
if ($gateway.ExecutablePath -ne $expectedNode -or
    $gateway.CommandLine -notmatch [regex]::Escape($expectedScript.Replace('/','\'))) {
    throw '监听进程不属于预期部署，停止操作并人工核对。'
}
Stop-Process -Id $gateway.ProcessId
# 稍后重新运行第 4 节的健康检查，确认新进程已经启动。
```

如果只是临时停止守护：

```powershell
Stop-ScheduledTask -TaskName 'Local SillyTavern'
```

停止任务不保证所有已启动子服务随之停止，也不禁止下次登录再次启动。完全停服应先停守护，再按第 2 节核对各端口的 PID、路径和命令行，逐个停止已确认属于本部署的进程。不要使用 `taskkill /IM node.exe`。
数据库优先使用 Mongo 的正常关闭流程，不强杀数据库后复制数据文件。

仓库版在运行 `Run.ps1` 的原窗口按 Ctrl+C，确认端口释放，再执行 `Run.ps1`。不要同时启用另一份便携守护。

## 6. 数据在哪里、怎样备份

| 内容 | 位置 |
| --- | --- |
| 夜读聊天、分支、状态、媒体索引、配音索引 | MongoDB；仓库版由 `.env` 的连接串/库名决定 |
| 当前电脑本地 Mongo 文件 | `D:\模型\Novel\data\mongodb` |
| 生成的媒体及运行数据 | 部署根下 `Novel/data/`，其中 `media/` 为生成媒体 |
| 剧本包与附图 | `Novel/packs/` |
| 酒馆角色与独立聊天 | `SillyTavern/data/` |
| 手机登录配置 | `mobile-access.json` |
| API 凭据/运行配置 | `.env`、`Novel/.private/`、`Novel/settings.json` 等本地配置 |
| Android 更新签名 | `Novel/android/signing/`，若本机存在，需保管 |

Git 仓库不是用户数据备份。数据库索引和媒体文件要一起备份，否则可能有聊天而没有图片。
禁止将运行中的 Mongo 数据目录直接复制到网盘作为一致性备份。

当前本地库可在安装好 MongoDB Database Tools 后执行逻辑备份。先暂停应用写入，保持 Mongo 在线：

```powershell
$backupRoot = Join-Path 'D:\夜读备份' (Get-Date -Format 'yyyyMMdd-HHmmss')
New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
mongodump --uri='mongodb://127.0.0.1:27028/?replicaSet=nightread' --db=nightread --gzip --archive="$backupRoot\nightread.gz"
if ($LASTEXITCODE -ne 0) { throw '数据库备份失败，不要继续升级。' }
```

同一停写窗口私下备份媒体、剧本和本机配置；`Novel/data` 中的 Mongo 原始文件不替代上述逻辑备份。
仓库版应对实际 `MONGODB_URI` 指向的库备份，不要误备份 27028。不要把带密码的 URI 放进命令截图或 Git。
恢复先在隔离空库演练，并同步媒体路径；未经核对，不要向现用数据库执行覆盖恢复。迁移流程见 README。

## 7. 更新与回退

本仓库正常流程：开发更新推送 `dev`，现有 GitHub Actions 验证后将 `test` 快进到同一提交。工作流失败时，`dev` 更新不等于 `test` 已发布。

部署机器在自己的仓库目录检查：

```powershell
git status --short
git branch --show-current
git remote -v
git log -1 --oneline
```

确认部署分支为 `test`、没有未保存修改、已备份且当前无生成任务后：

```powershell
git pull --ff-only origin test
if ($LASTEXITCODE -ne 0) { throw '更新失败，保留现状排查；不要 reset --hard。' }
# 停掉旧网关后按第 3 节运行 Run.ps1，完成必要依赖同步并启动。
```

便携运行目录 `D:\模型` 没有 Git，不能在那里运行 pull，也不能直接覆盖本地 mongo.mjs 和私密配置。
推荐将后续正式部署统一到经过验证的仓库版本；这需要单独安排数据和配置迁移，不由本手册命令自动完成。
回退应恢复经过核验的旧代码与匹配锁文件，保留数据备份；不要通过删除存档或强推历史“修复”发布。

## 8. 常见故障

| 现象 | 先检查什么 |
| --- | --- |
| 手机打不开、电脑能打开 | 当前 IP、同网段、专用网络防火墙 TCP 8001、VPN/访客 Wi-Fi 隔离 |
| 401 或跳登录 | 登录状态与本机配置；不是模型错误 |
| 页面正常，发送后很久没字 | 诊断接口、网关错误日志、厂商限额/429；流式首字等待上限为 120 秒，实际总耗时不保证恰好 2 分钟 |
| 切走再进入 | 同一服务进程内应自动续接原回合，不要连续重复发送；异常时保留时间、会话及错误信息 |
| 所有剧本打不开 | 数据库连接、副本集、权限、必需 JSON 配置及模块是否完整 |
| 图片慢、语音不可用 | 对应厂商配置、队列、余额；文本诊断正常不能证明其他服务正常 |
| 新页面看起来没更新 | 完全关闭再打开 App/网页并联网刷新；先不要清除 App 数据，以免丢失本地草稿 |
| 重启后一会儿又启动 | 守护任务仍在运行；查任务而不是反复杀进程 |
| 日志变大 | 安排维护窗口归档轮转；现有脚本没有完整自动日志保留策略 |

## 9. 手机是否要重新下载

网页 JS/CSS 和服务器逻辑更新通常只需重新打开或刷新。修改 Android 原生权限、WebView 或安装包功能时，才需要新 APK。
本次保留仓库原有 Android 壳和 APK，仅同步网页及服务功能。
不要卸载重装作为默认排障步骤；重装可能清除地址、登录状态和本地草稿。

## 10. 本次发布核验边界

发布前使用本地模拟上游验证流式、断线、并发、草稿及删除同步，用隔离 Mongo 库验证事务和剧本库。
这些测试不消耗真实模型额度，也不能替代厂商可用性、付费生图质量、音色或实体手机体验验收。
密钥、聊天数据库、私人新增剧本和媒体不随本次提交发布；目录配置提供默认值，用户可在自己的部署中维护。
