# 以 Windows 系统服务方式运行 casdon_service 独立发行包（使用系统自带 sc.exe）。
# 使用方法（管理员 PowerShell，在发行包中执行）：
# powershell -ExecutionPolicy Bypass -File deploy\windows\install-service.ps1 -AdminPassword "<强密码>" -OperationPassword "<独立强密码>"
param(
  [string]$ServiceName = 'CasdonService',
  [string]$DisplayName = 'Casdon Service',
  [int]$Port = 8090,
  [string]$AdminUser = 'admin',
  [Parameter(Mandatory = $true)][string]$AdminPassword,
  [Parameter(Mandatory = $true)][string]$OperationPassword,
  [string]$TimeZone = '',
  [string]$AppDir = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path,
  [string]$ConfigPath = ''
)

$ErrorActionPreference = 'Stop'
$exe = Join-Path $AppDir 'CasdonService.exe'
if (-not (Test-Path $exe)) { throw "未找到独立可执行文件：$exe，请从发行包目录执行本脚本" }
if (-not $ConfigPath) { $ConfigPath = Join-Path $AppDir 'config.json' }
if (-not (Test-Path $ConfigPath)) { throw "未找到配置文件：$ConfigPath，请先从 config.example.json 复制并修改" }
$ConfigPath = (Resolve-Path -LiteralPath $ConfigPath).Path

$timeZoneArgument = if ($TimeZone) { ' --timezone "' + $TimeZone + '"' } else { '' }
$binPath = '"' + $exe + '" --config "' + $ConfigPath + '" --port ' + $Port + ' --admin-user "' + $AdminUser + '" --admin-password "' + $AdminPassword + '" --operation-password "' + $OperationPassword + '"' + $timeZoneArgument
$existing = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($existing) { throw "服务 $ServiceName 已存在；如需重建，请先执行 sc.exe stop $ServiceName; sc.exe delete $ServiceName" }

& sc.exe create $ServiceName binPath= $binPath start= auto DisplayName= $DisplayName
if ($LASTEXITCODE -ne 0) { throw "sc.exe create 失败（退出码 $LASTEXITCODE）" }
& sc.exe description $ServiceName 'Casdon 服务台：机型规则配置与下发'
& sc.exe start $ServiceName
Write-Host "服务 $ServiceName 已创建并启动。请查看服务日志/事件与健康检查地址：http://127.0.0.1:$Port/healthz"
