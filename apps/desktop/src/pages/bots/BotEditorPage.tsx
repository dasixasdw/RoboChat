import type {
  BotCreateRequest,
  BotExtensionCatalogOut,
  BotOut,
  BotUpdateRequest,
  McpProbeOut,
  McpProbeRequest,
} from '@robochat/api-client';
import { Button } from '@robochat/ui';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { apiClient } from '../../features/auth/api';
import { processLocalAvatarFile } from '../../features/bots/avatarImage';
import {
  emptyBotExtensions,
  mergeBotParams,
  splitBotParams,
  type BotExtensionsConfig,
} from '../../features/bots/localExtensions';
import { BotExtensionsPanel } from './BotExtensionsPanel';

export interface BotEditorPageProps {
  /** 测试注入 */
  getBot?: (botId: string) => Promise<BotOut>;
  createBot?: (payload: BotCreateRequest) => Promise<BotOut>;
  updateBot?: (botId: string, payload: BotUpdateRequest) => Promise<BotOut>;
  getExtensionCatalog?: () => Promise<BotExtensionCatalogOut>;
  reloadExtensionCatalog?: () => Promise<BotExtensionCatalogOut>;
  probeMcp?: (payload: McpProbeRequest) => Promise<McpProbeOut>;
}

type LoadStatus = 'loading' | 'ready' | 'error';

function optionalText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * Bot 创建 / 编辑页（M2-UI-1 + Plugins / Skills / MCP 本地装载）。
 *
 * 创建走 `/bots/new`，编辑走 `/bots/:botId/edit`（`useParams().botId` 区分）。
 * 创建时显式传入 `enabled`（契约要求必填，默认 true）。
 */
