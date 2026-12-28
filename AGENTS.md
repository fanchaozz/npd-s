# AGENTS.md

## 交付物

- 用户直接运行 `target/release/npd-s.exe`。
- 每次修改代码或资源后，必须重新编译出该文件，保证改完即可直接使用。
- 编译命令：Git Bash 下 `cmd //c "scripts\tauri.bat" build --no-bundle`；PowerShell / CMD 下 `pnpm tauri build --no-bundle`。若 `pnpm` 不在 PATH，先把含 `pnpm` 的 Node 版本目录加入 PATH 再编译。
- 不要用 `cargo build --release` 代替：它未启用 `custom-protocol`，产物仍连 `devUrl`，不能独立运行。
- `target/release/npd-s.exe` 正在运行时无法直接覆盖；编译前先关闭应用，或编译后用新产出的 `target/release/deps/npd_s.exe` 替换它，下次启动生效。

## Git 与发布

- 测试通过后直接提交并推送 GitHub（`origin`），无需再询问。
- 公开仓库禁止出现真实姓名、真实邮箱等个人信息：提交作者/提交者只用 GitHub 用户名 + noreply 邮箱，文件内容与提交信息同样不得包含。
