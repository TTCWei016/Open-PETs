/**
 * ★ 2026-10-29：實用性未達標時寫出未達 75% 的原因。
 * ★ 2026-11-30（專家回饋 P-11 最終處置）：只剩「欄位分布」一項；已移除欄位間相關性（欄位搭配）與綜合分數。
 */
import { describe, it, expect } from 'vitest';
import { classifyKAnonymityFidelity } from '../plainResultSummary';

describe('K-匿名實用性判定說明', () => {
    it('欄位分布未達 75%：未達標，原因只寫欄位分布', () => {
        const verdict = classifyKAnonymityFidelity({ isPassed: false, columnShapes: 0.69 });
        expect(verdict?.labelText).toBe('未達標');
        expect(verdict?.verdictText).toBe('欄位分布 69% 低於 75%：部分欄位的值分布改變較多，資料效用可能降低。');
    });

    it('達標時沿用原說明；沒有結果回傳 null；沒有分數時只給通用原因', () => {
        expect(classifyKAnonymityFidelity({ isPassed: true, columnShapes: 0.9 })?.labelText).toBe('達標');
        expect(classifyKAnonymityFidelity(null)).toBeNull();
        expect(classifyKAnonymityFidelity({ isPassed: false })?.verdictText).toBe('部分欄位的值分布改變較多，資料效用可能降低。');
    });
});
