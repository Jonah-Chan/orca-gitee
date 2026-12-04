# Gitee 连接器（Orca Plugin）

面向 Orca 的全功能 Gitee 连接器，对标 GitHub 连接器体验，提供 **右侧栏读写工作台**、**44 个 Agent MCP 工具**、**`orca-gitee` CLI 命令**、**状态栏与命令面板** 以及 **Issue/PR 一键创建工作区联动**。

## 核心能力

### 1. Orca 右侧栏工作台（读写完整闭环）
- **当前分支智能横幅**：自动识别当前工作区的 Gitee 仓库与本地分支（手动切换至其他仓库时自动隐藏无关本地分支提示）；已有 PR 时直接展示状态与详情入口，尚未创建时提供一键「为当前分支创建 PR」（自动带入最近提交标题与正文）。
- **PR**：按状态与作者筛选及分页、内嵌详情视图（Markdown 描述、CI Check Runs 摘要与外链、按需懒渲染的文件 Diff 预览、Commits、关联 Issue）、创建 PR（支持跨 Fork `owner/repo:branch`）、在线编辑与草稿/可评审切换、指派/移除审查人与测试人、审查通过（`review`）、测试通过（`test`）、合并防呆与两段确认（`merge` / `squash` / `rebase`、删源分支、关闭关联 Issue）、发表/编辑/删除评论与行级评论解决/重开、一键创建评审工作区。
- **Issue**：按状态与关键词筛选、详情视图、新建与编辑 Issue、切换状态（`open` / `progressing` / `closed`）、发表/编辑/删除评论、查看关联 PR、一键从 Issue 创建 Orca 工作区并可选启动 Agent。
- **仓库管理**：查看仓库元数据、分支列表、在线新建分支（自动检测仓库默认分支）、Release 列表与发布新 Release。
- **连接与设置**：系统钥匙串加密保存 Gitee PAT（写入钥匙串前先在线校验，校验失败时原令牌保持不变）、CLI/MCP 桥接状态一览。

### 2. Agent MCP Server（`gitee`，共 44 个工具）
通过 `contributes.mcpServers` 自动向 Orca 启动的编程 Agent 暴露完整 MCP 工具集（全部带 MCP 2025 Tool Annotations、`JSON Schema` 严格校验与 `notifications/cancelled` 取消支持）、Context Resource（`gitee://context`）与 Prompt 模板：
- 认证与上下文：`gitee_get_context`、`gitee_get_me`
- 仓库与代码：`gitee_get_repository`、`gitee_list_repositories`、`gitee_list_branches`、`gitee_create_branch`、`gitee_list_commits`、`gitee_get_commit`、`gitee_compare_commits`、`gitee_get_file_contents`、`gitee_list_check_runs`、`gitee_list_labels`、`gitee_list_milestones`、`gitee_list_collaborators`、`gitee_list_releases`、`gitee_create_release`
- Issues：`gitee_list_issues`、`gitee_get_issue`、`gitee_create_issue`、`gitee_update_issue`、`gitee_list_issue_comments`、`gitee_create_issue_comment`、`gitee_update_issue_comment`、`gitee_delete_issue_comment`、`gitee_set_issue_labels`
- Pull Requests：`gitee_list_pull_requests`、`gitee_get_pull_request`（支持按需开关与 patch 截断保护）、`gitee_create_pull_request`、`gitee_update_pull_request`、`gitee_list_pull_request_files`、`gitee_list_pull_request_commits`、`gitee_list_pull_request_comments`、`gitee_create_pull_request_comment`、`gitee_update_pull_request_comment`、`gitee_delete_pull_request_comment`、`gitee_resolve_pull_request_comment`、`gitee_review_pull_request`、`gitee_merge_pull_request`、`gitee_set_pull_request_labels`
- 搜索、通用 API 与 Orca 联动：`gitee_search_issues`、`gitee_search_repositories`、`gitee_api_request`、`gitee_create_worktree_from_issue`、`gitee_create_worktree_from_pull_request`

### 3. `orca-gitee` CLI 命令
启用插件后，Worker 会在 `~/.orca/bin/orca-gitee` 生成安全引用路径的可执行入口，并在 Orca 启动本地 Agent 时通过 `agent.launch.before` 钩子注入 `GITEE_CONNECTOR_CLI` 与 `GITEE_CONNECTOR_STATE_DIR`（也可将 `~/.orca/bin` 加入 shell `PATH`，或运行 `node bin/orca-gitee.mjs install-cli --dir /usr/local/bin`）：

```sh
orca-gitee context --json
orca-gitee auth status --json
orca-gitee repo view --json
orca-gitee pr status --json
orca-gitee pr create --fill --json
orca-gitee pr view 18 --comments --json
orca-gitee pr checkout 18
orca-gitee pr ready 18 --json
orca-gitee pr diff 18
orca-gitee pr review 18 --approve --test --json
orca-gitee pr merge 18 --squash -d --json
orca-gitee issue list -s open --json
orca-gitee issue create -t "修复构建问题" -l bug --json
orca-gitee api /repos/owner/repo --json
orca-gitee worktree issue I6AB12 --agent claude --json
```

### 4. 安全与鉴权边界
- **密钥隔离**：Gitee PAT 仅保存在 Orca 系统钥匙串（`secrets:own`）中，绝不落盘或暴露给 MCP/CLI/Agent。
- **本地桥接**：Worker 通过每次启动独立短路径、权限 `0600` 的本地 Unix Socket（或 Windows Named Pipe）与原子发布的 `bridge.json`（随机 Bearer Token）提供 RPC；调用方 `cwd` 显式绑定目标仓库避免跨仓误写，写请求中途断连绝不自动重放。
- **Prompt 注入防护**：从 Issue/PR 启动 Agent 时仅注入经校验的条目引用，绝不把远端不可信 Markdown 正文直接拼入系统指令；同时使用 `storage:own` 持久化工作区关联记录。

## 开发验证

要求 Node.js >= 18.18.0。

```sh
orca plugin validate .
orca plugin check .
orca plugin test .
orca plugin inspect .
```

代码采用 [MIT 许可证](LICENSE)。
