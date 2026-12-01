// @vitest-environment jsdom
/**
 * ★ 專家回饋 P-11（2026-11-30 最終處置）：K-匿名實用性只剩「欄位分布相似度」，只計處理後仍保留的欄位；
 *   報告註明計算範圍並列出已移除（未納入）的欄位。舊紀錄（當時為保真度三項指標）維持原樣呈現，不重新判定。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import ComplianceReportDocument from '../../components/ComplianceReportDocument';
import { buildComplianceReportSnapshot } from '../complianceReport';
import { buildPipelineAuditLogEntry } from '../../features/step4_result/pipeline/pipelineResults';
import { RISK_ATTACK_DEFAULT_PARAMS } from '../riskAssessment';

class MockResizeObserver { observe(): void {} unobserve(): void {} disconnect(): void {} }
globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
if (!window.matchMedia) {
    window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
}
const stableTranslation = vi.hoisted(() => ({
    t: (key: string, fallback?: unknown, options?: Record<string, unknown>) => {
        const template = typeof fallback === 'string' ? fallback : key;
        return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(options?.[name] ?? ''));
    }
}));
vi.mock('react-i18next', () => ({ useTranslation: () => stableTranslation }));

const buildEntry = (fidelity: Parameters<typeof buildComplianceReportSnapshot>[0]['fidelity'], removed?: string[]) => buildPipelineAuditLogEntry({
    certificateId: 'PAC-1', auditTime: '2026/11/30 上午10:00:00', auditTimestamp: 1,
    fileName: 'patients.csv', privacyMode: 'k-anonymity', operatorName: 'tester', operatorRole: 'data_owner',
    kValue: 5, queryCount: 0, hasAttackReport: true,
    simulationMetrics: { singling: { risk: 0.01 }, linkability: { risk: 0.01 }, inference: { risk: 0.01 }, overallRiskPercent: '1' },
    datasetRowStats: { input: 100, deleted: 0, output: 100 },
    isComplianceValid: true,
    columnNames: ['姓名', '年齡', '疾病'],
    resolveColumnRole: (name) => name === '姓名' ? { role: 'Identifier', maskStrategy: 'remove' } : name === '年齡' ? { role: 'Quasi-identifier' } : { role: 'Sensitive' },
    resolveQiGeneralizationTech: () => 'numeric_range',
    dpEnabledFieldNames: [],
    reportSnapshot: buildComplianceReportSnapshot({
        privacyMode: 'k-anonymity', kValue: 5, maxSuppressionPercent: 5, limitExceededAction: 'stop_and_error',
        suppressionMethod: 'row', cellFillMethod: 'star', dpAccumulatedEpsilon: 0, dpAccumulatedDelta: 0, dpDefaultDelta: 0.0001,
        riskAttackParams: RISK_ATTACK_DEFAULT_PARAMS, attackRisks: { singling: 0.01, linkability: 0.01, inference: 0.01 },
        capReport: null, suppressionRatePercent: 0, consumedEpsilon: null, deidentifiedColumnsCount: 2, totalColumnsCount: 3,
        fidelity, fidelityRemovedColumns: removed
    })
});

const renderText = (entry: ReturnType<typeof buildEntry>): string => {
    const view = render(<AntdApp><ComplianceReportDocument entry={{ ...entry, id: 'x' }} isExportingPdf={false} containerId="fidelity" /></AntdApp>);
    return (view.getByTestId('compliance-report-document').textContent || '').replace(/\s+/g, ' ');
};

describe('報告的資料實用性（K-匿名）', () => {
    afterEach(() => cleanup());

    it('新版：只有欄位分布相似度與判定，註明計算範圍並列出已移除的欄位', () => {
        const entry = buildEntry(
            { columnShapes: 0.9734, isPassed: true, evaluatedColumns: ['年齡', '疾病'], excludedColumns: ['姓名'] },
            ['姓名', '身分證號']
        );
        const text = renderText(entry);
        expect(text).toContain('欄位分布相似度：0.97');
        expect(text).toContain('資料實用性判定（≥ 0.75）：達標');
        expect(text).toContain('只計處理後資料仍保留的欄位');
        expect(text).toContain('計算範圍（保留欄位）：年齡、疾病');
        expect(text).toContain('已移除、未納入計算的欄位：姓名、身分證號'); // 含前處理刪除整欄的欄位，不只處理後資料缺的
        // 已移除的指標不出現
        expect(text).not.toContain('欄位間相關性保留');
        expect(text).not.toContain('整體品質綜合分數');
    });

    it('沒有已移除的欄位時寫「無」；快照只存清單，不存已移除的指標', () => {
        const entry = buildEntry({ columnShapes: 0.8, isPassed: true, evaluatedColumns: ['年齡'], excludedColumns: [] });
        expect(renderText(entry)).toContain('已移除、未納入計算的欄位：無');
        const fidelity = entry.reportSnapshot!.utility.fidelity!;
        expect(fidelity).toEqual({ columnShapes: 0.8, isPassed: true, evaluatedColumns: ['年齡'], removedColumns: [] });
    });

    it('2026-11-30 之前的舊紀錄（含欄位搭配、綜合分數）維持原樣呈現，不重新判定', () => {
        const entry = buildEntry(null);
        entry.reportSnapshot = {
            ...entry.reportSnapshot!,
            utility: { ...entry.reportSnapshot!.utility, fidelity: { columnShapes: 0.84, columnPairTrends: 0.69, overall: 0.765, isPassed: false } }
        };
        const text = renderText(entry);
        expect(text).toContain('欄位間相關性保留：0.69');
        expect(text).toContain('整體品質綜合分數：0.76');
        expect(text).toContain('未達標');
        expect(text).not.toContain('已移除、未納入計算的欄位');
    });
});
