import { describe, it, expect } from 'vitest';
import type { AttackReport } from '../../api/apiService';
import { extractNoExcess, describeNoExcess } from '../noExcessRisk';
import { mergeWorstCaseAttackReport } from '../riskAssessment';
import { computeSimulationMetrics } from '../../features/step4_result/pipeline/pipelineResults';

const translate = (_key: string, defaultText: string) => defaultText;

const report = (overrides: Partial<AttackReport> = {}): AttackReport => ({
    singling_out_risk: 0, linkability_risk: 0, inference_risk: 0,
    sample_size: 100, linkability_evaluated: 10, n_repeats: 1, overlap_ratio: 0,
    processing_config: null, message: '', ...overrides
});

describe('主要攻擊未優於控制組或亂猜基準（S_ori ≤ max(S_ctrl, S_base)）提示', () => {
    it('沒有報告時回 null；舊版後端不回傳欄位時視為 0 輪', () => {
        expect(extractNoExcess(null)).toBeNull();
        expect(extractNoExcess(report())).toEqual({
            singling: { below: 0, rounds: 1 }, linkability: { below: 0, rounds: 1 }, inference: { below: 0, rounds: 1 }
        });
    });

    it('輪數取自後端欄位，總輪數取 n_repeats', () => {
        const info = extractNoExcess(report({
            n_repeats: 3, singling_out_no_excess_rounds: 3, linkability_no_excess_rounds: 1, inference_no_excess_rounds: 0
        }));
        expect(info).toEqual({
            singling: { below: 3, rounds: 3 }, linkability: { below: 1, rounds: 3 }, inference: { below: 0, rounds: 3 }
        });
    });

    it('全部輪次發生 → 風險已以 0 計；部分輪次 → 註明輪數；沒發生 → 不顯示', () => {
        expect(describeNoExcess({ below: 1, rounds: 1 }, translate)).toBe('主要攻擊未優於控制組或亂猜基準，風險已以 0 計');
        expect(describeNoExcess({ below: 3, rounds: 3 }, translate)).toBe('主要攻擊未優於控制組或亂猜基準，風險已以 0 計');
        expect(describeNoExcess({ below: 2, rounds: 5 }, translate)).toBe('2／5 輪主要攻擊未優於控制組或亂猜基準，該輪風險以 0 計');
        expect(describeNoExcess({ below: 0, rounds: 5 }, translate)).toBeNull();
        expect(describeNoExcess(undefined, translate)).toBeNull();
    });

    it('computeSimulationMetrics 帶出各攻擊輪數；沒有報告時為 null', () => {
        const metrics = computeSimulationMetrics(report({ singling_out_no_excess_rounds: 1 }));
        expect(metrics.noExcess?.singling).toEqual({ below: 1, rounds: 1 });
        expect(computeSimulationMetrics(null).noExcess).toBeNull();
    });

    it('多敏感欄位取最壞情形：輪數跟著風險較高的那一輪；風險相同取較少者', () => {
        // 第一個欄位：指認性未優於比較基礎（風險 0）；第二個欄位：指認性有風險（0.4）→ 提示應消失
        const first = report({ singling_out_no_excess_rounds: 1 });
        const second = report({ singling_out_risk: 0.4, singling_out_no_excess_rounds: 0 });
        const merged = mergeWorstCaseAttackReport(first, second).mergedReport;
        expect(merged.singling_out_risk).toBe(0.4);
        expect(merged.singling_out_no_excess_rounds).toBe(0);

        // 兩個欄位風險都是 0：都低於控制組才提示（取較少者）
        const bothZero = mergeWorstCaseAttackReport(
            report({ inference_no_excess_rounds: 1 }), report({ inference_no_excess_rounds: 0 })
        ).mergedReport;
        expect(bothZero.inference_no_excess_rounds).toBe(0);
        const bothBelow = mergeWorstCaseAttackReport(
            report({ inference_no_excess_rounds: 1 }), report({ inference_no_excess_rounds: 1 })
        ).mergedReport;
        expect(bothBelow.inference_no_excess_rounds).toBe(1);

        // 第一輪（沒有既有最壞值）直接採用本輪
        expect(mergeWorstCaseAttackReport(null, report({ linkability_no_excess_rounds: 1 })).mergedReport.linkability_no_excess_rounds).toBe(1);
    });
});
