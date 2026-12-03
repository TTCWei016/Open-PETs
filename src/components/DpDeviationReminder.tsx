/**
 * 差分隱私 Step 4 結論頂部的一句提醒：哪幾個欄位的資料變化偏大。
 * 只提醒、不影響通過／下載；偏大的判斷與下方「各欄位資料變化」卡片同一份（DpUtilityResult.largeDeviationColumns）。
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { DpUtilityResult } from '../utils/dpUtility';

export const DpDeviationReminder: React.FC<{ result: DpUtilityResult | null | undefined; color?: string }> = ({ result, color }) => {
    const { t: translate } = useTranslation();
    const columns = result?.largeDeviationColumns ?? [];
    if (columns.length === 0) return null;
    return (
        <div data-testid="dp-deviation-reminder" style={{ marginTop: 4, color }}>
            {translate('step4.dp_utility.header_reminder', '提醒：{{count}} 個欄位資料變化偏大（{{columns}}），詳見下方「各欄位資料變化」。', { count: columns.length, columns: columns.join('、') })}
        </div>
    );
};
