/**
 * Step 4 處理後資料能不能下載（專家回饋 P-09）。
 *
 * 原本：只要結果不是「通過」就一律不提供下載，「超限仍產出」選項（limit_exceeded_action=allow_with_warning）形同虛設。
 * 團隊決議（2026-12-09）：只放行「抑制率超過上限」這一種未達標——此時 k／l／t 與風險評估都仍通過，
 * 問題只是資料被刪或遮蔽得太多、可用性差，外流的隱私曝險與達標資料相同。其餘未達標一律不放行：
 *   - k／l／t 未達標：隱私保證本身不成立，不能當成「標示後可用」的資料交出去；
 *   - 輸出 0 筆：沒有可下載的內容；
 *   - 風險評估未完成或不通過：無從確認隱私保護程度；
 *   - 差分隱私：沒有「超限仍產出」這個選項。
 */
import type { ComplianceStatus } from '../store/useAuditStore';
import type { DeidentificationCheck } from './complianceReport';

export type DownloadDecision = 'allowed' | 'allowed_unmet' | 'blocked';

export const UNMET_DOWNLOAD_FILENAME_SUFFIX = '_未達標';

export interface DownloadPolicyInput {
    privacyMode: string | null | undefined;
    /** 使用者在 Step 3 選的超限處置：allow_with_warning＝仍產出（標示未達標）、stop_and_error＝停止 */
    limitExceededAction: string | null | undefined;
    /** 合規結果（去識別化是否達標＋風險評估）：passed／failed／unassessed */
    complianceStatus: ComplianceStatus;
    /** 各項去識別化檢查結果（buildDeidentificationChecks） */
    checks: DeidentificationCheck[];
    /** 風險評估已完成且通過 */
    isRiskAssessmentPassed: boolean;
}

export const resolveDownloadPolicy = (input: DownloadPolicyInput): DownloadDecision => {
    if (input.complianceStatus === 'passed') return 'allowed';
    if ((input.privacyMode || 'k-anonymity') !== 'k-anonymity') return 'blocked';
    if (input.limitExceededAction !== 'allow_with_warning') return 'blocked';
    if (input.complianceStatus !== 'failed' || !input.isRiskAssessmentPassed) return 'blocked';

    const suppressionCheck = input.checks.find((check) => check.key === 'suppression');
    if (suppressionCheck?.result !== 'failed') return 'blocked';
    // 抑制率之外的檢查（輸出、k、l、t）只要有一項未通過就不放行；沒選用的 l／t（not_selected）不算未通過
    const hasOtherFailure = input.checks.some((check) => check.key !== 'suppression' && check.result === 'failed');
    const hasOutputCheck = input.checks.some((check) => check.key === 'output');
    if (hasOtherFailure || !hasOutputCheck) return 'blocked';
    return 'allowed_unmet';
};

/** 未達標放行時下載檔名的後綴（CSV 與注意事項 txt 共用），讓檔案離開系統後仍看得出來 */
export const buildDownloadFilenameSuffix = (decision: DownloadDecision): string =>
    decision === 'allowed_unmet' ? UNMET_DOWNLOAD_FILENAME_SUFFIX : '';
