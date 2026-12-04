# Gitee 连接器（Orca Plugin）

面向 Orca 的全功能 Gitee 连接器，对标 GitHub 连接器体验，同时提供 **右侧栏读写工作台**、**39 个 Agent MCP 工具**、**`orca-gitee` CLI 命令**、**状态栏与命令面板** 以及 **Issue/PR 一键创建工作区联动**。

## 核心能力

### 1. Orca 右侧栏工作台（读写完整闭环）
- **当前分支智能横幅**：自动识别当前工作区的 Gitee 仓库与本地分支；已有 PR 时直接展示状态与详情入口，尚未创建时提供一键「为当前分支创建 PR」。
- **Pull Requests**：按状态筛选与分页、内嵌详情视图（Markdown 描述、CI Check Runs、文件 Diff 预览、Commits、关联 Issue）、创建 PR、编辑/关闭/重开、审查通过（`review`）、测试通过（`test`）、合并 PR（`merge` / `squash` / `rebase`、删源分支、关闭关联 Issue）、发表评论与行级评论解决/重开、一键创建评审工作区/启动 Agent。
- **Issues**：按状态与关键词筛选、详情视图、新建 Issue、切换状态（`open` / `progressing` / `closed`）、发表评论、查看关联 PR、一键从 Issue 创建 Orca 工作区并可选启动 Agent。
- **仓库管理**：查看仓库元数据、分支列表、在线新建分支、Release 列表与发布新 Release。
- **连接与设置**：系统钥匙串加密保存 Gitee 私人令牌（PAT）、账号校验、CLI/MCP 桥接状态一览。

### 2. Agent MCP Server（`gitee`，共 39 个工具）
通过 `contributes.mcpServers` 自动向 Orca 启动的编程 Agent（Claude Code、Codex、Antigravity 等）暴露完整 Gitee MCP 工具集、Context Resource（`gitee://context`）与常用 Prompt 模板：
- 认证与上下文：`gitee_get_context`、`gitee_get_me`
- 仓库与代码：`gitee_get_repository`、`gitee_list_repositories`、`gitee_list_branches`、`gitee_create_branch`、`gitee_list_commits`、`gitee_compare_commits`、`gitee_get_file_contents`、`gitee_list_check_runs`、`gitee_list_labels`、`gitee_list_milestones`、`gitee_list_collaborators`、`gitee_list_releases`、`gitee_create_release`
- Issues：`gitee_list_issues`、`gitee_get_issue`、`gitee_create_issue`、`gitee_update_issue`、`gitee_list_issue_comments`、`gitee_create_issue_comment`、`gitee_update_issue_comment`、`gitee_delete_issue_comment`、`gitee_set_issue_labels`
- Pull Requests：`gitee_list_pull_requests`、`gitee_get_pull_request`、`gitee_create_pull_request`、`gitee_update_pull_request`、`gitee_list_pull_request_files`、`gitee_list_pull_request_commits`、`gitee_list_pull_request_comments`、`gitee_create_pull_request_comment`、`gitee_resolve_pull_request_comment`、`gitee_review_pull_request`、`gitee_merge_pull_request`、`gitee_set_pull_request_labels`
- 搜索与 Orca 联动：`gitee_search_issues`、`gitee_search_repositories`、`gitee_create_worktree_from_issue`

### 3. `orca-gitee` CLI 命令
启用插件后，Worker 会自动在 `~/.orca/bin/orca-gitee` 生成可执行入口，并在 Orca 启动 Agent 时通过 `agent.launch.before` 钩子注入 `GITEE_CONNECTOR_CLI` 与 `GITEE_CONNECTOR_STATE_DIR` 环境变量（也可将 `~/.orca/bin` 加入 shell `PATH`，或运行 `node bin/orca-gitee.mjs install-cli --dir /usr/local/bin`）：

```sh
orca-gitee context --json
orca-gitee auth status --json
orca-gitee pr status --json
orca-gitee pr create --title "feat: support connector" --base master --json
orca-gitee pr view 18 --full --json
orca-gitee pr diff 18
orca-gitee pr review 18 --approve --test --json
orca-gitee pr merge 18 --method squash --prune --json
orca-gitee issue list --state open --json
orca-gitee issue create --title "修复构建问题" --labels bug --json
orca-gitee issue comment I6AB12 --body "已完成修复" --json
orca-gitee worktree issue I6AB12 --agent claude --json
```

### 4. 安全与鉴权桥接
- Gitee PAT **仅**保存在 Orca 的操作系统钥匙串加密存储（`secrets:own`）中，绝不以明文写入磁盘或暴露给 MCP/CLI/Agent。
- 插件 Worker 通过权限 `0600` 的本地 Unix Domain Socket（`~/.orca/gitee/bridge.sock`）配合每次启动随机生成的 Bearer 令牌提供 RPC 桥接；写操作完成后自动实时刷新 Orca 面板与状态栏。
- 在 Orca 未运行时，CLI 与 MCP 自动回退到直连模式（支持 `GITEE_TOKEN` 环境变量或公开仓库匿名读取）。

## 开发验证

```sh
orca plugin validate .
orca plugin check .
orca plugin test .
orca plugin types .
npm ci
npm run typecheck
```

代码采用 [MIT 许可证](LICENSE)。
