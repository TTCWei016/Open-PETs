/**
 * 差分隱私 Step 4：有效 ε 提醒（專家回饋 P-07）。
 * 某欄申報的敏感度小於截斷寬度時，實際隱私損失高於設定的 ε；這裡逐欄列出「宣稱 ε → 有效 ε」。
 * 只提醒、不影響通過／下載；沒有這類欄位時不顯示。
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import { formatDpEffectiveEpsilon, formatEpsilonForDisplay, type DpEffectiveEpsilonItem } from '../utils/complianceReport';

const describeDpEffectiveEpsilonItem = (item: DpEffectiveEpsilonItem): string =>
    `${item.column}：ε ${formatEpsilonForDisplay(item.epsilon)} → 有效 ε 約 ${formatDpEffectiveEpsilon(item.effectiveEpsilon)}`;

export const DpEffectiveEpsilonHint: React.FC<{ items: DpEffectiveEpsilonItem[] | null | undefined; color?: string }> = ({ items, color }) => {
    const { t: translate } = useTranslation();
    if (!items || items.length === 0) return null;
    return (
        <div data-testid="dp-effective-epsilon-hint" style={{ marginTop: 4, color }}>
            {translate('step4.dp_effective_epsilon.hint', '提醒：{{count}} 個欄位申報的敏感度小於截斷範圍寬度，實際隱私損失高於設定的 ε（{{columns}}）。建議把敏感度改回截斷範圍寬度，或調降該欄 ε。', {
                count: items.length,
                columns: items.map(describeDpEffectiveEpsilonItem).join('；')
            })}
        </div>
    );
};
