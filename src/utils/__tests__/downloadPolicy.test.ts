import { describe, it, expect } from 'vitest';
import { buildDownloadFilenameSuffix, resolveDownloadPolicy, type DownloadPolicyInput } from '../downloadPolicy';
import type { DeidentificationCheck } from '../complianceReport';

// ★ 專家回饋 P-09：只放行「抑制率超限」這一種未達標；其餘未達標一律不放行

const checks = (overrides: Partial<Record<DeidentificationCheck['key'], DeidentificationCheck['result']>> = {}): DeidentificationCheck[] => {
    const base: Record<string, DeidentificationCheck['result']> = { output: 'passed', k: 'passed', l: 'not_selected', t: 'not_selected', suppression: 'failed', ...overrides };
    return Object.entries(base).map(([key, result]) => ({ key: key as DeidentificationCheck['key'], result }));
};

const input = (overrides: Partial<DownloadPolicyInput> = {}): DownloadPolicyInput => ({
    privacyMode: 'k-anonymity',
    limitExceededAction: 'allow_with_warning',
    complianceStatus: 'failed',
    checks: checks(),
    isRiskAssessmentPassed: true,
    ...overrides,
});

describe('resolveDownloadPolicy（P-09）', () => {
    it('達標：一律可下載', () => {
        expect(resolveDownloadPolicy(input({ complianceStatus: 'passed', checks: checks({ suppression: 'passed' }) }))).toBe('allowed');
        expect(resolveDownloadPolicy(input({ complianceStatus: 'passed', privacyMode: 'differential-privacy', checks: [] }))).toBe('allowed');
    });

    it('只有抑制率超限、其餘都通過、風險評估通過、且選了「仍產出」：放行（未達標）', () => {
        expect(resolveDownloadPolicy(input())).toBe('allowed_unmet');
    });

    it('l／t 有選用且通過時仍放行；沒選用（not_selected）不算未通過', () => {
        expect(resolveDownloadPolicy(input({ checks: checks({ l: 'passed', t: 'passed' }) }))).toBe('allowed_unmet');
    });

    it('選了「停止」：不放行', () => {
        expect(resolveDownloadPolicy(input({ limitExceededAction: 'stop_and_error' }))).toBe('blocked');
        expect(resolveDownloadPolicy(input({ limitExceededAction: null }))).toBe('blocked');
    });

    it('k、l、t 任一項未通過：不放行', () => {
        expect(resolveDownloadPolicy(input({ checks: checks({ k: 'failed' }) }))).toBe('blocked');
        expect(resolveDownloadPolicy(input({ checks: checks({ l: 'failed' }) }))).toBe('blocked');
        expect(resolveDownloadPolicy(input({ checks: checks({ t: 'failed' }) }))).toBe('blocked');
    });

    it('輸出 0 筆：不放行', () => {
        expect(resolveDownloadPolicy(input({ checks: checks({ output: 'failed', k: 'failed' }) }))).toBe('blocked');
    });

    it('風險評估未完成或不通過：不放行', () => {
        expect(resolveDownloadPolicy(input({ complianceStatus: 'unassessed', isRiskAssessmentPassed: false }))).toBe('blocked');
        expect(resolveDownloadPolicy(input({ isRiskAssessmentPassed: false }))).toBe('blocked');
    });

    it('差分隱私：沒有「超限仍產出」，一律不放行未達標', () => {
        expect(resolveDownloadPolicy(input({ privacyMode: 'differential-privacy', checks: [{ key: 'budget', result: 'failed' }] }))).toBe('blocked');
    });

    it('抑制率其實沒超限（未達標另有原因）或缺少檢查資料：不放行', () => {
        expect(resolveDownloadPolicy(input({ checks: checks({ suppression: 'passed' }) }))).toBe('blocked');
        expect(resolveDownloadPolicy(input({ checks: [] }))).toBe('blocked');
        expect(resolveDownloadPolicy(input({ checks: [{ key: 'suppression', result: 'failed' }] }))).toBe('blocked');
    });
});

describe('buildDownloadFilenameSuffix', () => {
    it('只有未達標放行時加後綴', () => {
        expect(buildDownloadFilenameSuffix('allowed_unmet')).toBe('_未達標');
        expect(buildDownloadFilenameSuffix('allowed')).toBe('');
        expect(buildDownloadFilenameSuffix('blocked')).toBe('');
    });
});
