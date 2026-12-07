/* eslint-disable */
/**
 * ⚠️ 自动生成文件，请勿手动修改。
 * 来源：contracts/openapi.json（服务端 Pydantic 模型导出，唯一事实源）
 * 重新生成：pnpm contracts
 */
export interface paths {
    "/api/v1/admin/bots": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 全部 Bot（root） */
        get: operations["admin_bots_api_v1_admin_bots_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/presence": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 全体在线用户（root） */
        get: operations["admin_presence_api_v1_admin_presence_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/users": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 全部用户/搜索/在线筛选（root） */
        get: operations["admin_users_api_v1_admin_users_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/ai/bots/runs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 创建 Bot 运行（内部入口；M2-BOT 调用，不依赖真实 User） */
        post: operations["start_bot_run_api_v1_ai_bots_runs_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/ai/chat": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** OpenAI-compatible AI 对话（普通 / SSE 流式） */
        post: operations["chat_api_v1_ai_chat_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/ai/config": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 获取 AI Provider 配置 */
        get: operations["get_ai_config_api_v1_ai_config_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/ai/features/summary": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 群聊消息总结（模型生成结构化 JSON） */
        post: operations["summarize_conversation_api_v1_ai_features_summary_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/ai/features/todos": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 群聊消息待办事项提取（模型生成结构化 JSON） */
        post: operations["extract_todos_api_v1_ai_features_todos_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/ai/runs/{run_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 查询 AI Run */
        get: operations["get_ai_run_api_v1_ai_runs__run_id__get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/ai/runs/{run_id}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 取消 AI Run */
        post: operations["cancel_ai_run_api_v1_ai_runs__run_id__cancel_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/ai/runs/{run_id}/finalize": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 提交客户端加密后的 AI 正文并定稿 */
        post: operations["finalize_ai_run_api_v1_ai_runs__run_id__finalize_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/ai/runs/{run_id}/retry": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 重试失败 AI Run */
        post: operations["retry_ai_run_api_v1_ai_runs__run_id__retry_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/ai/tools": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 列出可用的 AI 工具 */
        get: operations["list_ai_tools_api_v1_ai_tools_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/login": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 用户名密码登录 */
        post: operations["login_api_v1_auth_login_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/logout": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 登出当前会话 */
        post: operations["logout_api_v1_auth_logout_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/refresh": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 刷新访问令牌（轮换 refresh token） */
        post: operations["refresh_api_v1_auth_refresh_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/register": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 注册并自动登录 */
        post: operations["register_api_v1_auth_register_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/bots": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 列出我的 Bot */
        get: operations["list_bots_api_v1_bots_get"];
        put?: never;
        /** 创建 Bot（服务端生成并托管 ML-KEM 密钥） */
        post: operations["create_bot_api_v1_bots_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/bots/extensions/catalog": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 查询服务端本地扩展目录（Plugins / Skills / MCP）与内置工具 */
        get: operations["get_extensions_catalog_api_v1_bots_extensions_catalog_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/bots/extensions/mcp/probe": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 探测 MCP Server 连通性并发现可用工具 */
        post: operations["probe_mcp_api_v1_bots_extensions_mcp_probe_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/bots/extensions/reload": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 热重载服务端本地扩展目录（重新扫描 skills/plugins/mcp.json） */
        post: operations["reload_extensions_catalog_api_v1_bots_extensions_reload_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/bots/{bot_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 查询 Bot（仅 owner） */
        get: operations["get_bot_api_v1_bots__bot_id__get"];
        put?: never;
        post?: never;
        /** 删除 Bot（软删除） */
        delete: operations["delete_bot_api_v1_bots__bot_id__delete"];
        options?: never;
        head?: never;
        /** 更新 Bot 配置（仅 owner） */
        patch: operations["update_bot_api_v1_bots__bot_id__patch"];
        trace?: never;
    };
    "/api/v1/bots/{bot_id}/public-key": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 查询 Bot 公钥包（任意登录用户，给 Bot 发消息前拉取） */
        get: operations["get_public_key_api_v1_bots__bot_id__public_key_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/bots/{bot_id}/rotate-key": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 轮换 Bot 密钥（旧版本保留用于解密历史） */
        post: operations["rotate_key_api_v1_bots__bot_id__rotate_key_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/conversations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 我的会话列表 */
        get: operations["list_conversations_api_v1_conversations_get"];
        put?: never;
        /** 创建会话（单聊已存在则返回原会话） */
        post: operations["create_conversation_api_v1_conversations_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/conversations/{conversation_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 会话详情 */
        get: operations["get_conversation_api_v1_conversations__conversation_id__get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** 会话偏好 / 标题 */
        patch: operations["update_conversation_api_v1_conversations__conversation_id__patch"];
        trace?: never;
    };
    "/api/v1/conversations/{conversation_id}/ai-runs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 会话内 AI Run 列表 */
        get: operations["list_ai_runs_api_v1_conversations__conversation_id__ai_runs_get"];
        put?: never;
        /** 创建会话内 AI Run（异步队列执行） */
        post: operations["start_ai_run_api_v1_conversations__conversation_id__ai_runs_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/conversations/{conversation_id}/bots/{bot_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 把 Bot 绑定到会话（作为 bot 成员，幂等；可选触发策略） */
        post: operations["bind_bot_api_v1_conversations__conversation_id__bots__bot_id__post"];
        /** 把 Bot 从会话解绑（幂等） */
        delete: operations["unbind_bot_api_v1_conversations__conversation_id__bots__bot_id__delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/conversations/{conversation_id}/members": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 成员列表 */
        get: operations["list_members_api_v1_conversations__conversation_id__members_get"];
        put?: never;
        /** 添加成员（owner/admin） */
        post: operations["add_members_api_v1_conversations__conversation_id__members_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/conversations/{conversation_id}/members/{member_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** 移除成员（owner/admin 踢人，或本人退出） */
        delete: operations["remove_member_api_v1_conversations__conversation_id__members__member_id__delete"];
        options?: never;
        head?: never;
        /** 调整成员角色（仅群主，admin ↔ member） */
        patch: operations["update_member_role_api_v1_conversations__conversation_id__members__member_id__patch"];
        trace?: never;
    };
    "/api/v1/conversations/{conversation_id}/messages": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 历史分页 / 离线补拉 */
        get: operations["list_messages_api_v1_conversations__conversation_id__messages_get"];
        put?: never;
        /** 发送消息（正文为端到端加密信封） */
        post: operations["send_message_api_v1_conversations__conversation_id__messages_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/conversations/{conversation_id}/presence": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 查询会话成员的在线状态 */
        get: operations["get_conversation_presence_api_v1_conversations__conversation_id__presence_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/conversations/{conversation_id}/read": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 更新已读游标（只前进）并广播 message.read */
        post: operations["mark_read_api_v1_conversations__conversation_id__read_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/files": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 我的文件列表（含配额用量） */
        get: operations["list_files_api_v1_files_get"];
        put?: never;
        /** 上传文件密文（服务端按 sha256 内容寻址缓存） */
        post: operations["upload_file_api_v1_files_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/files/{file_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 下载文件密文（所有者或分享令牌） */
        get: operations["download_file_api_v1_files__file_id__get"];
        put?: never;
        post?: never;
        /** 删除文件（引用计数归零时回收物理密文） */
        delete: operations["delete_file_api_v1_files__file_id__delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/files/{file_id}/link": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 把文件关联到消息（发送成功后回填 message_id） */
        post: operations["link_file_api_v1_files__file_id__link_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/files/{file_id}/meta": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 文件元数据（同下载鉴权） */
        get: operations["get_file_meta_api_v1_files__file_id__meta_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/files/{file_id}/share": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 轮换分享令牌（旧分享地址立即失效） */
        post: operations["rotate_share_api_v1_files__file_id__share_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 当前登录用户 */
        get: operations["get_me_api_v1_me_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** 更新当前用户资料 */
        patch: operations["update_me_api_v1_me_patch"];
        trace?: never;
    };
    "/api/v1/me/public-key": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** 上报当前设备公钥（私钥永不提交） */
        put: operations["update_public_key_api_v1_me_public_key_put"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/messages/{message_id}/recall": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 撤回消息（清空密文正文，仅发送者在时限内可撤回） */
        post: operations["recall_message_api_v1_messages__message_id__recall_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/network/overview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 网络拓扑与连接状况快照（主机—服务器连接可视化） */
        get: operations["network_overview_api_v1_network_overview_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/notifications/summary": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 未读聚合（会话角标 / 系统通知用） */
        get: operations["get_summary_api_v1_notifications_summary_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/presence/peers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 查询与自己建立过通讯的联系人在线列表 */
        get: operations["list_peer_presences_api_v1_presence_peers_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/stickers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 我的表情包列表 */
        get: operations["list_stickers_api_v1_stickers_get"];
        put?: never;
        /** 保存图片为个人表情包（幂等） */
        post: operations["create_sticker_api_v1_stickers_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/stickers/{sticker_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** 删除个人表情包（仅删除账号绑定，不影响原图/原消息） */
        delete: operations["delete_sticker_api_v1_stickers__sticker_id__delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sync/after": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 增量补拉：游标之后的新消息与会话变更 */
        get: operations["sync_after_api_v1_sync_after_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sync/state": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 同步基线：会话列表 + 各会话 seq/未读 + 游标 */
        get: operations["sync_state_api_v1_sync_state_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/usage/records": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** token 计量明细（可按 Bot / 会话过滤） */
        get: operations["list_records_api_v1_usage_records_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/usage/summary": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 本月 token 用量与配额（按 Bot 维度汇总） */
        get: operations["get_summary_api_v1_usage_summary_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/users/batch": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 批量获取用户公开资料（会话成员 / 消息发送者展示） */
        post: operations["batch_users_api_v1_users_batch_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/users/search": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 按用户名或昵称搜索用户（新建会话 / 联系人） */
        get: operations["search_users_api_v1_users_search_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/users/{user_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 获取用户公开资料 */
        get: operations["get_user_api_v1_users__user_id__get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/users/{user_id}/presence": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 查询用户在线状态（自己或有共同会话的用户） */
        get: operations["get_user_presence_api_v1_users__user_id__presence_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/users/{user_id}/public-key": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 查询某用户公钥（发给对方前需要） */
        get: operations["get_public_key_api_v1_users__user_id__public_key_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/healthz": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 存活探针 */
        get: operations["healthz_healthz_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/healthz/ready": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 就绪探针（数据库/Redis） */
        get: operations["readiness_healthz_ready_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        /**
         * AIChatOut
         * @description 非流式 AI 回复。
         */
        AIChatOut: {
            /** Content */
            content: string;
            /** Finish Reason */
            finish_reason?: string | null;
            /** Id */
            id?: string | null;
            /** Model */
            model: string;
            /** Tool Calls */
            tool_calls?: components["schemas"]["AIToolCall"][] | null;
            usage?: components["schemas"]["AIUsageOut"] | null;
        };
        /**
         * AIChatRequest
         * @description AI 对话请求。API Key 通过请求头传递，不进入请求体。
         */
        AIChatRequest: {
            /** Messages */
            messages: components["schemas"]["AIMessage"][];
            /** Model */
            model?: string | null;
            /**
             * Stream
             * @default false
             */
            stream: boolean;
            /** Temperature */
            temperature?: number | null;
            /**
             * Tool Choice
             * @description 工具调用策略（auto/none/required）
             */
            tool_choice?: ("auto" | "none" | "required") | null;
            /**
             * Tools
             * @description 可用工具
             */
            tools?: components["schemas"]["AITool"][] | null;
        };
        /**
         * AIConfigOut
         * @description 前端可展示的非敏感 AI 配置。
         */
        AIConfigOut: {
            /** Base Url */
            base_url: string;
            /** Default Model */
            default_model: string;
        };
        /**
         * AIFeatureRequest
         * @description 结构化 AI 功能（群聊总结 / 待办提取）请求。
         *
         *     E2EE 下服务端不保存明文，因此历史消息由调用方在本地解密后随请求提交。
         */
        AIFeatureRequest: {
            /**
             * Conversation Id
             * @description 可选：校验调用者是该会话成员
             */
            conversation_id?: string | null;
            /** Messages */
            messages: components["schemas"]["AIRunMessage"][];
            /** Model */
            model?: string | null;
            /** Provider */
            provider?: ("openai-compatible" | "ollama") | null;
            /** Temperature */
            temperature?: number | null;
        };
        /**
         * AIMessage
         * @description OpenAI-compatible Chat Completions 消息。
         */
        AIMessage: {
            /**
             * Content
             * @description 消息正文
             * @default
             */
            content: string;
            /** Name */
            name?: string | null;
            /**
             * Role
             * @description 消息角色
             * @enum {string}
             */
            role: "system" | "user" | "assistant" | "tool";
            /** Tool Call Id */
            tool_call_id?: string | null;
            /**
             * Tool Calls
             * @description assistant 工具调用
             */
            tool_calls?: components["schemas"]["AIToolCall"][] | null;
        };
        /**
         * AIRunCreateRequest
         * @description 启动一次会话内 AI 运行。
         */
        AIRunCreateRequest: {
            /** Messages */
            messages: components["schemas"]["AIRunMessage"][];
            /** Model */
            model?: string | null;
            /** Provider */
            provider?: ("openai-compatible" | "ollama") | null;
            /** System Prompt */
            system_prompt?: string | null;
            /** Temperature */
            temperature?: number | null;
            /** Trigger Message Id */
            trigger_message_id?: string | null;
        };
        /**
         * AIRunFinalizeRequest
         * @description 客户端加密后的 AI 正文，用于一次性定稿为正式消息。
         */
        AIRunFinalizeRequest: {
            /** Client Msg Id */
            client_msg_id: string;
            content: components["schemas"]["CipherEnvelope"];
        };
        /** AIRunListOut */
        AIRunListOut: {
            /** Items */
            items: components["schemas"]["AIRunOut"][];
            /** Total */
            total: number;
        };
        /**
         * AIRunMessage
         * @description 客户端从本地解密历史中提供的消息。
         */
        AIRunMessage: {
            /** Content */
            content: string;
            /**
             * Role
             * @enum {string}
             */
            role: "system" | "user" | "assistant" | "bot";
        };
        /** AIRunOut */
        AIRunOut: {
            /**
             * Actor Type
             * @default user
             */
            actor_type: string;
            /** Attempt */
            attempt: number;
            /** Bot Id */
            bot_id?: string | null;
            /** Bot Name */
            bot_name?: string | null;
            /** Context Chars */
            context_chars: number;
            /** Context Messages */
            context_messages: number;
            /**
             * Conversation Id
             * Format: uuid
             */
            conversation_id: string;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Draft Id */
            draft_id: string;
            /** Elapsed Ms */
            elapsed_ms?: number | null;
            /** Error Code */
            error_code?: string | null;
            /** Error Message */
            error_message?: string | null;
            /** Finished At */
            finished_at?: string | null;
            /** First Token Ms */
            first_token_ms?: number | null;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Max Attempts */
            max_attempts: number;
            /** Message Id */
            message_id?: string | null;
            /** Model */
            model: string;
            /** Provider */
            provider: string;
            /** Started At */
            started_at?: string | null;
            /** Status */
            status: string;
            /** Tokens In */
            tokens_in?: number | null;
            /** Tokens Out */
            tokens_out?: number | null;
            /** Trigger Message Id */
            trigger_message_id?: string | null;
            /** User Id */
            user_id?: string | null;
        };
        /**
         * AITool
         * @description OpenAI-compatible 工具定义。
         */
        AITool: {
            function: components["schemas"]["AIToolFunction"];
            /**
             * Type
             * @default function
             * @constant
             */
            type: "function";
        };
        /**
         * AIToolCall
         * @description 模型生成的单个工具调用请求。
         */
        AIToolCall: {
            function: components["schemas"]["AIToolCallFunction"];
            /**
             * Id
             * @description 本次工具调用 ID
             */
            id: string;
            /**
             * Type
             * @default function
             * @constant
             */
            type: "function";
        };
        /**
         * AIToolCallFunction
         * @description 模型生成的工具调用 function 对象。
         */
        AIToolCallFunction: {
            /**
             * Arguments
             * @description JSON 编码的工具参数
             * @default
             */
            arguments: string;
            /**
             * Name
             * @description 要调用的工具名
             */
            name: string;
        };
        /**
         * AIToolFunction
         * @description OpenAI-compatible 工具定义中的 function 对象。
         */
        AIToolFunction: {
            /**
             * Description
             * @description 工具用途
             * @default
             */
            description: string;
            /**
             * Name
             * @description 工具名
             */
            name: string;
            /**
             * Parameters
             * @description JSON Schema 参数定义
             */
            parameters?: {
                [key: string]: unknown;
            };
        };
        /** AIUsageOut */
        AIUsageOut: {
            /**
             * Completion Tokens
             * @default 0
             */
            completion_tokens: number;
            /**
             * Prompt Tokens
             * @default 0
             */
            prompt_tokens: number;
            /**
             * Total Tokens
             * @default 0
             */
            total_tokens: number;
        };
        /** AdminPresenceItem */
        AdminPresenceItem: {
            /** Last Seen At */
            last_seen_at?: string | null;
            /** Online */
            online: boolean;
            user: components["schemas"]["UserOut"];
        };
        /** AdminPresenceOut */
        AdminPresenceOut: {
            /** Items */
            items: components["schemas"]["AdminPresenceItem"][];
            /** Total */
            total: number;
        };
        /** AdminUserItem */
        AdminUserItem: {
            /** Last Seen At */
            last_seen_at?: string | null;
            /** Online */
            online: boolean;
            user: components["schemas"]["UserOut"];
        };
        /** AdminUserListOut */
        AdminUserListOut: {
            /** Items */
            items: components["schemas"]["AdminUserItem"][];
            /** Limit */
            limit: number;
            /** Offset */
            offset: number;
            /** Total */
            total: number;
        };
        /** AuthResponse */
        AuthResponse: {
            tokens: components["schemas"]["TokenPair"];
            user: components["schemas"]["UserOut"];
        };
        /** Body_mark_read_api_v1_conversations__conversation_id__read_post */
        Body_mark_read_api_v1_conversations__conversation_id__read_post: {
            /**
             * Seq
             * @description 已读到的 seq
             */
            seq: number;
        };
        /**
         * BotBindRequest
         * @description 把 Bot 绑定到会话时的可选配置。
         */
        BotBindRequest: {
            /**
             * Trigger
             * @description 触发策略：@bot / 全量 / 指令
             * @default mention
             * @enum {string}
             */
            trigger: "mention" | "all" | "command";
        };
        /**
         * BotCreateRequest
         * @description 创建 Bot（当前用户为 owner，创建时服务端生成 ML-KEM 密钥）。
         */
        BotCreateRequest: {
            /** Api Key */
            api_key?: string | null;
            /** Avatar Url */
            avatar_url?: string | null;
            /** Description */
            description?: string | null;
            /**
             * Enabled
             * @description 是否启用
             * @default true
             */
            enabled: boolean;
            /**
             * Model
             * @description 模型名
             */
            model?: string | null;
            /**
             * Name
             * @description 展示名
             */
            name: string;
            /**
             * Params
             * @description 采样参数（temperature 等）
             */
            params?: {
                [key: string]: unknown;
            };
            /**
             * Provider
             * @description AI provider（M2-AI 使用）
             */
            provider?: string | null;
            /** System Prompt */
            system_prompt?: string | null;
            /** Tools */
            tools?: string[] | null;
        };
        /**
         * BotExtensionCatalogOut
         * @description 服务端本地扩展目录快照 + 内置工具目录。
         */
        BotExtensionCatalogOut: {
            /** Builtin Tools */
            builtin_tools?: components["schemas"]["BuiltinToolOut"][];
            /**
             * Can Run User Stdio
             * @description 当前用户是否允许运行自定义 stdio MCP
             */
            can_run_user_stdio: boolean;
            /**
             * Directory Exists
             * @description 目录是否存在
             */
            directory_exists: boolean;
            /**
             * Extensions Dir
             * @description 服务端本地扩展目录路径
             */
            extensions_dir: string;
            /**
             * Loaded At
             * Format: date-time
             * @description 最近一次扫描时间（UTC）
             */
            loaded_at: string;
            /** Mcp Servers */
            mcp_servers?: components["schemas"]["BotMcpServerSpec"][];
            /** Plugins */
            plugins?: components["schemas"]["BotPluginSpec"][];
            /** Skills */
            skills?: components["schemas"]["BotSkillSpec"][];
            /**
             * Stdio Allowlist
             * @description 允许的 stdio 命令白名单
             */
            stdio_allowlist?: string[];
            /**
             * Stdio Enabled
             * @description 服务端是否允许 stdio MCP
             */
            stdio_enabled: boolean;
            /**
             * Warnings
             * @description 扫描或解析告警
             */
            warnings?: string[];
        };
        /** BotListOut */
        BotListOut: {
            /** Items */
            items: components["schemas"]["BotOut"][];
            /** Total */
            total: number;
        };
        /**
         * BotMcpServerSpec
         * @description 单个 MCP Server 配置（支持 Streamable HTTP / SSE / 本地 stdio）。
         */
        BotMcpServerSpec: {
            /**
             * Allowed Tools
             * @description 允许暴露给模型的 MCP 工具名白名单（为空表示全部暴露）
             */
            allowed_tools?: string[] | null;
            /**
             * Args
             * @description stdio 命令行参数
             */
            args?: string[];
            /**
             * Command
             * @description stdio 可执行命令名
             */
            command?: string | null;
            /**
             * Cwd
             * @description stdio 工作目录（可选）
             */
            cwd?: string | null;
            /**
             * Enabled
             * @description 是否启用
             * @default true
             */
            enabled: boolean;
            /**
             * Env
             * @description stdio 额外环境变量
             */
            env?: {
                [key: string]: string;
            };
            /**
             * Headers
             * @description 附加 HTTP 请求头
             */
            headers?: {
                [key: string]: string;
            };
            /**
             * Id
             * @description MCP Server 别名
             */
            id: string;
            /**
             * Name
             * @description 展示名称
             */
            name: string;
            /**
             * Plugin Id
             * @description 所属插件 ID（可选）
             */
            plugin_id?: string | null;
            /**
             * Source
             * @description 来源：server/local/plugin
             * @default local
             * @enum {string}
             */
            source: "server" | "local" | "plugin";
            /**
             * Timeout Seconds
             * @description 单次调用超时（秒）
             * @default 15
             */
            timeout_seconds: number;
            /**
             * Transport
             * @description 传输协议：streamable_http / sse / stdio
             * @default streamable_http
             * @enum {string}
             */
            transport: "streamable_http" | "sse" | "stdio";
            /**
             * Url
             * @description HTTP/SSE MCP 端点地址
             */
            url?: string | null;
        };
        /**
         * BotOut
         * @description Bot 详情（owner 视角；不含任何密钥材料）。
         */
        BotOut: {
            /** Avatar Url */
            avatar_url?: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Description */
            description?: string | null;
            /** Enabled */
            enabled: boolean;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Model */
            model?: string | null;
            /** Name */
            name: string;
            /**
             * Owner Id
             * Format: uuid
             */
            owner_id: string;
            /** Params */
            params?: {
                [key: string]: unknown;
            };
            /** Provider */
            provider?: string | null;
            /** System Prompt */
            system_prompt?: string | null;
            /** Tools */
            tools?: string[];
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
        };
        /**
         * BotPluginSpec
         * @description 插件包定义（由 plugin.json + 同目录 skills/mcp 组装）。
         */
        BotPluginSpec: {
            /**
             * Description
             * @description 插件简介
             * @default
             */
            description: string;
            /**
             * Enabled
             * @description 是否启用
             * @default true
             */
            enabled: boolean;
            /**
             * Id
             * @description 插件唯一标识
             */
            id: string;
            /** Mcp Servers */
            mcp_servers?: components["schemas"]["BotMcpServerSpec"][];
            /**
             * Name
             * @description 插件名称
             */
            name: string;
            /**
             * Prompt Append
             * @description 附加到系统提示词的插件说明
             */
            prompt_append?: string | null;
            /**
             * Recommended Tools
             * @description 推荐同时开启的内置工具名
             */
            recommended_tools?: string[];
            /** Skills */
            skills?: components["schemas"]["BotSkillSpec"][];
            /**
             * Source
             * @description 来源：server/local
             * @default local
             * @enum {string}
             */
            source: "server" | "local";
            /**
             * Version
             * @description 版本号
             * @default 0.1.0
             */
            version: string;
        };
        /**
         * BotPublicKeyOut
         * @description Bot 当前公钥包（供客户端给 Bot 发加密消息前拉取）。
         */
        BotPublicKeyOut: {
            /**
             * Algorithm
             * @description MULTI（含 ML-KEM-768 / 1024）
             */
            algorithm: string;
            /**
             * Bot Id
             * Format: uuid
             */
            bot_id: string;
            /**
             * Public Key
             * @description 多算法公钥包 JSON（{v:1, keys:{...}}）
             */
            public_key: string;
            /**
             * Version
             * @description 当前密钥版本号
             */
            version: number;
        };
        /**
         * BotRunCreateRequest
         * @description Bot 专用 Run 创建请求（内部入口；不依赖真实 User / 用户 SK）。
         */
        BotRunCreateRequest: {
            /**
             * Bot Id
             * Format: uuid
             */
            bot_id: string;
            /**
             * Bot Name
             * @default Bot
             */
            bot_name: string;
            /**
             * Context Limit
             * @default 20
             */
            context_limit: number;
            /**
             * Conversation Id
             * Format: uuid
             */
            conversation_id: string;
            /**
             * Messages
             * @description 可选：调用方已解密的上下文；不传则由 Bot 加密适配器解密会话密文
             */
            messages?: components["schemas"]["AIRunMessage"][] | null;
            /** Model */
            model?: string | null;
            /** Provider */
            provider?: ("openai-compatible" | "ollama") | null;
            /** System Prompt */
            system_prompt?: string | null;
            /** Temperature */
            temperature?: number | null;
            /**
             * Tools
             * @description Bot 本次运行可调用的工具名列表
             */
            tools?: string[] | null;
            /** Trigger Message Id */
            trigger_message_id?: string | null;
        };
        /**
         * BotSkillSpec
         * @description 单个 Skill 定义（通常由 SKILL.md 解析而来）。
         */
        BotSkillSpec: {
            /**
             * Content
             * @description Skill 指令正文（Markdown）
             * @default
             */
            content: string;
            /**
             * Description
             * @description 简短用途说明
             * @default
             */
            description: string;
            /**
             * Enabled
             * @description 是否启用
             * @default true
             */
            enabled: boolean;
            /**
             * Id
             * @description Skill 唯一标识（slug）
             */
            id: string;
            /**
             * Name
             * @description 展示名称
             */
            name: string;
            /**
             * Plugin Id
             * @description 所属插件 ID（可选）
             */
            plugin_id?: string | null;
            /**
             * Source
             * @description 来源：server/local/plugin
             * @default local
             * @enum {string}
             */
            source: "server" | "local" | "plugin";
            /**
             * Tags
             * @description 标签或触发关键词
             */
            tags?: string[];
        };
        /**
         * BotUpdateRequest
         * @description 更新 Bot 配置（全部可选；api_key/tools 单独处理，不落明文）。
         */
        BotUpdateRequest: {
            /** Api Key */
            api_key?: string | null;
            /** Avatar Url */
            avatar_url?: string | null;
            /** Description */
            description?: string | null;
            /** Enabled */
            enabled?: boolean | null;
            /** Model */
            model?: string | null;
            /** Name */
            name?: string | null;
            /** Params */
            params?: {
                [key: string]: unknown;
            } | null;
            /** Provider */
            provider?: string | null;
            /** System Prompt */
            system_prompt?: string | null;
            /** Tools */
            tools?: string[] | null;
        };
        /**
         * BotUsageOut
         * @description 按 Bot 维度的用量汇总；`bot_id` 为空表示非 Bot 触发的调用。
         */
        BotUsageOut: {
            /** Bot Id */
            bot_id?: string | null;
            /** Tokens */
            tokens: number;
        };
        /**
         * BuiltinToolOut
         * @description 服务端内置工具元数据（供 Bot 编辑器勾选）。
         */
        BuiltinToolOut: {
            /** Description */
            description: string;
            /** Name */
            name: string;
            /** Parameters */
            parameters?: {
                [key: string]: unknown;
            };
        };
        /**
         * CipherEnvelope
         * @description 客户端加密信封：服务端只校验结构，不具备解密能力。
         *
         *     - `v=1`：经典 P-256 ECDH 信封（每个接收者带 `epk`）；
         *     - `v=2`：KEM 信封（ML-KEM / PolarLAC 等，每个接收者带 `kem_ct`）。
         */
        CipherEnvelope: {
            /**
             * Alg
             * @description 加密算法标识
             */
            alg: string;
            /**
             * Body
             * @description 密文正文 {iv, ct}（base64）
             */
            body: {
                [key: string]: string;
            };
            /**
             * Keys
             * @description 按接收者分发的被包装密钥；v1 使用 epk，v2 使用 kem_ct
             */
            keys: {
                [key: string]: {
                    [key: string]: string;
                };
            };
            /**
             * V
             * @description 信封版本（1=ECDH，2=KEM）
             * @default 1
             * @enum {integer}
             */
            v: 1 | 2;
        };
        /**
         * ConversationCreateRequest
         * @description 创建会话。
         *
         *     - `direct`：`member_ids` 为对方用户 ID，长度必须为 1；已存在则复用（幂等）。
         *     - `group`：`member_ids` 为其余成员，`title` 必填。
         */
        ConversationCreateRequest: {
            /**
             * Member Ids
             * @description 其他成员的用户 ID（不含自己）
             */
            member_ids: string[];
            /** Title */
            title?: string | null;
            /**
             * Type
             * @default direct
             * @enum {string}
             */
            type: "direct" | "group" | "bot";
        };
        /** ConversationListOut */
        ConversationListOut: {
            /** Items */
            items: components["schemas"]["ConversationOut"][];
            /** Total */
            total: number;
        };
        /** ConversationMemberAddRequest */
        ConversationMemberAddRequest: {
            /** Member Ids */
            member_ids: string[];
        };
        /**
         * ConversationMemberUpdateRequest
         * @description 调整成员角色（仅群主可用）。
         */
        ConversationMemberUpdateRequest: {
            /**
             * Role
             * @description 目标角色
             * @enum {string}
             */
            role: "admin" | "member";
        };
        /**
         * ConversationOut
         * @description 会话详情；`unread` / `pinned` / `muted` / `my_role` 是"当前用户视角"。
         */
        ConversationOut: {
            /**
             * Announcement
             * @description 群公告（群聊有效）
             */
            announcement?: string | null;
            /** Avatar Url */
            avatar_url?: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            last_message?: components["schemas"]["LastMessageOut"] | null;
            /** Last Message At */
            last_message_at?: string | null;
            /**
             * Last Read Seq
             * @description 当前用户在该会话的已读游标
             * @default 0
             */
            last_read_seq: number;
            /** Last Seq */
            last_seq: number;
            /**
             * Muted
             * @default false
             */
            muted: boolean;
            /**
             * My Role
             * @default member
             */
            my_role: string;
            /** Owner Id */
            owner_id?: string | null;
            /**
             * Pinned
             * @default false
             */
            pinned: boolean;
            /** Title */
            title?: string | null;
            /**
             * Type
             * @enum {string}
             */
            type: "direct" | "group" | "bot";
            /**
             * Unread
             * @default 0
             */
            unread: number;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
        };
        /**
         * ConversationUnreadOut
         * @description 单个会话的未读摘要（只返回有未读的会话）。
         */
        ConversationUnreadOut: {
            /**
             * Conversation Id
             * Format: uuid
             */
            conversation_id: string;
            /**
             * Muted
             * @description 是否免打扰（免打扰会话仍计入未读，但不弹通知）
             */
            muted: boolean;
            /**
             * Unread
             * @description 该会话未读条数
             */
            unread: number;
        };
        /**
         * ConversationUpdateRequest
         * @description 会话偏好更新（当前登录用户的成员维度）。
         */
        ConversationUpdateRequest: {
            /**
             * Announcement
             * @description 群公告（存入 conversations.metadata）
             */
            announcement?: string | null;
            /**
             * Avatar Url
             * @description 群头像
             */
            avatar_url?: string | null;
            /**
             * Muted
             * @description 免打扰（true 时服务端不推送）
             */
            muted?: boolean | null;
            /**
             * Pinned
             * @description 置顶
             */
            pinned?: boolean | null;
            /** Title */
            title?: string | null;
        };
        /**
         * FileLinkRequest
         * @description 把文件关联到一条消息（发送成功后回填）。
         */
        FileLinkRequest: {
            /**
             * Message Id
             * Format: uuid
             */
            message_id: string;
        };
        /**
         * FileListOut
         * @description 当前用户的文件列表与配额用量。
         */
        FileListOut: {
            /** Items */
            items: components["schemas"]["FileOut"][];
            /**
             * Quota Bytes
             * @description 配额上限（字节）
             */
            quota_bytes: number;
            /**
             * Total Bytes
             * @description 已占用密文字节数
             */
            total_bytes: number;
        };
        /**
         * FileOut
         * @description 文件元数据（不含密文本体）。
         */
        FileOut: {
            /**
             * Ciphertext Sha256
             * @description 密文 sha256（hex），可用于客户端完整性校验
             */
            ciphertext_sha256: string;
            /** Content Type */
            content_type: string;
            /**
             * Conversation Id
             * @description 所属会话（会话内文件；独立传输为空）
             */
            conversation_id?: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Expires At
             * @description 服务端缓存到期时间（空=不过期）
             */
            expires_at?: string | null;
            /** Filename */
            filename: string;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /**
             * Image Format
             * @description 图片格式（小写扩展名；仅图片文件）
             */
            image_format?: string | null;
            /**
             * Image Height
             * @description 图片高度（像素；仅图片文件）
             */
            image_height?: number | null;
            /**
             * Image Width
             * @description 图片宽度（像素；仅图片文件）
             */
            image_width?: number | null;
            /**
             * Message Id
             * @description 关联消息 ID（发送成功后可回填）
             */
            message_id?: string | null;
            /**
             * Owner Id
             * Format: uuid
             */
            owner_id: string;
            /**
             * Size
             * @description 密文字节数
             */
            size: number;
        };
        /**
         * FileShareOut
         * @description 轮换分享令牌的结果（旧地址立即失效）。
         */
        FileShareOut: {
            /**
             * File Id
             * Format: uuid
             */
            file_id: string;
            /** Share Token */
            share_token: string;
        };
        /**
         * FileUploadOut
         * @description 上传结果：元数据 + 分享令牌 + 是否命中服务端密文缓存。
         */
        FileUploadOut: {
            /**
             * Cached
             * @description 命中密文缓存（同一 sha256 已存在，本次未重复落盘）
             */
            cached: boolean;
            file: components["schemas"]["FileOut"];
            /**
             * Share Token
             * @description 分享能力令牌；服务端只存哈希，丢失后需轮换
             */
            share_token: string;
        };
        /**
         * GroupSummaryOut
         * @description 群聊消息总结结果。
         */
        GroupSummaryOut: {
            /**
             * Action Items
             * @description 行动项
             */
            action_items?: string[];
            /**
             * Key Points
             * @description 关键要点
             */
            key_points?: string[];
            /**
             * Summary
             * @description 一段式总结
             */
            summary: string;
            /** Title */
            title?: string | null;
        };
        /** HTTPValidationError */
        HTTPValidationError: {
            /** Detail */
            detail?: components["schemas"]["ValidationError"][];
        };
        /**
         * LastMessageOut
         * @description 会话列表里的"最后一条消息"摘要。
         *
         *     正文仍是端到端加密信封（客户端自行解密），服务端只做透传。
         */
        LastMessageOut: {
            /** Content */
            content: {
                [key: string]: unknown;
            };
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Kind */
            kind: string;
            /**
             * Sender Avatar Url
             * @description 发送时的头像快照
             */
            sender_avatar_url?: string | null;
            /**
             * Sender Display Name
             * @description 发送时的展示名快照（历史消息可能在迁移前为空）
             * @default
             */
            sender_display_name: string;
            /**
             * Sender Id
             * Format: uuid
             */
            sender_id: string;
            /** Sender Type */
            sender_type: string;
            /** Seq */
            seq: number;
            /** Status */
            status: string;
        };
        /** LoginRequest */
        LoginRequest: {
            /** Password */
            password: string;
            /** Username */
            username: string;
        };
        /**
         * McpProbeOut
         * @description MCP 探测结果。
         */
        McpProbeOut: {
            /** Error */
            error?: string | null;
            /**
             * Latency Ms
             * @default 0
             */
            latency_ms: number;
            /** Ok */
            ok: boolean;
            /** Protocol Version */
            protocol_version?: string | null;
            /** Server Id */
            server_id: string;
            /** Server Name */
            server_name?: string | null;
            /** Server Version */
            server_version?: string | null;
            /** Tools */
            tools?: components["schemas"]["McpToolSummaryOut"][];
            /**
             * Transport
             * @enum {string}
             */
            transport: "streamable_http" | "sse" | "stdio";
        };
        /**
         * McpProbeRequest
         * @description 探测 MCP Server 连通性与工具列表（支持服务端目录 ID 或内联配置）。
         */
        McpProbeRequest: {
            /** @description 内联 MCP Server 配置（客户端本地导入/编辑时探测） */
            server?: components["schemas"]["BotMcpServerSpec"] | null;
            /**
             * Server Id
             * @description 服务端扩展目录中的 MCP Server ID
             */
            server_id?: string | null;
        };
        /**
         * McpToolSummaryOut
         * @description MCP Server 暴露的单个工具摘要。
         */
        McpToolSummaryOut: {
            /**
             * Description
             * @default
             */
            description: string;
            /** Input Schema */
            input_schema?: {
                [key: string]: unknown;
            };
            /**
             * Name
             * @description MCP 原始工具名
             */
            name: string;
            /**
             * Registered Name
             * @description 注册到模型的命名空间工具名
             */
            registered_name: string;
        };
        /** MemberOut */
        MemberOut: {
            /**
             * Joined At
             * Format: date-time
             */
            joined_at: string;
            /** Last Read Seq */
            last_read_seq: number;
            /** Left At */
            left_at?: string | null;
            /**
             * Meta
             * @description 成员元数据（Bot 成员含 name/avatar_url/trigger 快照）
             */
            meta?: {
                [key: string]: unknown;
            } | null;
            /** Muted Until */
            muted_until?: string | null;
            /** Pinned At */
            pinned_at?: string | null;
            /**
             * Principal Id
             * Format: uuid
             */
            principal_id: string;
            /** Principal Type */
            principal_type: string;
            /** Role */
            role: string;
        };
        /**
         * Mention
         * @description 消息中 @ 提及的主体（明文元数据，供服务端 Bot 触发判定；正文仍是密文）。
         *
         *     `kind` 区分「普通提及」与「指令」：二者都是明文元数据、与密文正文无关；
         *     客户端在加密前从明文输入识别（`@` 或 `/`），服务端不解密、不解析正文。
         */
        Mention: {
            /**
             * Kind
             * @default mention
             * @enum {string}
             */
            kind: "mention" | "command";
            /**
             * Principal Id
             * Format: uuid
             */
            principal_id: string;
            /**
             * Principal Type
             * @enum {string}
             */
            principal_type: "user" | "bot";
        };
        /** MessageOut */
        MessageOut: {
            /** Client Msg Id */
            client_msg_id?: string | null;
            /**
             * Content
             * @description 加密信封；撤回后为空对象
             */
            content: {
                [key: string]: unknown;
            };
            /**
             * Conversation Id
             * Format: uuid
             */
            conversation_id: string;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Deleted At */
            deleted_at?: string | null;
            /** Edited At */
            edited_at?: string | null;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Kind */
            kind: string;
            /** Reply To Message Id */
            reply_to_message_id?: string | null;
            /**
             * Sender Avatar Url
             * @description 发送时的头像快照
             */
            sender_avatar_url?: string | null;
            /**
             * Sender Display Name
             * @description 发送时的展示名快照（历史消息可能在迁移前为空）
             * @default
             */
            sender_display_name: string;
            /**
             * Sender Id
             * Format: uuid
             */
            sender_id: string;
            /** Sender Type */
            sender_type: string;
            /** Seq */
            seq: number;
            /** Status */
            status: string;
        };
        /**
         * MessagePageOut
         * @description 历史分页 / 离线补拉结果。
         *
         *     - 传 `before_seq`：更早的消息（倒序取、返回升序）
         *     - 传 `after_seq`：更新的消息（升序，离线补拉用）
         */
        MessagePageOut: {
            /** Has More */
            has_more: boolean;
            /** Items */
            items: components["schemas"]["MessageOut"][];
            /**
             * Latest Seq
             * @description 会话当前最大 seq，客户端据此判断是否落后
             */
            latest_seq: number;
            /**
             * Next Before Seq
             * @description 继续往前翻页时应传的 before_seq
             */
            next_before_seq?: number | null;
        };
        /**
         * MessageSendRequest
         * @description 发送消息（明文在客户端加密，服务端只见信封）。
         */
        MessageSendRequest: {
            /**
             * Client Msg Id
             * @description 客户端幂等 ID；重复发送只入库一次
             */
            client_msg_id?: string | null;
            /** @description 端到端加密信封 */
            content: components["schemas"]["CipherEnvelope"];
            /**
             * Kind
             * @default text
             * @enum {string}
             */
            kind: "text" | "system" | "file" | "image";
            /**
             * Mentions
             * @description @ 提及的主体（Bot 触发判定用）
             */
            mentions?: components["schemas"]["Mention"][];
            /**
             * Reply To Message Id
             * @description 引用回复的消息 ID
             */
            reply_to_message_id?: string | null;
        };
        /**
         * NetworkConnectionOut
         * @description 一条实时连接（WS 或 TCP）。
         */
        NetworkConnectionOut: {
            /**
             * Bytes In
             * @description 入站字节数
             */
            bytes_in?: number | null;
            /**
             * Bytes Out
             * @description 出站字节数
             */
            bytes_out?: number | null;
            /**
             * Connected At
             * Format: date-time
             */
            connected_at: string;
            /** Connection Id */
            connection_id: string;
            /** Display Name */
            display_name?: string | null;
            /** Events In */
            events_in: number;
            /**
             * Events In Per Sec
             * @description 近 10 秒平均入站事件速率
             * @default 0
             */
            events_in_per_sec: number;
            /** Events Out */
            events_out: number;
            /**
             * Events Out Per Sec
             * @description 近 10 秒平均出站事件速率
             * @default 0
             */
            events_out_per_sec: number;
            /**
             * Idle Seconds
             * @description 距上次活动的空闲秒数
             * @default 0
             */
            idle_seconds: number;
            /**
             * Ip Scope
             * @description 对端 IP 网络区域（本机/内网/公网）
             * @default unknown
             * @enum {string}
             */
            ip_scope: "loopback" | "private" | "public" | "unknown";
            /**
             * Last Seen At
             * Format: date-time
             */
            last_seen_at: string;
            /** Peer Ip */
            peer_ip?: string | null;
            /** Peer Port */
            peer_port?: number | null;
            /**
             * Queue Depth
             * @description 发送锁等待队列深度
             * @default 0
             */
            queue_depth: number;
            /**
             * Transport
             * @enum {string}
             */
            transport: "ws" | "tcp";
            /**
             * User Id
             * Format: uuid
             */
            user_id: string;
        };
        /**
         * NetworkHostOut
         * @description 按主机（客户端 IP）聚合的连接状况。
         */
        NetworkHostOut: {
            /**
             * Bytes In
             * @default 0
             */
            bytes_in: number;
            /**
             * Bytes Out
             * @default 0
             */
            bytes_out: number;
            /** Connections */
            connections: number;
            /**
             * Events In Per Sec
             * @default 0
             */
            events_in_per_sec: number;
            /**
             * Events Out Per Sec
             * @default 0
             */
            events_out_per_sec: number;
            /**
             * Ip Scope
             * @description 主机网络区域分类
             * @default unknown
             * @enum {string}
             */
            ip_scope: "loopback" | "private" | "public" | "unknown";
            /**
             * Last Seen At
             * Format: date-time
             */
            last_seen_at: string;
            /** Peer Ip */
            peer_ip: string;
            /** Transports */
            transports: ("ws" | "tcp")[];
            /** Users */
            users: string[];
        };
        /**
         * NetworkOverviewOut
         * @description 网络拓扑快照：服务器节点 + 主机聚合 + 连接明细。
         */
        NetworkOverviewOut: {
            /**
             * Active Connections
             * @description 30 秒内有活动的连接数
             * @default 0
             */
            active_connections: number;
            /** Connections */
            connections: components["schemas"]["NetworkConnectionOut"][];
            /**
             * Events In Per Sec
             * @default 0
             */
            events_in_per_sec: number;
            /**
             * Events Out Per Sec
             * @default 0
             */
            events_out_per_sec: number;
            /**
             * Generated At
             * Format: date-time
             */
            generated_at: string;
            /** Hosts */
            hosts: components["schemas"]["NetworkHostOut"][];
            /**
             * Idle Connections
             * @description 超过 30 秒未活动的空闲连接数
             * @default 0
             */
            idle_connections: number;
            server: components["schemas"]["NetworkServerOut"];
            /** Tcp Connections */
            tcp_connections: number;
            /**
             * Total Bytes In
             * @default 0
             */
            total_bytes_in: number;
            /**
             * Total Bytes Out
             * @default 0
             */
            total_bytes_out: number;
            /** Total Connections */
            total_connections: number;
            /** Total Hosts */
            total_hosts: number;
            /** Total Users */
            total_users: number;
            /**
             * Viewer Scope
             * @description 视角范围：global（管理员全站）/ self（普通用户隐私隔离）
             * @default global
             * @enum {string}
             */
            viewer_scope: "global" | "self";
            /** Ws Connections */
            ws_connections: number;
        };
        /**
         * NetworkServerOut
         * @description 服务端节点信息（HTTP + TCP 监听与运行时长）。
         */
        NetworkServerOut: {
            /** Environment */
            environment: string;
            /**
             * Http Port
             * @description HTTP API 端口（未知时为空）
             */
            http_port?: number | null;
            /** Name */
            name: string;
            /**
             * Started At
             * Format: date-time
             */
            started_at: string;
            /** Tcp Enabled */
            tcp_enabled: boolean;
            /** Tcp Host */
            tcp_host: string;
            /** Tcp Port */
            tcp_port: number;
            /**
             * Tcp Tls
             * @description TCP 是否由 TLS 终结层（sidecar/Caddy）对外提供
             * @default false
             */
            tcp_tls: boolean;
            /** Uptime Seconds */
            uptime_seconds: number;
            /** Version */
            version: string;
        };
        /**
         * NotificationSummaryOut
         * @description 未读聚合：桌面端冷启动 / 重连后用它对齐角标与通知。
         */
        NotificationSummaryOut: {
            /**
             * Conversations
             * @description 有未读的会话，按未读数降序
             */
            conversations?: components["schemas"]["ConversationUnreadOut"][];
            /**
             * Muted Unread
             * @description 其中来自免打扰会话的未读数
             */
            muted_unread: number;
            /**
             * Server Time
             * Format: date-time
             * @description 服务端时间，客户端据此校正本地时钟
             */
            server_time: string;
            /**
             * Total Unread
             * @description 所有会话未读总数（不含免打扰过滤）
             */
            total_unread: number;
        };
        /**
         * PeerPresenceListOut
         * @description 当前用户建立过通讯的联系人在线状态列表。
         */
        PeerPresenceListOut: {
            /** Items */
            items: components["schemas"]["PeerPresenceOut"][];
            /** Online Count */
            online_count: number;
            /** Total Count */
            total_count: number;
        };
        /**
         * PeerPresenceOut
         * @description 与当前用户建立过通讯的联系人在线状态（仅含公开字段与在线状态）。
         */
        PeerPresenceOut: {
            /** Avatar Url */
            avatar_url?: string | null;
            /**
             * Direct Conversation Id
             * @description 若双方已建立单聊，返回该单聊会话 ID 以便一键跳转
             */
            direct_conversation_id?: string | null;
            /** Display Name */
            display_name: string;
            /**
             * Last Seen At
             * @description 最近一次在线时间（离线时可展示「最后在线」）
             */
            last_seen_at?: string | null;
            /** Online */
            online: boolean;
            /**
             * User Id
             * Format: uuid
             */
            user_id: string;
            /** Username */
            username: string;
        };
        /**
         * PresenceListOut
         * @description 一组用户的在线状态（会话成员列表用）。
         */
        PresenceListOut: {
            /** Items */
            items: components["schemas"]["PresenceOut"][];
        };
        /**
         * PresenceOut
         * @description 单个用户的在线状态。
         */
        PresenceOut: {
            /**
             * Last Seen At
             * @description 最近一次在线时间（离线时可展示「最后在线」）
             */
            last_seen_at?: string | null;
            /** Online */
            online: boolean;
            /**
             * User Id
             * Format: uuid
             */
            user_id: string;
        };
        /**
         * PublicKeyOut
         * @description 公开密钥查询结果。
         */
        PublicKeyOut: {
            /** Algorithm */
            algorithm: string;
            /** Public Key */
            public_key: string;
            /**
             * User Id
             * Format: uuid
             */
            user_id: string;
        };
        /** ReadStateOut */
        ReadStateOut: {
            /**
             * Conversation Id
             * Format: uuid
             */
            conversation_id: string;
            /** Last Read Seq */
            last_read_seq: number;
            /** Unread */
            unread: number;
        };
        /** RefreshRequest */
        RefreshRequest: {
            /** Refresh Token */
            refresh_token: string;
        };
        /** RegisterRequest */
        RegisterRequest: {
            /** Display Name */
            display_name?: string | null;
            /** Password */
            password: string;
            /**
             * Username
             * @description 登录名：3-32 位小写字母/数字/下划线
             */
            username: string;
        };
        /** StickerCreateRequest */
        StickerCreateRequest: {
            /**
             * Source File Id
             * Format: uuid
             * @description 源图片文件 ID（当前用户可访问的图片）
             */
            source_file_id: string;
            /**
             * Source Message Id
             * @description 可选：来源消息 ID
             */
            source_message_id?: string | null;
        };
        /** StickerListOut */
        StickerListOut: {
            /** Items */
            items: components["schemas"]["StickerOut"][];
            /** Limit */
            limit: number;
            /** Total */
            total: number;
        };
        /** StickerOut */
        StickerOut: {
            /**
             * Account Id
             * Format: uuid
             */
            account_id: string;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * File Id
             * @description 当前账号的表情包密文文件 ID
             */
            file_id: string | null;
            /** Format */
            format: string | null;
            /** Height */
            height: number | null;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Size */
            size: number;
            /** Source File Id */
            source_file_id: string | null;
            /** Source Message Id */
            source_message_id: string | null;
            /** Width */
            width: number | null;
        };
        /**
         * SyncAfterOut
         * @description `GET /sync/after`：游标之后的增量数据。
         *
         *     - `full_resync_required=True`：游标过期/无效或数据量过大，客户端应重新调用 `/sync/state`；
         *     - `has_more=True`：单次上限截断，客户端用返回的 `cursor` 继续循环拉取；
         *     - 重复回传同一游标会返回相同内容，客户端按 `(conversation_id, seq)` 去重即可。
         */
        SyncAfterOut: {
            /**
             * Conversations
             * @description 有变更（新会话/新消息/元数据变化）的会话摘要
             */
            conversations?: components["schemas"]["ConversationOut"][];
            /**
             * Cursor
             * @description 下一次 /sync/after 应回传的新游标
             */
            cursor: string;
            /**
             * Full Resync Required
             * @default false
             */
            full_resync_required: boolean;
            /**
             * Has More
             * @default false
             */
            has_more: boolean;
            /**
             * Messages
             * @description 按会话分组的增量消息
             */
            messages?: components["schemas"]["SyncConversationBatch"][];
            /**
             * Server Time
             * Format: date-time
             */
            server_time: string;
        };
        /**
         * SyncConversationBatch
         * @description 一个会话的增量消息页。
         */
        SyncConversationBatch: {
            /**
             * Conversation Id
             * Format: uuid
             */
            conversation_id: string;
            /**
             * Has More
             * @description 该会话是否还有更早未拉取的消息
             * @default false
             */
            has_more: boolean;
            /**
             * Items
             * @description 按 seq 升序的新消息
             */
            items?: components["schemas"]["MessageOut"][];
            /**
             * Latest Seq
             * @description 会话当前最大 seq，客户端据此判断是否落后
             */
            latest_seq: number;
        };
        /**
         * SyncStateOut
         * @description `GET /sync/state`：同步基线（会话列表 + 各会话 seq/未读 + 不透明游标）。
         */
        SyncStateOut: {
            /** Conversations */
            conversations: components["schemas"]["ConversationOut"][];
            /**
             * Cursor
             * @description 不透明同步游标，原样回传给 /sync/after
             */
            cursor: string;
            /**
             * Server Time
             * Format: date-time
             * @description 服务端时间（用于客户端时钟校正）
             */
            server_time: string;
            /**
             * Total
             * @description 当前用户可见的会话总数
             */
            total: number;
        };
        /**
         * TodoExtractionOut
         * @description 待办事项提取结果。
         */
        TodoExtractionOut: {
            /** Todos */
            todos?: components["schemas"]["TodoItem"][];
        };
        /**
         * TodoItem
         * @description 单个待办事项。
         */
        TodoItem: {
            /**
             * Assignee
             * @description 负责人
             */
            assignee?: string | null;
            /**
             * Content
             * @description 待办内容
             */
            content: string;
            /**
             * Due
             * @description 截止时间（自然语言）
             */
            due?: string | null;
            /** Priority */
            priority?: ("low" | "medium" | "high") | null;
        };
        /** TokenPair */
        TokenPair: {
            /** Access Token */
            access_token: string;
            /**
             * Expires In
             * @description access token 有效期（秒）
             */
            expires_in: number;
            /** Refresh Token */
            refresh_token: string;
            /**
             * Token Type
             * @default bearer
             */
            token_type: string;
        };
        /** UpdateProfileRequest */
        UpdateProfileRequest: {
            /** Avatar Url */
            avatar_url?: string | null;
            /** Bio */
            bio?: string | null;
            /** Display Name */
            display_name?: string | null;
        };
        /**
         * UpdatePublicKeyRequest
         * @description 上报当前设备公钥（用于别人给你发加密消息）。私钥绝不提交到服务端。
         *
         *     多算法场景（ML-KEM + PolarLAC 等）把公钥包序列化成 JSON 字符串提交，
         *     `algorithm` 可填 `MULTI`；服务端只存储与分发，不解析算法细节。
         */
        UpdatePublicKeyRequest: {
            /**
             * Algorithm
             * @description 如 P-256 / ML-KEM-768 / MULTI
             */
            algorithm: string;
            /**
             * Public Key
             * @description base64 公钥或 JSON 公钥包
             */
            public_key: string;
        };
        /** UsageRecordListOut */
        UsageRecordListOut: {
            /** Items */
            items: components["schemas"]["UsageRecordOut"][];
            /**
             * Total
             * @description 当前用户符合条件的记录总数（分页用）
             */
            total: number;
        };
        /**
         * UsageRecordOut
         * @description 一次 token 计量记录（不含任何消息正文）。
         */
        UsageRecordOut: {
            /** Bot Id */
            bot_id?: string | null;
            /** Completion Tokens */
            completion_tokens: number;
            /** Conversation Id */
            conversation_id?: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Model */
            model: string;
            /** Prompt Tokens */
            prompt_tokens: number;
            /** Provider */
            provider: string;
            /** Run Id */
            run_id?: string | null;
            /** Total Tokens */
            total_tokens: number;
            /**
             * User Id
             * Format: uuid
             */
            user_id: string;
        };
        /**
         * UsageSummaryOut
         * @description 当前计费周期（自然月，UTC）的用量与配额。
         */
        UsageSummaryOut: {
            /**
             * By Bot
             * @description 按 Bot 维度汇总，降序
             */
            by_bot?: components["schemas"]["BotUsageOut"][];
            /**
             * Period End
             * Format: date-time
             * @description 计费周期终点（下月 1 日 00:00 UTC）
             */
            period_end: string;
            /**
             * Period Start
             * Format: date-time
             * @description 计费周期起点（UTC 自然月）
             */
            period_start: string;
            /**
             * Quota Tokens
             * @description 当期配额（token）
             */
            quota_tokens: number;
            /**
             * Remaining Tokens
             * @description 剩余额度（不会为负）
             */
            remaining_tokens: number;
            /**
             * Used Tokens
             * @description 当期已用（token）
             */
            used_tokens: number;
        };
        /**
         * UserBatchRequest
         * @description 批量拉取用户公开资料（UI 渲染会话成员/消息发送者用）。
         */
        UserBatchRequest: {
            /** User Ids */
            user_ids: string[];
        };
        /**
         * UserOut
         * @description 当前登录用户 / 成员详情（不包含敏感字段）。
         */
        UserOut: {
            /** Avatar Url */
            avatar_url?: string | null;
            /** Bio */
            bio?: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Display Name */
            display_name: string;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /**
             * Is Superuser
             * @default false
             */
            is_superuser: boolean;
            /** Status */
            status: string;
            /** Username */
            username: string;
        };
        /**
         * UserPublic
         * @description 其他用户可见的公开信息（会话参与者、搜索/批量资料）。
         */
        UserPublic: {
            /** Avatar Url */
            avatar_url?: string | null;
            /** Bio */
            bio?: string | null;
            /** Display Name */
            display_name: string;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Username */
            username: string;
        };
        /** ValidationError */
        ValidationError: {
            /** Context */
            ctx?: Record<string, never>;
            /** Input */
            input?: unknown;
            /** Location */
            loc: (string | number)[];
            /** Message */
            msg: string;
            /** Error Type */
            type: string;
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    admin_bots_api_v1_admin_bots_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BotListOut"];
                };
            };
        };
    };
    admin_presence_api_v1_admin_presence_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminPresenceOut"];
                };
            };
        };
    };
    admin_users_api_v1_admin_users_get: {
        parameters: {
            query?: {
                /** @description 用户名/昵称模糊搜索 */
                q?: string | null;
                /** @description true=仅在线，false=仅离线 */
                online?: boolean | null;
                limit?: number;
                offset?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminUserListOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    start_bot_run_api_v1_ai_bots_runs_post: {
        parameters: {
            query?: never;
            header?: {
                /** @description Bot 内部令牌；由服务端配置 AI_BOT_INTERNAL_TOKEN 下发 */
                "X-Bot-Internal-Token"?: string | null;
                /** @description 本次请求使用的 AI API Key；不会写入日志 */
                "X-AI-API-Key"?: string | null;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["BotRunCreateRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIRunOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    chat_api_v1_ai_chat_post: {
        parameters: {
            query?: never;
            header?: {
                /** @description 本次请求使用的 AI API Key；不会写入日志 */
                "X-AI-API-Key"?: string | null;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIChatRequest"];
            };
        };
        responses: {
            /** @description 非流式返回 JSON；stream=true 时返回 text/event-stream */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIChatOut"];
                    /** @example data: {"type":"delta","content":"你好"}\n\n */
                    "text/event-stream": string;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_ai_config_api_v1_ai_config_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIConfigOut"];
                };
            };
        };
    };
    summarize_conversation_api_v1_ai_features_summary_post: {
        parameters: {
            query?: never;
            header?: {
                /** @description 本次请求使用的 AI API Key；不会写入日志 */
                "X-AI-API-Key"?: string | null;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIFeatureRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GroupSummaryOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    extract_todos_api_v1_ai_features_todos_post: {
        parameters: {
            query?: never;
            header?: {
                /** @description 本次请求使用的 AI API Key；不会写入日志 */
                "X-AI-API-Key"?: string | null;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIFeatureRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TodoExtractionOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_ai_run_api_v1_ai_runs__run_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description AI 运行 ID */
                run_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIRunOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    cancel_ai_run_api_v1_ai_runs__run_id__cancel_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description AI 运行 ID */
                run_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIRunOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    finalize_ai_run_api_v1_ai_runs__run_id__finalize_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description AI 运行 ID */
                run_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIRunFinalizeRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIRunOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    retry_ai_run_api_v1_ai_runs__run_id__retry_post: {
        parameters: {
            query?: never;
            header?: {
                /** @description 本次请求使用的 AI API Key；不会写入日志 */
                "X-AI-API-Key"?: string | null;
            };
            path: {
                /** @description AI 运行 ID */
                run_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIRunOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_ai_tools_api_v1_ai_tools_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AITool"][];
                };
            };
        };
    };
    login_api_v1_auth_login_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["LoginRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AuthResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    logout_api_v1_auth_logout_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    refresh_api_v1_auth_refresh_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RefreshRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TokenPair"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    register_api_v1_auth_register_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RegisterRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AuthResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_bots_api_v1_bots_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BotListOut"];
                };
            };
        };
    };
    create_bot_api_v1_bots_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["BotCreateRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BotOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_extensions_catalog_api_v1_bots_extensions_catalog_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BotExtensionCatalogOut"];
                };
            };
        };
    };
    probe_mcp_api_v1_bots_extensions_mcp_probe_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["McpProbeRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["McpProbeOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    reload_extensions_catalog_api_v1_bots_extensions_reload_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BotExtensionCatalogOut"];
                };
            };
        };
    };
    get_bot_api_v1_bots__bot_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Bot ID */
                bot_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BotOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    delete_bot_api_v1_bots__bot_id__delete: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Bot ID */
                bot_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    update_bot_api_v1_bots__bot_id__patch: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Bot ID */
                bot_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["BotUpdateRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BotOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_public_key_api_v1_bots__bot_id__public_key_get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Bot ID */
                bot_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BotPublicKeyOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    rotate_key_api_v1_bots__bot_id__rotate_key_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Bot ID */
                bot_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BotPublicKeyOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_conversations_api_v1_conversations_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationListOut"];
                };
            };
        };
    };
    create_conversation_api_v1_conversations_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConversationCreateRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_conversation_api_v1_conversations__conversation_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 会话 ID */
                conversation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    update_conversation_api_v1_conversations__conversation_id__patch: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 会话 ID */
                conversation_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConversationUpdateRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_ai_runs_api_v1_conversations__conversation_id__ai_runs_get: {
        parameters: {
            query?: {
                limit?: number;
            };
            header?: never;
            path: {
                /** @description 会话 ID */
                conversation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIRunListOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    start_ai_run_api_v1_conversations__conversation_id__ai_runs_post: {
        parameters: {
            query?: never;
            header?: {
                /** @description 本次请求使用的 AI API Key；不会写入日志 */
                "X-AI-API-Key"?: string | null;
            };
            path: {
                /** @description 会话 ID */
                conversation_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIRunCreateRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIRunOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    bind_bot_api_v1_conversations__conversation_id__bots__bot_id__post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 会话 ID */
                conversation_id: string;
                /** @description Bot ID */
                bot_id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["BotBindRequest"] | null;
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BotOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    unbind_bot_api_v1_conversations__conversation_id__bots__bot_id__delete: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 会话 ID */
                conversation_id: string;
                /** @description Bot ID */
                bot_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_members_api_v1_conversations__conversation_id__members_get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 会话 ID */
                conversation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MemberOut"][];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    add_members_api_v1_conversations__conversation_id__members_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 会话 ID */
                conversation_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConversationMemberAddRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    remove_member_api_v1_conversations__conversation_id__members__member_id__delete: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 会话 ID */
                conversation_id: string;
                /** @description 被移除的用户 ID */
                member_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    update_member_role_api_v1_conversations__conversation_id__members__member_id__patch: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 会话 ID */
                conversation_id: string;
                /** @description 目标成员的用户 ID */
                member_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConversationMemberUpdateRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MemberOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_messages_api_v1_conversations__conversation_id__messages_get: {
        parameters: {
            query?: {
                /** @description 取更早的消息（不含） */
                before_seq?: number | null;
                /** @description 取更新的消息（离线补拉） */
                after_seq?: number | null;
                limit?: number;
            };
            header?: never;
            path: {
                /** @description 会话 ID */
                conversation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MessagePageOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    send_message_api_v1_conversations__conversation_id__messages_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 会话 ID */
                conversation_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MessageSendRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MessageOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_conversation_presence_api_v1_conversations__conversation_id__presence_get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 会话 ID */
                conversation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PresenceListOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    mark_read_api_v1_conversations__conversation_id__read_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 会话 ID */
                conversation_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["Body_mark_read_api_v1_conversations__conversation_id__read_post"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReadStateOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_files_api_v1_files_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FileListOut"];
                };
            };
        };
    };
    upload_file_api_v1_files_post: {
        parameters: {
            query: {
                /** @description 原始文件名（元数据） */
                filename: string;
                /** @description 密文 sha256（hex） */
                sha256: string;
                /** @description 原始 MIME（元数据，可空） */
                content_type?: string | null;
                /** @description 所属会话（会话内文件必填；独立传输不传） */
                conversation_id?: string | null;
                /** @description 图片宽度（像素） */
                image_width?: number | null;
                /** @description 图片高度（像素） */
                image_height?: number | null;
                /** @description 图片格式（小写扩展名） */
                image_format?: string | null;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/octet-stream": string;
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FileUploadOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    download_file_api_v1_files__file_id__get: {
        parameters: {
            query?: {
                /** @description 分享令牌 */
                share?: string | null;
            };
            header?: never;
            path: {
                /** @description 文件 ID */
                file_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 文件密文（客户端自行解密） */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/octet-stream": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    delete_file_api_v1_files__file_id__delete: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 文件 ID */
                file_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    link_file_api_v1_files__file_id__link_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 文件 ID */
                file_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["FileLinkRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FileOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_file_meta_api_v1_files__file_id__meta_get: {
        parameters: {
            query?: {
                /** @description 分享令牌 */
                share?: string | null;
            };
            header?: never;
            path: {
                /** @description 文件 ID */
                file_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FileOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    rotate_share_api_v1_files__file_id__share_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 文件 ID */
                file_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FileShareOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_me_api_v1_me_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UserOut"];
                };
            };
        };
    };
    update_me_api_v1_me_patch: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateProfileRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UserOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    update_public_key_api_v1_me_public_key_put: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdatePublicKeyRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PublicKeyOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    recall_message_api_v1_messages__message_id__recall_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 消息 ID */
                message_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MessageOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    network_overview_api_v1_network_overview_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NetworkOverviewOut"];
                };
            };
        };
    };
    get_summary_api_v1_notifications_summary_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotificationSummaryOut"];
                };
            };
        };
    };
    list_peer_presences_api_v1_presence_peers_get: {
        parameters: {
            query?: {
                /** @description 仅返回当前在线的联系人 */
                online_only?: boolean;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PeerPresenceListOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_stickers_api_v1_stickers_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StickerListOut"];
                };
            };
        };
    };
    create_sticker_api_v1_stickers_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["StickerCreateRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StickerOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    delete_sticker_api_v1_stickers__sticker_id__delete: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 表情包 ID */
                sticker_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    sync_after_api_v1_sync_after_get: {
        parameters: {
            query: {
                /** @description 不透明同步游标：由 /sync/state 或上一次 /sync/after 返回 */
                cursor: string;
                /** @description 每个会话最多补拉的消息数（默认取服务端配置） */
                limit?: number | null;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SyncAfterOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    sync_state_api_v1_sync_state_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SyncStateOut"];
                };
            };
        };
    };
    list_records_api_v1_usage_records_get: {
        parameters: {
            query?: {
                /** @description 按 Bot 过滤 */
                bot_id?: string | null;
                /** @description 按会话过滤 */
                conversation_id?: string | null;
                limit?: number;
                offset?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UsageRecordListOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_summary_api_v1_usage_summary_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UsageSummaryOut"];
                };
            };
        };
    };
    batch_users_api_v1_users_batch_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UserBatchRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UserPublic"][];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    search_users_api_v1_users_search_get: {
        parameters: {
            query: {
                /** @description 用户名或昵称关键字 */
                q: string;
                /** @description 返回数量上限 */
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UserPublic"][];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_user_api_v1_users__user_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 目标用户 ID */
                user_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UserPublic"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_user_presence_api_v1_users__user_id__presence_get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 目标用户 ID */
                user_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PresenceOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_public_key_api_v1_users__user_id__public_key_get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 目标用户 ID */
                user_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PublicKeyOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    healthz_healthz_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
        };
    };
    readiness_healthz_ready_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
        };
    };
}
