# Windows 主机接入（可选）

Windows 通过系统自带的 OpenSSH Server 接入。`enable-windows-remote.bat` 只做 OpenSSH 相关的事：安装并启动 sshd、放行 TCP 22、把默认 shell 设为 PowerShell。

## 运行脚本

1. 启动 Windows VM 并登录；
2. 通过 VMware 拖放、共享文件夹或 `vmrun copyFileFromHostToGuest` 把 `enable-windows-remote.bat` 放进虚拟机；
3. 右键“以管理员身份运行”（脚本也会自行请求 UAC）；
4. 等待完成，记录输出的 IPv4 地址；
5. 日志在脚本同目录的 `enable-remote.log`。

需要联网（系统可选功能可能从 Windows Update 获取）；通常不需要重启。安装优先使用 Windows 可选功能，失败时回退到 DISM，再失败时从官方 [PowerShell/Win32-OpenSSH Releases](https://github.com/PowerShell/Win32-OpenSSH/releases) 下载 MSI。

## 加入 MCP 配置

在 `config.json` 的主机条目加 `"os": "windows"`：

```json
{
  "default": "ubuntu",
  "hosts": {
    "win10": {
      "host": "192.168.137.132",
      "port": 22,
      "user": "<Windows账户>",
      "password": "<Windows密码>",
      "os": "windows"
    }
  }
}
```

`os` 缺省为 `linux`。

## Windows 主机上的工具行为

- `run_command`：通过 `powershell.exe -EncodedCommand` 执行，命令按 PowerShell 语法编写；支持 `cwd`、`env`、`input`、`timeout_ms`。
- `search_files`：使用 `Select-String`；`glob` 支持简单通配符和 `{a,b}`。
- SFTP 文件工具（`read_file`、`write_file`、`patch_file`、`list_dir`、`rename`、`delete`、`upload`、`download`）：可用。远端路径请使用正斜杠，例如 `C:/Users/roooi/file.txt`。
- 仅 Linux：`sudo`、`pipefail`、`session`、`persistent_shell_close`、`start_background`、`background_logs`、`stop_background`、`list_background`、`screenshot`。

## 注意

- 脚本只开放 22（SSH）。VMnet8 NAT 网络中只有宿主机和同网段 VM 能访问；局域网其他机器需要另行配置 VMware NAT 端口转发。
- 请使用强密码；测试用的弱密码不要暴露到更大的网络。
- 撤销：`Stop-Service sshd; Set-Service sshd -StartupType Disabled`，删除 `OpenSSH-Server-In-TCP` 防火墙规则，删除 `HKLM\SOFTWARE\OpenSSH\DefaultShell` 与 `DefaultShellCommandOption`。
- `patch_file` 覆盖已有文件依赖服务端的 `posix-rename@openssh.com` 扩展；Windows OpenSSH 通常支持，但本地尚未在真实 Windows 上验证。
