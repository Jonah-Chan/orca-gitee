# Gitee 工作台

在 Orca 右侧栏查看当前 Gitee 仓库的 Issue 和 Pull Request。切换工作区时，列表会跟随仓库更新。点击条目即可在 Gitee 网页中查看详情、评论或评审。

## 安装

在 Orca 1.4.287 或更高版本中，打开插件市场并搜索 **Gitee 工作台**，核对发布者为 `jonah-chan` 后安装。也可以从 [Orca 插件页](https://orca.dev/plugins/Jonah-Chan/orca-gitee) 打开安装界面。

如果 Orca 提示添加社区市场，按提示添加。也可以通过 Orca CLI 直接安装此版本，检查终端列出的权限，再按提示确认。

```sh
orca plugin install Jonah-Chan/orca-gitee@v0.1.0
```

## 使用

1. 打开一个本地 Gitee Git 工作区，点击 Orca 右侧栏的 **Gitee**。插件优先使用 `origin`，也能识别其他指向 `gitee.com` 的 HTTPS 或 SSH 远程地址。
2. 要查看其他仓库，输入 `owner/repo` 或 Gitee 克隆地址，点击 **使用仓库**。例如输入 `mindspore/mindspore` 即可试用。SSH 远程工作区和 WSL 工作区也可以手动指定仓库。
3. 选择 **Issue** 或 **Pull Request**，再按状态筛选。Issue 支持处理中、已拒绝等状态，PR 支持已合并。每页 20 条，点击条目打开 Gitee，点击 **检测仓库** 可回到当前工作区。
4. 公开仓库可以匿名浏览。访问私有仓库时，在 **访问设置** 输入具有该仓库读取权限的 Gitee 私人令牌，然后点击 **保存令牌**。可在同一处替换或移除。[Gitee 私人令牌](https://gitee.com/personal_access_tokens)

## 数据与权限

这是由 Jonah-Chan 发布的社区插件。Orca 会将后台进程标为 `trusted-worker`，该进程以当前操作系统账户的权限运行。插件使用 `workspace:read` 匹配当前工作区，在本地运行 `git remote -v` 识别仓库。使用 `secrets:own` 将可选令牌保存在 Orca 的加密存储中。

列表查询向 `https://gitee.com/api/v5/` 发起只读请求，令牌通过 HTTPS 的 Authorization 请求头发送。点击链接后，由默认浏览器打开 Gitee 网站。[Gitee OpenAPI](https://gitee.com/api/v5/swagger)

## 开发验证

插件由 Orca 直接加载 TypeScript。克隆后，在仓库根目录运行以下命令即可检查清单、渲染场景并运行测试。

```sh
orca plugin validate .
orca plugin check .
orca plugin test .
```

使用 TypeScript 编译器检查源码和测试时，先生成当前 Orca 的宿主类型，再安装开发依赖。

```sh
orca plugin types .
npm ci
npm run typecheck
```

代码采用 [MIT 许可证](LICENSE)。
