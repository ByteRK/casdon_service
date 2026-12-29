# 以 Windows 系统服务方式运行 casdon_service（使用系统自带 sc.exe）。
# 使用方法（管理员 PowerShell）：powershell -ExecutionPolicy Bypass -File deploy\windows\install-service.ps1
param(
  [string]$ServiceName = 'CasdonService',
  [string]$DisplayName = 'Casdon Service',
  [string]$NodeExe = (Get-Command node -ErrorAction Stop).Source,
  [string]$AppDir = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path,
  [string]$ConfigPath = ''
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $NodeExe)) { throw "找不到 node.exe：$NodeExe" }
$serverEntry = Join-Path $AppDir 'dist\server\main.js'
if (-not (Test-Path $serverEntry)) { throw "未找到构建产物：$serverEntry，请先执行 yarn build" }
if (-not $ConfigPath) { $ConfigPath = Join-Path $AppDir 'config.json' }
if (-not (Test-Path $ConfigPath)) { throw "未找到配置文件：$ConfigPath，请先从 config.example.json 复制并修改" }

$binPath = '"' + $NodeExe + '" --experimental-sqlite "' + $serverEntry + '" --config "' + $ConfigPath + '"'
$existing = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($existing) { throw "服务 $ServiceName 已存在；如需重建，请先执行 sc.exe stop $ServiceName; sc.exe delete $ServiceName" }

& sc.exe create $ServiceName binPath= $binPath start= auto DisplayName= $DisplayName
if ($LASTEXITCODE -ne 0) { throw "sc.exe create 失败（退出码 $LASTEXITCODE）" }
& sc.exe description $ServiceName 'Casdon 服务台：机型规则配置与下发'
& sc.exe start $ServiceName
Write-Host "服务 $ServiceName 已创建并启动。请查看服务日志/事件与健康检查地址：http://127.0.0.1:8090/healthz"
