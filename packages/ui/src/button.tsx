import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  loading?: boolean;
  children?: ReactNode;
}

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary:
    'border border-indigo-400/35 bg-gradient-to-b from-indigo-500 to-indigo-600 text-white shadow-[0_10px_24px_-12px_rgba(79,70,229,0.85),inset_0_1px_0_rgba(255,255,255,0.2)] hover:border-cyan-300/50 hover:from-indigo-400 hover:to-indigo-500 hover:shadow-[0_12px_28px_-12px_rgba(34,211,238,0.45)] disabled:border-indigo-500/20 disabled:from-indigo-500/35 disabled:to-indigo-500/35 disabled:text-white/55 disabled:shadow-none',
  secondary:
    'border border-slate-700/75 bg-slate-900/75 text-slate-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] hover:border-cyan-400/45 hover:bg-slate-800/85 hover:text-white disabled:border-slate-800 disabled:bg-slate-900/40 disabled:text-slate-500',
  ghost:
    'border border-transparent bg-transparent text-slate-300 hover:border-slate-700/60 hover:bg-slate-800/60 hover:text-white disabled:text-slate-500 disabled:hover:border-transparent disabled:hover:bg-transparent',
};

/** 设计系统基础按钮（无业务逻辑，跨端复用）。 */
export function Button({
  variant = 'primary',
  loading = false,
  disabled = false,
  className = '',
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={rest.type ?? 'button'}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-all duration-150 ease-out hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.985] focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 disabled:cursor-not-allowed disabled:hover:translate-y-0 disabled:active:scale-100 ${VARIANT_CLASS[variant]} ${className}`}
      {...rest}
    >
      {loading ? <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : null}
      {children}
    </button>
  );
}
