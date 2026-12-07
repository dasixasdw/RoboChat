import type { AIChatRequest, AIConfigOut } from '@robochat/api-client';
import { Button } from '@robochat/ui';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';

import { apiClient } from '../../features/auth/api';
import {
  clearAIConfig,
  loadAIConfig,
  saveAIConfig,
  type AIClientConfig,
} from '../../features/ai/config';
import { consumeAIEventStream } from '../../features/ai/sse';

const SYSTEM_PROMPT = '你是 RoboChat 内置的 AI 助手。回答要准确、简洁，使用用户当前使用的语言。';

type ChatRole = 'user' | 'assistant';

interface AssistantMessage {
  id: string;
  role: ChatRole;
  content: string;
}

let nextMessageId = 1;

function messageId(): string {
  return `ai-${Date.now()}-${nextMessageId++}`;
}

export function AiPage() {
  const [config, setConfig] = useState<AIClientConfig>({ apiKey: '', model: '' });
  const [provider, setProvider] = useState<AIConfigOut | null>(null);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [modelInput, setModelInput] = useState('');
  const [configError, setConfigError] = useState<string | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    void loadAIConfig().then((loaded) => {
      if (!active) return;
      setConfig(loaded);
      setModelInput(loaded.model);
      setShowConfig(loaded.apiKey.length === 0);
      setConfigLoaded(true);
    });
    void apiClient
      .getAIConfig()
      .then((loaded) => {
        if (active) setProvider(loaded);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const element = scrollRef.current;
    if (element !== null) element.scrollTop = element.scrollHeight;
  }, [messages]);

  async function handleSaveConfig() {
    setSavingConfig(true);
    setConfigError(null);
    try {
      const saved = await saveAIConfig({ apiKey: apiKeyInput, model: modelInput });
      setConfig(saved);
      setApiKeyInput('');
      setShowConfig(false);
    } catch (cause) {
      setConfigError(cause instanceof Error ? cause.message : '保存 AI 配置失败');
    } finally {
      setSavingConfig(false);
    }
  }

  async function handleClearConfig() {
    try {
      await clearAIConfig();
      setConfig({ apiKey: '', model: '' });
      setApiKeyInput('');
      setModelInput('');
      setShowConfig(true);
      setConfigError(null);
      setError(null);
    } catch (cause) {
      setConfigError(cause instanceof Error ? cause.message : '清除 AI 配置失败');
    }
  }

  async function sendMessage() {
    const content = input.trim();
    if (content.length === 0 || sending) return;
    if (config.apiKey.length === 0) {
      setShowConfig(true);
      setConfigError('请先输入 AI API Key');
      return;
    }

    const userMessage: AssistantMessage = { id: messageId(), role: 'user', content };
    const assistantMessage: AssistantMessage = {
      id: messageId(),
      role: 'assistant',
      content: '',
    };
    // 服务端限制单次最多 100 条消息；这里包含 system prompt，保留最近 99 条对话。
    const history = [...messages, userMessage].slice(-99);
    setMessages([...history, assistantMessage]);
    setInput('');
    setSending(true);
    setError(null);

    const requestMessages: AIChatRequest['messages'] = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...history.map((message) => ({ role: message.role, content: message.content })),
    ];

    try {
      const response = await apiClient.streamAIChat(config.apiKey, {
        messages: requestMessages,
        model: config.model.length > 0 ? config.model : undefined,
      });
      await consumeAIEventStream(response, (delta) => {
        setMessages((current) =>
          current.map((message) =>
            message.id === assistantMessage.id
              ? { ...message, content: message.content + delta }
              : message,
          ),
        );
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'AI 请求失败';
      setError(message);
      setMessages((current) =>
        current.filter((item) => item.id !== assistantMessage.id || item.content.trim().length > 0),
      );
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void sendMessage();
  }

  if (!configLoaded) {
    return (
      <div className="grid h-full place-items-center text-sm text-slate-500">正在读取 AI 配置…</div>
    );
  }

  return (
    <div className="rc-page flex h-full flex-col overflow-y-auto bg-transparent">
      <header className="rc-topbar sticky top-0 z-20 flex items-center justify-between px-6 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <h1 className="text-base font-semibold text-slate-100">AI 助手</h1>
            <span className="rc-pill text-[10px] text-sky-300">智能对话</span>
          </div>
          <p className="mt-0.5 truncate text-xs text-slate-400">
            OpenAI-compatible · 当前模型：
            {config.model || provider?.default_model || '服务端默认模型'}
            {provider !== null ? ` · ${provider.base_url}` : ''}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant="secondary"
            className="px-3 py-1.5 text-xs"
            onClick={() => setShowConfig((open) => !open)}
          >
            {showConfig ? '收起配置' : 'API 配置'}
          </Button>
          <Link
            to="/chat"
            className="rc-pill px-3 py-1.5 text-xs text-slate-200 transition hover:border-sky-400/55 hover:text-sky-200"
          >
            返回聊天
          </Link>
        </div>
      </header>

      <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col px-6 py-5">

        {showConfig ? (
          <section className="mb-4 rounded-2xl border border-indigo-500/30 bg-slate-900/80 p-5">
            <h2 className="text-sm font-semibold text-slate-100">接入 AI API</h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              SK 只保存在本机安全存储，并在每次请求时通过请求头转发给服务端；服务端不会保存。
              生产环境请使用 HTTPS。
            </p>
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium text-slate-400">
                  API Key（sk-...）
                </span>
                <input
                  type="password"
                  autoComplete="off"
                  value={apiKeyInput}
                  onChange={(event) => setApiKeyInput(event.target.value)}
                  placeholder={
                    config.apiKey.length > 0 ? '已保存，输入新 Key 可覆盖' : '输入 sk-...'
                  }
                  className="w-full rounded-lg border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-400"
                />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium text-slate-400">
                  模型（可选）
                </span>
                <input
                  value={modelInput}
                  onChange={(event) => setModelInput(event.target.value)}
                  placeholder="留空使用服务端默认模型"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-indigo-400"
                />
              </label>
            </div>
            {configError !== null ? (
              <p className="mt-2 text-xs text-red-400">{configError}</p>
            ) : null}
            <div className="mt-3 flex items-center justify-end gap-2">
              {config.apiKey.length > 0 ? (
                <Button
                  variant="ghost"
                  className="text-xs"
                  onClick={() => void handleClearConfig()}
                >
                  清除 Key
                </Button>
              ) : null}
              <Button loading={savingConfig} onClick={() => void handleSaveConfig()}>
                保存配置
              </Button>
            </div>
          </section>
        ) : null}

        <section
          ref={scrollRef}
          className="min-h-[18rem] flex-1 space-y-4 overflow-y-auto rounded-2xl border border-slate-800 bg-slate-950/45 p-5"
        >
          {messages.length === 0 ? (
            <div className="flex h-full min-h-[16rem] flex-col items-center justify-center text-center">
              <div className="grid size-12 place-items-center rounded-2xl bg-indigo-500/15 text-xl text-indigo-300">
                AI
              </div>
              <p className="mt-3 text-sm font-medium text-slate-200">输入问题开始对话</p>
              <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-500">
                支持 OpenAI、DeepSeek、Qwen、vLLM 等 OpenAI-compatible Chat Completions 服务。
              </p>
            </div>
          ) : (
            messages.map((message) => (
              <div
                key={message.id}
                className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[82%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                    message.role === 'user'
                      ? 'bg-indigo-600 text-white'
                      : 'border border-slate-800 bg-slate-900 text-slate-100'
                  }`}
                >
                  <p className="whitespace-pre-wrap break-words">
                    {message.content ||
                      (sending && message.role === 'assistant' ? '正在生成回复…' : '（空回复）')}
                  </p>
                </div>
              </div>
            ))
          )}
        </section>

        {error !== null ? (
          <div className="mt-3 flex items-center justify-between rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} aria-label="关闭错误提示">
              ✕
            </button>
          </div>
        ) : null}

        <div className="mt-4 rounded-2xl border border-slate-500/20 bg-slate-900/60 p-2.5 backdrop-blur-xl transition focus-within:border-sky-400/60 focus-within:shadow-[0_0_0_3px_rgba(56,189,248,0.14)]">
          <textarea
            data-no-focus-ring="true"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={handleKeyDown}
            disabled={sending}
            rows={2}
            maxLength={8000}
            placeholder="输入问题，Enter 发送，Shift+Enter 换行"
            className="max-h-48 min-h-16 w-full resize-none border-0 bg-transparent px-2 py-1.5 text-sm text-slate-100 outline-none placeholder:text-slate-400/80 focus:outline-none focus:ring-0 focus:shadow-none disabled:opacity-60"
          />
          <div className="flex items-center justify-between px-2 pb-1">
            <span className="text-[11px] text-slate-600">{input.length} / 8000</span>
            <Button
              loading={sending}
              disabled={input.trim().length === 0 || config.apiKey.length === 0}
              onClick={() => void sendMessage()}
            >
              发送
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
