// @vitest-environment jsdom
/**
 * ★ 2026-12-09 專家回函後續建議：
 *   1. 差分隱私輸出含未加噪欄位時，整份輸出不具差分隱私保證（Dwork, 2006；Dwork & Roth, 2014, Theorem 3.16），
 *      摘要與報告不再單獨強調 ε，改標示「不具差分隱私保證」。
 *   2. 補充指標「保留欄位組合下的唯一紀錄比例」：不依賴使用者標記的欄位，不列入通過判定。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import ComplianceReportDocument from '../../components/ComplianceReportDocument';
import type { AuditLogItem } from '../../store/useAuditStore';
import type { AttackReport } from '../../api/apiService';
import { buildComplianceReportSnapshot, describeNoDpGuaranteeText, resolveDpUnnoisedColumns } from '../complianceReport';
import { buildPipelineAuditLogEntry, computeSimulationMetrics } from '../../features/step4_result/pipeline/pipelineResults';
import { findRawPassthroughColumns } from '../datasetFieldConsistency';
import { buildDataUsageNotesText, describeProcessingMethod, getDataUsageNotes } from '../dataUsageNotes';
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

describe('findRawPassthroughColumns：以實際加噪欄位為準', () => {
    it('未列入設定與已列入但未啟用的欄位都算未加噪，依資料欄位順序、去 BOM', () => {
        expect(findRawPassthroughColumns(['年齡', '薪資'], ['﻿姓名', '年齡', '薪資', '地區'])).toEqual(['﻿姓名', '地區']);
    });
    it('全部加噪時為空', () => {
        expect(findRawPassthroughColumns(['年齡', '地區'], ['年齡', '地區'])).toEqual([]);
    });
});

const buildDpEntry = (enabledFields: string[], uniqueRecord: { ratio: number; columns: string[] } | null = null): Omit<AuditLogItem, 'id'> => buildPipelineAuditLogEntry({
    certificateId: 'PAC-DP', auditTime: '2026/12/9 上午10:00:00', auditTimestamp: 1,
    fileName: 'people.csv', privacyMode: 'differential-privacy', operatorName: 'tester', operatorRole: 'data_owner',
    kValue: 5, queryCount: 0, hasAttackReport: true,
    simulationMetrics: { singling: { risk: 0.01 }, linkability: { risk: 0.01 }, inference: { risk: 0.01 }, overallRiskPercent: '1.0' },
    datasetRowStats: { input: 100, deleted: 0, output: 100 },
    isComplianceValid: true,
    columnNames: ['姓名', '年齡', '地區'],
    resolveColumnRole: () => ({ role: 'Retained' }),
    resolveQiGeneralizationTech: () => 'numeric_range',
    dpEnabledFieldNames: enabledFields,
    reportSnapshot: buildComplianceReportSnapshot({
        privacyMode: 'differential-privacy', kValue: 5, maxSuppressionPercent: 5, limitExceededAction: null, suppressionMethod: null, cellFillMethod: null,
        dpAccumulatedEpsilon: 2, dpAccumulatedDelta: 0, dpDefaultDelta: 0, riskAttackParams: RISK_ATTACK_DEFAULT_PARAMS,
        attackRisks: { singling: 0.01, linkability: 0.01, inference: 0.01 }, capReport: null, suppressionRatePercent: null,
        consumedEpsilon: 2, deidentifiedColumnsCount: enabledFields.length, totalColumnsCount: 3, uniqueRecord
    })
});

describe('處理紀錄：未加噪欄位由欄位快照推得（舊紀錄同樣適用）', () => {
    it('差分隱私紀錄：欄位快照扣掉已啟用加噪欄位', () => {
        expect(resolveDpUnnoisedColumns(buildDpEntry(['年齡', '地區']))).toEqual(['姓名']);
        expect(resolveDpUnnoisedColumns(buildDpEntry(['姓名', '年齡', '地區']))).toEqual([]);
    });
    it('K-匿名紀錄一律為空', () => {
        expect(resolveDpUnnoisedColumns({ privacyMode: 'k-anonymity', columnsSnapshot: ['a'], dpEnabledFieldNamesSnapshot: [] })).toEqual([]);
    });
});

describe('資料使用注意事項與處理方式摘要', () => {
    it('含未加噪欄位：處理方式不顯示 ε，注意事項補一條警語並指名欄位', () => {
        const context = { mode: 'differential-privacy' as const, consumedEpsilon: 2, unnoisedColumns: ['姓名', '身分證號'] };
        const methodText = describeProcessingMethod(context);
        expect(methodText).toContain('不具差分隱私保證');
        expect(methodText).not.toContain('ε = 2');
        const notes = getDataUsageNotes('differential-privacy', [], context.unnoisedColumns);
        expect(notes.some((note) => note.includes('「姓名」、「身分證號」') && note.includes('不具差分隱私保證'))).toBe(true);
        expect(buildDataUsageNotesText(context)).toContain('不具差分隱私保證');
    });
    it('全部加噪或 K-匿名：行為與先前相同', () => {
        expect(describeProcessingMethod({ mode: 'differential-privacy', consumedEpsilon: 2, unnoisedColumns: [] })).toBe('差分隱私（消耗隱私預算 ε = 2）');
        expect(getDataUsageNotes('differential-privacy', [], [])).toEqual(getDataUsageNotes('differential-privacy'));
        expect(getDataUsageNotes('k-anonymity', [], ['姓名'])).toEqual(getDataUsageNotes('k-anonymity'));
    });
});

describe('合規報告：差分隱私含未加噪欄位', () => {
    beforeEach(() => cleanup());
    const renderReport = (entry: Omit<AuditLogItem, 'id'>) => {
        const view = render(<AntdApp><ComplianceReportDocument entry={entry} isExportingPdf={false} containerId="r" /></AntdApp>);
        return view.getByTestId('compliance-report-document').textContent || '';
    };

    it('標示不具保證、ε 註明僅就已加噪欄位', () => {
        const text = renderReport(buildDpEntry(['年齡', '地區']));
        expect(text).toContain(describeNoDpGuaranteeText(['姓名']));
        expect(text).toContain('不具保證（含未加噪欄位）');
        expect(text).toContain('總消耗隱私預算 (Epsilon)：（僅就已加噪欄位）');
    });
    it('全部加噪：沒有任何警語或註記', () => {
        const text = renderReport(buildDpEntry(['姓名', '年齡', '地區']));
        expect(text).not.toContain('不具差分隱私保證');
        expect(text).not.toContain('僅就已加噪欄位');
    });
});

describe('補充指標：保留欄位組合下的唯一紀錄比例', () => {
    const baseReport: AttackReport = {
        singling_out_risk: 0.1, linkability_risk: 0.1, inference_risk: 0.1, sample_size: 100, linkability_evaluated: 50,
        n_repeats: 1, overlap_ratio: 0, processing_config: null, message: ''
    };
    it('後端有回傳才帶入；缺值（舊後端、降級）不帶', () => {
        expect(computeSimulationMetrics({ ...baseReport, unique_record_ratio: 0.25, unique_record_columns: ['年齡', '地區'] }).uniqueRecord)
            .toEqual({ ratio: 0.25, columns: ['年齡', '地區'] });
        expect(computeSimulationMetrics(baseReport).uniqueRecord).toBeUndefined();
        expect(computeSimulationMetrics({ ...baseReport, unique_record_ratio: null }).uniqueRecord).toBeUndefined();
        expect(computeSimulationMetrics(null).uniqueRecord).toBeUndefined();
    });
    it('不影響整體風險百分比', () => {
        expect(computeSimulationMetrics({ ...baseReport, unique_record_ratio: 1, unique_record_columns: [] }).overallRiskPercent)
            .toBe(computeSimulationMetrics(baseReport).overallRiskPercent);
    });
    it('合規報告顯示比例、註明不列入通過判定與計算範圍；沒有時不顯示該列', () => {
        cleanup();
        const withRatio = render(<AntdApp><ComplianceReportDocument entry={buildDpEntry(['姓名', '年齡', '地區'], { ratio: 0.1234, columns: ['年齡', '地區'] })} isExportingPdf={false} containerId="a" /></AntdApp>);
        const text = withRatio.getByTestId('compliance-report-unique-record').textContent || '';
        expect(text).toContain('12.34%');
        expect(text).toContain('不列入通過判定');
        expect(text).toContain('2 個保留欄位');
        withRatio.unmount();
        const without = render(<AntdApp><ComplianceReportDocument entry={buildDpEntry(['姓名', '年齡', '地區'])} isExportingPdf={false} containerId="b" /></AntdApp>);
        expect(without.queryByTestId('compliance-report-unique-record')).toBeNull();
    });
});