export function BotEditorPage({
  getBot,
  createBot,
  updateBot,
  getExtensionCatalog,
  reloadExtensionCatalog,
  probeMcp,
}: BotEditorPageProps = {}) {
  const navigate = useNavigate();
  const { botId } = useParams();
  const isEdit = botId !== undefined && botId.length > 0;
  const doGet = useMemo(() => getBot ?? ((id: string) => apiClient.getBot(id)), [getBot]);
  const doCreate = createBot ?? ((payload: BotCreateRequest) => apiClient.createBot(payload));
  const doUpdate =
    updateBot ?? ((id: string, payload: BotUpdateRequest) => apiClient.updateBot(id, payload));
  const doGetCatalog = useMemo(
    () => getExtensionCatalog ?? (() => apiClient.getBotExtensionCatalog()),
    [getExtensionCatalog],
  );
  const doReloadCatalog = useMemo(
    () => reloadExtensionCatalog ?? (() => apiClient.reloadBotExtensionCatalog()),
    [reloadExtensionCatalog],
  );
  const doProbeMcp = useMemo(
    () => probeMcp ?? ((payload: McpProbeRequest) => apiClient.probeBotMcp(payload)),
    [probeMcp],
  );

  const [status, setStatus] = useState<LoadStatus>(isEdit ? 'loading' : 'ready');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const avatarFileInputRef = useRef<HTMLInputElement | null>(null);
  const [provider, setProvider] = useState('');
  const [model, setModel] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [paramsText, setParamsText] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [tools, setTools] = useState<string[]>([]);
  const [extensions, setExtensions] = useState<BotExtensionsConfig>(emptyBotExtensions);

  const [catalog, setCatalog] = useState<BotExtensionCatalogOut | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const loadCatalog = useCallback(
    async (reload: boolean) => {
      setCatalogLoading(true);
      setCatalogError(null);
      try {
        const out = reload ? await doReloadCatalog() : await doGetCatalog();
        setCatalog(out);
      } catch (cause) {
        setCatalogError(cause instanceof Error ? cause.message : '加载扩展目录失败');
      } finally {
        setCatalogLoading(false);
      }
    },
    [doGetCatalog, doReloadCatalog],
  );

  useEffect(() => {
    void loadCatalog(false);
  }, [loadCatalog]);

  useEffect(() => {
    if (!isEdit) return;
    let cancelled = false;
    doGet(botId)
      .then((bot) => {
        if (cancelled) return;
        const { samplingParams, extensions: parsedExt } = splitBotParams(bot.params);
        setName(bot.name);
        setAvatarUrl(bot.avatar_url ?? '');
        setProvider(bot.provider ?? '');
        setModel(bot.model ?? '');
        setSystemPrompt(bot.system_prompt ?? '');
        setParamsText(
          Object.keys(samplingParams).length > 0 ? JSON.stringify(samplingParams, null, 2) : '',
        );
        setEnabled(bot.enabled);
        setTools(Array.isArray(bot.tools) ? bot.tools : []);
        setExtensions(parsedExt);
        setStatus('ready');
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setStatus('error');
        setLoadError(cause instanceof Error ? cause.message : '加载 Bot 失败');
      });
    return () => {
      cancelled = true;
    };
  }, [isEdit, botId, doGet]);

  async function handleSubmit() {
    const trimmedName = name.trim();
    if (trimmedName.length === 0) {
      setSubmitError('请填写名称');
      return;
    }

    let samplingParams: Record<string, unknown> | undefined;
    const paramsRaw = paramsText.trim();
    if (paramsRaw.length > 0) {
      try {
        const parsed: unknown = JSON.parse(paramsRaw);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          setSubmitError('采样参数需为 JSON 对象');
          return;
        }
        samplingParams = parsed as Record<string, unknown>;
      } catch {
        setSubmitError('采样参数 JSON 格式错误');
        return;
      }
    }

    const mergedParams = mergeBotParams(samplingParams, extensions);

    setSaving(true);
    setSubmitError(null);
    try {
      if (isEdit) {
        if (botId === undefined) return;
        await doUpdate(botId, {
          name: trimmedName,
          avatar_url: optionalText(avatarUrl),
          provider: optionalText(provider),
          model: optionalText(model),
          system_prompt: optionalText(systemPrompt),
          params: mergedParams ?? {},
          tools,
          enabled,
        });
      } else {
        await doCreate({
          name: trimmedName,
          avatar_url: optionalText(avatarUrl),
          provider: optionalText(provider),
          model: optionalText(model),
          system_prompt: optionalText(systemPrompt),
          params: mergedParams,
          tools: tools.length > 0 ? tools : undefined,
          enabled,
        });
      }
      navigate('/bots');
    } catch (cause) {
      setSubmitError(cause instanceof Error ? cause.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  function handleText(setter: (value: string) => void) {
    return (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setter(event.target.value);
  }

  async function handleAvatarFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      const dataUrl = await processLocalAvatarFile(file);
      setAvatarUrl(dataUrl);
    } catch (cause) {
      setAvatarError(cause instanceof Error ? cause.message : '读取头像失败');
    } finally {
      setAvatarBusy(false);
    }
  }

  const heading = isEdit ? '编辑 Bot' : '新建 Bot';

  if (status === 'loading') {
    return (
      <div className="flex h-full items-center justify-center app-background px-6">
        <p className="text-xs text-slate-500">加载中…</p>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="flex h-full items-center justify-center app-background px-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-center shadow-2xl backdrop-blur">
          <p className="text-sm text-red-400">{loadError ?? '加载 Bot 失败'}</p>
          <Link to="/bots" className="mt-4 inline-block text-xs text-indigo-300 transition hover:text-indigo-200">
            返回 Bot 管理
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto app-background px-6 py-8">
      <div className="mx-auto w-full max-w-3xl rounded-2xl border border-slate-800 bg-slate-900/75 p-6 shadow-2xl backdrop-blur">
        <header className="mb-6 flex items-center justify-between">
          <h1 className="text-lg font-semibold text-slate-100">{heading}</h1>
          <Link to="/bots" className="text-xs text-indigo-300 transition hover:text-indigo-200">
            返回 Bot 管理
          </Link>
        </header>

        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSubmit();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-[auto_1fr] sm:items-start">
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => avatarFileInputRef.current?.click()}
                disabled={avatarBusy}
                title="点击选择本地图片作为头像"
                className="group relative grid size-16 place-items-center overflow-hidden rounded-2xl border border-slate-700 bg-slate-950/70 transition hover:border-cyan-400/60"
              >
                {avatarUrl.trim().length > 0 ? (
                  <img
                    src={avatarUrl}
                    alt={name || 'Bot 头像预览'}
                    data-testid="bot-avatar-preview"
                    className="size-full object-cover"
                  />
                ) : (
                  <span className="font-mono text-lg font-semibold text-cyan-200">
                    {(name.trim().charAt(0) || 'B').toUpperCase()}
                  </span>
                )}
                <span className="absolute inset-x-0 bottom-0 bg-slate-950/75 py-0.5 text-[10px] text-slate-200 opacity-0 transition group-hover:opacity-100">
                  更换
                </span>
              </button>
              <input
                ref={avatarFileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                data-testid="bot-avatar-file-input"
                onChange={(event) => void handleAvatarFileChange(event)}
              />
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={avatarBusy}
                  onClick={() => avatarFileInputRef.current?.click()}
                  className="rounded-md border border-slate-700 bg-slate-900/70 px-2 py-0.5 text-[11px] text-cyan-300 transition hover:border-cyan-400/60 disabled:opacity-50"
                >
                  {avatarBusy ? '处理中…' : '选择本地图片'}
                </button>
                {avatarUrl.trim().length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setAvatarUrl('');
                      setAvatarError(null);
                    }}
                    className="rounded-md border border-slate-800 px-1.5 py-0.5 text-[11px] text-slate-400 transition hover:text-red-300"
                  >
                    清除
                  </button>
                ) : null}
              </div>
              {avatarError ? (
                <p data-testid="bot-avatar-error" className="max-w-36 text-center text-[10px] text-red-400">
                  {avatarError}
                </p>
              ) : null}
            </div>

            <div className="space-y-3">
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium text-slate-400">名称</span>
                <input
                  value={name}
                  onChange={handleText(setName)}
                  placeholder="Bot 展示名"
                  aria-label="名称"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-400"
                />
              </label>

              <label className="block">
                <span className="mb-1.5 block text-xs font-medium text-slate-400">
                  头像 URL（可选；也可直接点击左侧「选择本地图片」）
                </span>
                <input
                  value={avatarUrl.startsWith('data:image/') ? '' : avatarUrl}
                  onChange={(event) => {
                    setAvatarError(null);
                    setAvatarUrl(event.target.value);
                  }}
                  placeholder={
                    avatarUrl.startsWith('data:image/')
                      ? '已选择本地图片（输入 https:// 可替换为外链）'
                      : 'https://…'
                  }
                  aria-label="头像 URL"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-400"
                />
              </label>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-slate-400">Provider</span>
              <input
                value={provider}
                onChange={handleText(setProvider)}
                placeholder="deepseek / openai"
                aria-label="Provider"
                className="w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-400"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-slate-400">模型</span>
              <input
                value={model}
                onChange={handleText(setModel)}
                placeholder="deepseek-chat"
                aria-label="模型"
                className="w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-400"
              />
            </label>
          </div>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-400">System Prompt</span>
            <textarea
              value={systemPrompt}
              onChange={handleText(setSystemPrompt)}
              placeholder="给 Bot 的系统提示词"
              aria-label="System Prompt"
              rows={3}
              className="w-full resize-y rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-400"
            />
          </label>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-400">
              采样参数（JSON，如 {'{"temperature": 0.7}'}）
            </span>
            <textarea
              value={paramsText}
              onChange={handleText(setParamsText)}
              placeholder='{"temperature": 0.7}'
              aria-label="采样参数"
              rows={2}
              className="w-full resize-y rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 font-mono text-xs text-slate-100 outline-none transition focus:border-indigo-400"
            />
          </label>

          <BotExtensionsPanel
            extensions={extensions}
            onChangeExtensions={setExtensions}
            selectedTools={tools}
            onChangeTools={setTools}
            catalog={catalog}
            catalogLoading={catalogLoading}
            catalogError={catalogError}
            onReloadCatalog={() => loadCatalog(true)}
            onProbeMcp={doProbeMcp}
          />

          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
              aria-label="启用"
              className="size-4 rounded border-slate-700 bg-slate-950/60 accent-indigo-500"
            />
            <span className="text-sm text-slate-300">启用 Bot</span>
          </label>

          {submitError !== null ? (
            <p data-testid="bot-editor-error" className="text-xs text-red-400">
              {submitError}
            </p>
          ) : null}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="ghost"
              onClick={() => navigate('/bots')}
              disabled={saving}
            >
              取消
            </Button>
            <Button type="submit" variant="primary" loading={saving}>
              保存
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
