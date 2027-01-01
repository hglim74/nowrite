// 집필 게이트 라벨 배지(11 5.1 `GateLabelBadge`). 색만으로 구분하지 않도록 기호와 문구를 함께 쓴다(11 12.1).
import { GATE_LABELS, type GateLabelCode } from '@/lib/ui/project-labels';

export function GateLabelBadge({ gateLabel }: Readonly<{ gateLabel: GateLabelCode }>) {
  const { text, symbol, tone } = GATE_LABELS[gateLabel];
  return (
    <span data-testid="gate-label" className={`text-sm font-medium ${tone}`}>
      <span aria-hidden="true">{symbol} </span>
      {text}
    </span>
  );
}
