import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  loading?: boolean;
  children?: ReactNode;
}

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary:
    'border border-indigo-300/30 bg-gradient-to-r from-indigo-500 via-violet-500 to-sky-500 text-white shadow-[0_12px_28px_-12px_rgba(99,102,241,0.85),inset_0_1px_0_rgba(255,255,255,0.28)] hover:brightness-110 hover:shadow-[0_14px_32px_-12px_rgba(56,189,248,0.65)] disabled:border-indigo-500/20 disabled:from-indigo-500/35 disabled:via-violet-500/35 disabled:to-sky-500/35 disabled:text-white/55 disabled:shadow-none',
  secondary:
    'border border-slate-500/25 bg-slate-900/55 text-slate-100 backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] hover:border-sky-400/45 hover:bg-slate-800/75 hover:text-white disabled:border-slate-800 disabled:bg-slate-900/35 disabled:text-slate-500',
  ghost:
    'border border-transparent bg-transparent text-slate-300 hover:border-slate-500/20 hover:bg-slate-800/45 hover:text-white disabled:text-slate-500 disabled:hover:border-transparent disabled:hover:bg-transparent',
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
      className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-all duration-200 ease-out hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 disabled:cursor-not-allowed disabled:hover:translate-y-0 disabled:active:scale-100 ${VARIANT_CLASS[variant]} ${className}`}
      {...rest}
    >
      {loading ? (
        <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
      ) : null}
      {children}
    </button>
  );
}
