/**
 * 流动极光渐变背景叠层（纯 GPU 合成动画，支持深浅主题自动适配与减少动效偏好）。
 */
export function AuroraBackdrop({ className = '' }: { className?: string }) {
  return (
    <div className={`aurora-layer ${className}`} aria-hidden="true">
      <div className="aurora-orb aurora-orb-1" />
      <div className="aurora-orb aurora-orb-2" />
      <div className="aurora-orb aurora-orb-3" />
    </div>
  );
}
