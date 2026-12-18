/**
 * ============================================================================
 * 檔案名稱 (File): ComplianceReportDocument.tsx
 * 模組功能 (Description): 隱私合規與風險評估報告本文（Step4「查看與下載報告」與「歷史檢測紀錄」調閱共用）
 * ============================================================================
 * ★ 2026-10-08 使用者反映：Step4 合規報告與歷史檢測紀錄調閱顯示不一致。
 *   原本兩處各自寫一份報告畫面：Step4 為 09-23 改版後的六段式；歷史紀錄仍是舊版（只有三攻擊、
 *   以 20% 判斷顏色的「綜合殘餘風險」），標題、小數位數、綜合風險算法都不同。
 *   改為兩處都用本元件，資料一律取自稽核紀錄（含簽發當下的報告快照 reportSnapshot），內容保證一致。
 *   版面沿用 Step4 報告（比照後端 /api/v1/report 官方報告的樸素風格，固定白底，PDF 不受深色模式影響）。
 *   舊紀錄（無 reportSnapshot）只顯示紀錄裡有的欄位，缺的項目標示「此紀錄建立於舊版，未保存此項」。
 */
import { formatFidelityScore } from '../utils/kAnonymityFidelity';
import type { CSSProperties, Ref, ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { AuditLogItem } from '../store/useAuditStore';
import AuditIntegrityPanel from './AuditIntegrityPanel';
import { OverallRiskLevelPanel } from './RiskLevelBadge';
import { computeReportOverallRisk, describeNoDpGuaranteeText, describeUniqueRecordText, formatDpEffectiveEpsilon, formatEpsilonForDisplay, isCapEvaluated, resolveAuditLogComplianceStatus, resolveDpUnnoisedColumns, resolveReportColumnTechText, type ComplianceReportEntry, type DeidentificationCheck } from '../utils/complianceReport';
import { DP_DEVIATION_LABELS, describeDpColumnUtility } from '../utils/dpUtility';
import { describeNoExcess, type NoExcessInfo } from '../utils/noExcessRisk';
import { scaleFontSize } from '../utils/fontScale';
import { formatHashAlgorithmLabel } from '../utils/reportDescriptions';

export type { ComplianceReportEntry } from '../utils/complianceReport';

interface ComplianceReportDocumentProps {
    /** 稽核紀錄（Step4 為本次簽發的紀錄，歷史頁為選取的紀錄） */
    entry: ComplianceReportEntry;
    /** 匯出 PDF 中：欄位對照表完全展開、不加捲軸 */
    isExportingPdf: boolean;
    /** 列印（另存為 PDF）時擷取用的 DOM id */
    containerId: string;
    containerRef?: Ref<HTMLDivElement>;
    /** ★ 專家回饋 P-09：本次未達標但僅因抑制率超限、且使用者選了「仍產出」而可下載（Step4 判定）；提示文字改為說明可下載與須標示 */
    isUnmetDownloadAllowed?: boolean;
}

export default function ComplianceReportDocument({ entry, isExportingPdf, containerId, containerRef, isUnmetDownloadAllowed = false }: ComplianceReportDocumentProps): ReactElement {
    const { t: translate } = useTranslation();
    const translateText = (key: string, defaultValue: string): string => translate(key, defaultValue);

    const snapshot = entry.reportSnapshot;
    // ★ 2026-11-06：未完成風險評估也不屬合規（見 utils/complianceReport.ts resolveAuditLogComplianceStatus）
    const complianceStatus = resolveAuditLogComplianceStatus(entry);
    const isNonCompliant = complianceStatus !== 'passed';
    const isUnassessed = complianceStatus === 'unassessed';
    const isKAnonymity = entry.privacyMode === 'k-anonymity';
    // ★ 2026-12-09 專家回函：差分隱私保證的是整份輸出；含未加噪欄位（含雜湊）時整份輸出不具保證，
    //   報告標示警語，ε 數值改註明「僅就已加噪欄位」，避免機關誤以為資料已受差分隱私保護。
    const dpUnnoisedColumns = isKAnonymity ? [] : resolveDpUnnoisedColumns(entry);
    const hasDpUnnoisedColumns = dpUnnoisedColumns.length > 0;
    const epsilonScopeSuffix = hasDpUnnoisedColumns ? translate('step4.report.epsilon_noised_only_suffix', '（僅就已加噪欄位）') : '';
    const notSavedText = translate('step4.report.not_saved_legacy', '此紀錄建立於舊版，未保存此項');
    // ★ 2026-10-31：δ=0 代表純 ε-DP（數值欄位改用離散 Laplace），加註以免誤以為漏填
    const formatDeltaText = (deltaValue: number, zeroKey: string, zeroText: string): string =>
        deltaValue === 0 ? translate(zeroKey, zeroText) : String(deltaValue);

    const sectionHeadingStyle: CSSProperties = { color: '#000000', fontSize: scaleFontSize(15), fontWeight: 600, marginTop: '24px', marginBottom: '10px', paddingBottom: '6px', borderBottom: '1px solid #d9d9d9' };
    const keyValueRowStyle: CSSProperties = { display: 'flex', justifyContent: 'space-between', fontSize: scaleFontSize(13), color: '#333333', padding: '3px 0' };
    const mutedTextStyle: CSSProperties = { fontSize: scaleFontSize(13), color: '#555555', padding: '3px 0' };
    const percentText = (ratio: number): string => `${(ratio * 100).toFixed(2)}%`;
    // 「主要攻擊未優於控制組或亂猜基準」提示：該項風險為 0 的由來；舊紀錄沒有此資料時不顯示
    const renderNoExcessNote = (info: NoExcessInfo | undefined) => {
        const noteText = describeNoExcess(info, translateText);
        return noteText ? <div style={{ ...mutedTextStyle, paddingLeft: '12px' }}>{noteText}</div> : null;
    };

    // 一、專案與檢測權限資訊（2026-09-23 起只保留檔案名稱與保護模式）
    const projectInfoRowsList: { label: string; value: string }[] = [
        { label: translate('step4.report.file_name', '原始檔案名稱：'), value: entry.fileName || 'dataset.csv' },
        { label: translate('step4.report.mode', '保護模式：'), value: isKAnonymity ? translate('step4.report.k_anonymity_value', 'K-匿名化') : translate('step4.report.dp_value', '差分隱私化') }
    ];

    // 二、隱私強化處理配置
    const kConfig = snapshot?.kAnonymityConfig;
    const dpConfig = snapshot?.dpConfig;
    const isCellSuppression = kConfig ? (kConfig.suppressionMethod === 'cell' || kConfig.suppressionMethod === 'cell_suppression') : false;
    const legacyParameterRow = { label: translate('step4.report.parameters_label', '處理參數'), value: entry.parameters || notSavedText };
    const deidConfigRowsList: { label: string; value: string }[] = isKAnonymity
        ? [
            { label: translate('step4.report.deid_technique', '去識別技術'), value: translate('step4.report.k_anonymity_value', 'K-匿名化') },
            ...(kConfig
                ? [
                    { label: translate('step4.report.k_value_label', 'k 值'), value: String(kConfig.kValue) },
                    { label: translate('step4.report.suppress_limit_label', '抑制上限（%）'), value: String(kConfig.maxSuppressionPercent) },
                    { label: translate('step4.report.exceed_behavior_label', '超限行為'), value: kConfig.limitExceededAction === 'stop_and_error' ? translate('step3.stop_and_error', '停止並報錯') : translate('step3.plain_exceed_allow', '仍產出（標示未達標）') }, // ★ 2026-10-28：allow_with_warning 原顯示舊選項名「強制抑制(降效用)」，改與 Step3 一致
                    { label: translate('step4.report.suppress_method_label', '抑制方式'), value: isCellSuppression ? translate('step3.cell_suppression', '值抑制 ') : translate('step3.row_suppression', '列抑制 ') },
                    ...(isCellSuppression
                        ? [{ label: translate('step4.report.cell_fill_label', '值抑制填法'), value: kConfig.cellFillMethod === 'missing' ? translate('step3.cell_fill_missing', '缺失值 (missing)') : translate('step3.cell_fill_star', '星號遮蔽 (star)') }]
                        : []),
                    // ★ 2026-10-28：l／t 與識別欄位雜湊演算法
                    ...(typeof kConfig.lValue === 'number' ? [{ label: translate('step4.report.l_value_label', 'l 值（l-多樣性）'), value: String(kConfig.lValue) }] : []),
                    ...(typeof kConfig.tValue === 'number' ? [{ label: translate('step4.report.t_value_label', 't 值（t-緊密度）'), value: String(kConfig.tValue) }] : []),
                    ...(kConfig.hashAlgorithm
                        ? [{
                            label: translate('step4.report.hash_algorithm_label', '識別欄位雜湊演算法'),
                            value: `${formatHashAlgorithmLabel(kConfig.hashAlgorithm)}${kConfig.hashSalted === true ? translate('step4.report.hash_salted_suffix', '（加鹽）') : kConfig.hashSalted === false ? translate('step4.report.hash_unsalted_suffix', '（未加鹽）') : ''}`
                        }]
                        : [])
                ]
                : [legacyParameterRow])
        ]
        : [
            { label: translate('step4.report.deid_technique', '去識別技術'), value: translate('step4.report.dp_value', '差分隱私化') },
            ...(hasDpUnnoisedColumns
                ? [{ label: translate('step4.report.dp_guarantee_label', '差分隱私保證'), value: translate('step4.report.dp_no_guarantee_value', '不具保證（含未加噪欄位）') }]
                : []),
            ...(dpConfig
                ? [
                    { label: `${translate('step4.report.accumulated_epsilon_label', '已累計 ε')}${epsilonScopeSuffix}`, value: formatEpsilonForDisplay(dpConfig.accumulatedEpsilon) },
                    { label: translate('step4.report.accumulated_delta_label', '已累計 δ'), value: String(dpConfig.accumulatedDelta) },
                    { label: translate('step4.report.default_delta_label', '預設 δ'), value: formatDeltaText(dpConfig.defaultDelta, 'step4.report.default_delta_zero', '0（未設定，純 ε-DP）') }
                ]
                : [legacyParameterRow])
        ];
    const attackParams = snapshot?.riskAttackParams;
    const riskAttackParamRowsList: { label: string; value: string }[] = attackParams
        ? [
            { label: translate('step4.report.iter_count_label', '指認性迭代次數'), value: String(attackParams.n_iter) },
            { label: translate('step4.report.ctrl_ratio_label', '控制組比例'), value: String(attackParams.ctrl_ratio) },
            { label: translate('step4.report.seed_label', '亂數種子'), value: String(attackParams.seed) },
            { label: translate('step4.report.subset_size_label', '連結性子集大小'), value: String(attackParams.n_subset) },
            { label: translate('step4.report.repeat_rounds_label', '重複實驗輪數'), value: String(attackParams.n_repeats) },
            { label: translate('step4.report.overlap_ratio_label', '跨輪重疊比例'), value: String(attackParams.overlap_ratio) }
        ]
        : [];
    // ★ 2026-10-28：資料預先處理（去識別化前的清洗）；舊紀錄沒有此項時不列
    const preprocessingRowsList: { label: string; value: string }[] = snapshot?.preprocessing
        ? (snapshot.preprocessing.length > 0
            ? snapshot.preprocessing.map((item) => ({ label: `${translate('step4.report.preprocess_label', '資料預先處理')}：${item.columnName}`, value: item.stepsText }))
            : [{ label: translate('step4.report.preprocess_label', '資料預先處理'), value: translate('step4.report.preprocess_none', '無') }])
        : [];
    // ★ 專家回饋 P-03：各項去識別化檢查分別標示結果；使用者沒選用的項目標示「未啟用（未檢查）」，不寫成通過；
    //   整體以未通過的項目為準。舊紀錄沒有 deidChecks，不列這一段。
    const deidCheckLabelMap: Record<DeidentificationCheck['key'], string> = {
        output: translate('step4.report.check_output', '輸出資料筆數大於 0'),
        k: translate('step4.report.check_k', 'k-匿名（每組至少 k 筆）'),
        l: translate('step4.report.check_l', 'l-多樣性'),
        t: translate('step4.report.check_t', 't-緊密度'),
        suppression: translate('step4.report.check_suppression', '刪除／遮蔽比例未超過上限'),
        budget: translate('step4.report.check_budget', '隱私預算未超過設定上限')
    };
    const deidChecks = snapshot?.deidChecks ?? [];
    const deidCheckResultText = (result: DeidentificationCheck['result']): string => result === 'passed'
        ? translate('step4.report.check_passed', '通過')
        : result === 'failed'
            ? translate('step4.report.check_failed', '未通過')
            : translate('step4.report.check_not_selected', '未啟用（未檢查）');
    const deidCheckRowsList: { label: string; value: string }[] = deidChecks.length > 0
        ? [
            ...deidChecks.map((checkItem) => ({ label: `${translate('step4.report.check_item_prefix', '檢查項目')}：${deidCheckLabelMap[checkItem.key]}`, value: deidCheckResultText(checkItem.result) })),
            {
                label: translate('step4.report.check_overall_label', '去識別化檢查整體'),
                value: deidChecks.some((checkItem) => checkItem.result === 'failed')
                    ? translate('step4.report.check_overall_failed', '未通過（以未通過的項目為準）')
                    : translate('step4.report.check_overall_passed', '已啟用的項目全部通過')
            }
        ]
        : [];
    // ★ 專家回饋 P-01／P-02：結論只適用「已設定去識別化處理的欄位」；原樣輸出的欄位列出來，由使用者自行確認是否為非隱私資料；
    //   風險評估的範圍同樣只含已納入評估的欄位，未納入評估的原樣輸出欄位一併列出。舊紀錄沒有 outputScope，不列這一段。
    const outputScope = snapshot?.outputScope;
    const joinColumnNames = (names: string[]): string => names.length > 0 ? names.join('、') : translate('step4.report.scope_none', '無');
    const outputScopeRowsList: { label: string; value: string }[] = outputScope
        ? [
            { label: translate('step4.report.scope_processed_label', '結論適用範圍（已設定去識別化處理的欄位）'), value: joinColumnNames(outputScope.processedColumns) },
            { label: translate('step4.report.scope_raw_label', '未經處理、原樣輸出的欄位'), value: `${joinColumnNames(outputScope.rawColumns)}${outputScope.rawColumns.length > 0 ? translate('step4.report.scope_raw_hint', '（本報告的檢測結論不涵蓋這些欄位，請自行確認是否為非隱私資料）') : ''}` },
            { label: translate('step4.report.scope_unevaluated_label', '未納入再識別風險評估的欄位'), value: joinColumnNames(outputScope.unevaluatedRawColumns) }
        ]
        : [];
    // ★ 專家回饋 P-06：差分隱私的逐欄資料變化（實用性指標，僅供參考）；K-匿名與舊紀錄沒有，不列這一段
    const dpUtility = snapshot?.dpUtility ?? null;
    const dpUtilityRowsList: { label: string; value: string }[] = dpUtility
        ? [
            ...dpUtility.columns.map((columnItem) => ({
                label: `${translate('step4.report.dp_utility_prefix', '資料變化')}：${columnItem.column}`,
                value: `${describeDpColumnUtility(columnItem)}（${translate('step4.report.dp_utility_level', '偏差程度')}：${DP_DEVIATION_LABELS[columnItem.level]}）`
            })),
            { label: translate('step4.report.dp_utility_note_label', '資料變化說明'), value: translate('step4.report.dp_utility_note', '逐欄比較處理前後，僅供參考，不代表資料能不能用；欄位之間的關聯（例如年齡與生日）未檢查。') }
        ]
        : [];
    // ★ 專家回饋 P-07：申報敏感度小於截斷寬度的欄位，實際保護力較宣稱低；沒有這類欄位與舊紀錄不列
    const dpEffectiveEpsilonRowsList: { label: string; value: string }[] = (snapshot?.dpEffectiveEpsilon ?? []).map((item) => ({
        label: `${translate('step4.report.dp_effective_epsilon_prefix', '有效 ε')}：${item.column}`,
        value: `ε ${formatEpsilonForDisplay(item.epsilon)} → ${translate('step4.report.dp_effective_epsilon_value', '有效 ε 約')} ${formatDpEffectiveEpsilon(item.effectiveEpsilon)}${translate('step4.report.dp_effective_epsilon_note', '（敏感度小於截斷範圍寬度，實際隱私損失高於設定值）')}`
    }));
    const privacyConfigRowsList = [...preprocessingRowsList, ...deidConfigRowsList, ...deidCheckRowsList, ...outputScopeRowsList, ...dpUtilityRowsList, ...dpEffectiveEpsilonRowsList, ...riskAttackParamRowsList];

    // ★ 2026-10-28：風險評估對象（評估欄位依據、間接識別、敏感欄位、族群條件、連結性分組）
    const riskTargets = snapshot?.riskTargets;
    const riskTargetRowsList: { label: string; value: string }[] = riskTargets
        ? [
            {
                label: translate('step4.report.risk_target_source', '評估欄位依據'),
                value: riskTargets.source === 'imported'
                    ? translate('step4.report.risk_target_source_imported', '依匯入的風險評估設定（與去識別化的欄位角色不同）')
                    : translate('step4.report.risk_target_source_derived', '依去識別化的欄位設定')
            },
            { label: translate('step4.report.risk_target_qi', '間接識別欄位'), value: riskTargets.quasiIdentifiers.join('、') || '—' },
            {
                label: translate('step4.report.risk_target_sensitive', '敏感欄位'),
                value: `${riskTargets.sensitive.join('、') || '—'}${riskTargets.sensitive.length > 1 ? translate('step4.report.risk_target_sensitive_rounds', '（逐一評估，取風險最高者）') : ''}`
            },
            { label: translate('step4.report.risk_target_subgroup', '評估對象'), value: riskTargets.subgroupLines.length > 0 ? riskTargets.subgroupLines.join('；') : translate('step4.report.risk_target_all', '全部資料') },
            {
                label: translate('step4.report.risk_target_linkability', '連結性攻擊分組'),
                value: riskTargets.linkability
                    ? `A：${riskTargets.linkability.A.join('、')}／B：${riskTargets.linkability.B.join('、')}`
                    : translate('step4.report.risk_target_linkability_auto', '系統自動分組')
            }
        ]
        : [];

    // 三、再識別風險：整體等級與 Step4 畫面同一算法（utils/complianceReport.ts）
    const attackRisks = snapshot?.attackRisks ?? null;
    const cap = snapshot?.cap ?? null;
    const isCapEvaluatedStatus = isCapEvaluated(cap);
    const overallRiskSummary = snapshot
        ? computeReportOverallRisk(attackRisks, {
            singling: translate('step4.risk.q_singling', '能否識別個人'),
            linkability: translate('step4.risk.q_linkability', '能否與其他資料連結'),
            sensitive: translate('step4.risk.q_sensitive', '能否推知敏感資料')
        })
        : null;
    const overallRiskDriverText = overallRiskSummary
        ? translate('step4.risk.overall_driver', '依各項風險中最高的一項判定：{{label}} {{value}}%', { label: overallRiskSummary.driver.label, value: (overallRiskSummary.driver.value * 100).toFixed(1) })
        : '';
    const isLegacyRiskEvaluated = !snapshot && Boolean(entry.singlingRisk) && entry.singlingRisk !== '未評估';
    const riskNotEvaluatedText = translate('step4.report.risk_not_evaluated', '未評估（尚未設定「敏感欄位」，本次已略過三攻擊與 CAP 風險評估）');

    const utility = snapshot?.utility;

    const renderKeyValueTable = (rowsList: { label: string; value: string }[]) => (
        <div style={{ border: '1px solid #d9d9d9', borderRadius: '4px', marginBottom: '20px', overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', color: '#000000', backgroundColor: '#ffffff' }}>
                <thead>
                    <tr style={{ backgroundColor: '#f1f5f9' }}>
                        <th style={{ borderBottom: '2px solid #d9d9d9', padding: '8px 12px', textAlign: 'left', width: '40%', fontSize: scaleFontSize(13) }}>{translate('step4.report.config_item_header', '設定項目')}</th>
                        <th style={{ borderBottom: '2px solid #d9d9d9', padding: '8px 12px', textAlign: 'left', fontSize: scaleFontSize(13) }}>{translate('step4.report.config_detail_header', '配置細節')}</th>
                    </tr>
                </thead>
                <tbody>
                    {rowsList.map((rowItem, rowIndexNumber) => (
                        <tr key={rowIndexNumber}>
                            <td style={{ borderBottom: '1px solid #e2e8f0', padding: '8px 12px', fontSize: scaleFontSize(13), color: '#333333', wordBreak: 'break-word' }}>{rowItem.label}</td>
                            <td style={{ borderBottom: '1px solid #e2e8f0', padding: '8px 12px', fontSize: scaleFontSize(13), color: '#333333', wordBreak: 'break-word' }}>{rowItem.value}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );

    return (
        <div id={containerId} ref={containerRef} data-testid="compliance-report-document" style={{ color: '#000000', backgroundColor: '#ffffff', borderRadius: '4px', fontFamily: 'sans-serif', overflow: 'hidden' }}>
            {/* 頂部深色品牌列，固定樣式不受畫面明／暗主題影響 */}
            <div className="pdf-page-break" style={{ background: '#1f2937', color: '#ffffff', padding: '14px 24px', fontSize: scaleFontSize(12), pageBreakInside: 'avoid' }}>
                {isNonCompliant
                    ? translate('step4.report.brand_bar_non_compliant', '通用去識別化與隱私保護系統 - 安全驗證檢測紀錄')
                    : translate('step4.report.brand_bar', '通用去識別化與隱私保護系統 - 隱私風險檢測報告')}
            </div>

            <div style={{ padding: '24px' }}>
                <div className="pdf-page-break" style={{ textAlign: 'center', marginBottom: '8px', pageBreakInside: 'avoid' }}>
                    <h2 style={{ margin: '12px 0 4px', color: isNonCompliant ? '#b91c1c' : '#000000', fontSize: scaleFontSize(21) }}>
                        {isUnassessed
                            ? translate('step4.report.header_unassessed', '隱私風險評估檢測紀錄（未完成風險評估）')
                            : isNonCompliant
                            ? translate('step4.report.header_non_compliant', '隱私風險評估檢測紀錄（未達標）')
                            : translate('step4.report.header', '隱私風險評估報告')}
                    </h2>
                    <div style={{ fontSize: scaleFontSize(12), color: '#555555' }}>
                        {translate('step4.report.cert_id', '報告編號:')} {entry.certificateId} ｜ {translate('step4.report.audit_time', '產出時間:')} {entry.auditTime}
                    </div>
                </div>
                {isNonCompliant && (
                    <div style={{ margin: '12px 0 4px', padding: '10px 14px', border: '1px solid #fca5a5', background: '#fef2f2', color: '#b91c1c', borderRadius: '4px', fontSize: scaleFontSize(13) }}>
                        {isUnassessed
                            ? translate('step4.report.unassessed_notice', '本次處理未完成風險評估，無法確認再識別風險，此紀錄僅供檢視與調整設定參考，不提供去識別化資料與 PDF 下載。')
                            : isUnmetDownloadAllowed
                                ? translate('step4.report.unmet_allowed_notice', '本次處理結果未達標：刪除比例超過設定上限（k、l／t 與風險評估皆通過）。因已選「仍產出」，資料經確認後可下載，惟檔名與注意事項已標明「未達標」，使用前請評估資料可用性。')
                                : translate('step4.report.non_compliant_notice', '本次處理結果未達標，此紀錄僅供檢視與調整設定參考，不提供去識別化資料與 PDF 下載。')}
                    </div>
                )}

                <h4 className="pdf-page-break" style={{ ...sectionHeadingStyle, marginTop: '20px', pageBreakInside: 'avoid' }}>一、 {translate('step4.report.info_title', '專案與檢測權限資訊')}</h4>
                {renderKeyValueTable(projectInfoRowsList)}

                <h4 className="pdf-page-break" style={{ ...sectionHeadingStyle, pageBreakInside: 'avoid' }}>二、 {translate('step4.report.privacy_config_title', '隱私強化處理配置')}</h4>
                {renderKeyValueTable(privacyConfigRowsList)}

                <h4 className="pdf-page-break" style={{ ...sectionHeadingStyle, pageBreakInside: 'avoid' }}>三、 {translate('step4.report.risk_title', '再識別風險量測結果')}</h4>
                {riskTargetRowsList.length > 0 && <div data-testid="compliance-report-risk-targets">{renderKeyValueTable(riskTargetRowsList)}</div>}
                <div className="pdf-page-break" data-testid="compliance-report-risk" style={{ marginBottom: '20px', pageBreakInside: 'avoid' }}>
                    {snapshot ? (
                        <>
                            {attackRisks ? (
                                <>
                                    <div style={keyValueRowStyle}><span>{translate('step4.report.singling_risk', '指認性風險 (Singling Out)：')}</span><span>{percentText(attackRisks.singling)}</span></div>
                                    {renderNoExcessNote(attackRisks.noExcess?.singling)}
                                    <div style={keyValueRowStyle}><span>{translate('step4.report.linkability_risk', '連結性風險 (Linkability)：')}</span><span>{percentText(attackRisks.linkability)}</span></div>
                                    {renderNoExcessNote(attackRisks.noExcess?.linkability)}
                                    <div style={keyValueRowStyle}><span>{translate('step4.report.inference_risk', '推斷性風險 (Inference)：')}</span><span>{percentText(attackRisks.inference)}</span></div>
                                    {renderNoExcessNote(attackRisks.noExcess?.inference)}
                                </>
                            ) : (
                                <div style={mutedTextStyle}>{riskNotEvaluatedText}</div>
                            )}
                            {snapshot.uniqueRecord && (
                                // ★ 2026-12-09 專家回函：補充指標，不列入通過判定
                                <div data-testid="compliance-report-unique-record" style={keyValueRowStyle}>
                                    <span>{translate('step4.report.unique_record_label', '保留欄位組合下的唯一紀錄比例：')}</span>
                                    <span>{describeUniqueRecordText(snapshot.uniqueRecord)}</span>
                                </div>
                            )}
                            {cap && isCapEvaluatedStatus ? (
                                <>
                                    <div style={keyValueRowStyle}><span>{translate('step4.report.cap_before_label', '處理前歸因機率 (CAP Before)：')}</span><span>{percentText(cap.cap_before)}</span></div>
                                    <div style={keyValueRowStyle}><span>{translate('step4.report.cap_after_label', '處理後歸因機率 (CAP After)：')}</span><span>{percentText(cap.cap_after)}</span></div>
                                    {typeof cap.cap_baseline_after === 'number' && typeof cap.cap_after_excess === 'number' && (
                                        <>
                                            <div style={keyValueRowStyle}><span>{translate('step4.report.cap_baseline_label', '隨機猜測基線（敏感欄位隨機重排後之 CAP）：')}</span><span>{percentText(cap.cap_baseline_after)}</span></div>
                                            <div style={keyValueRowStyle}><span>{translate('step4.report.cap_excess_label', '敏感資料推知風險（扣除隨機猜測基線）：')}</span><span>{percentText(cap.cap_after_excess)}</span></div>
                                        </>
                                    )}
                                    {typeof cap.cap_baseline_after === 'number' && cap.cap_after_excess === null && (
                                        <div style={keyValueRowStyle}><span>{translate('step4.report.cap_excess_label', '敏感資料推知風險（扣除隨機猜測基線）：')}</span><span>{translate('step4.report.cap_excess_not_applicable', '不適用（間接識別欄位幾乎每筆皆不同，以推斷性攻擊為準）')}</span></div>
                                    )}
                                </>
                            ) : (
                                <div style={mutedTextStyle}>
                                    {translate('step4.report.cap_not_evaluated', '未評估（間接識別碼或敏感欄位設定不足，或限定條件篩選後無資料）')}
                                    {cap?.message && (
                                        <div style={{ marginTop: '4px', fontSize: scaleFontSize(12) }}>
                                            {translate('step4.report.cap_backend_message_prefix', '後端回應原因：')}{cap.message}
                                        </div>
                                    )}
                                </div>
                            )}
                            {/* ★ 專家回饋 P-03：CAP 只是推斷風險的參考數據，不列入風險評估通過與否的判定 */}
                            {cap && isCapEvaluatedStatus && (
                                <div style={mutedTextStyle}>{translate('step4.report.cap_reference_note', 'CAP 為推斷風險的參考數據，不列入風險評估通過與否的判定；目前沒有公認的處理前後下降標準。')}</div>
                            )}
                            {overallRiskSummary && (
                                <div style={{ marginTop: '10px', padding: '12px', border: `1px solid ${overallRiskSummary.info.color}`, borderRadius: '6px' }}>
                                    <OverallRiskLevelPanel
                                        summary={overallRiskSummary}
                                        title={translate('step4.risk.overall_title', '整體風險等級')}
                                        driverText={overallRiskDriverText}
                                        textColor="#333333"
                                        mutedColor="#666666"
                                        trackColor="#e5e7eb"
                                    />
                                </div>
                            )}
                        </>
                    ) : isLegacyRiskEvaluated ? (
                        <>
                            <div style={keyValueRowStyle}><span>{translate('step4.report.singling_risk', '指認性風險 (Singling Out)：')}</span><span>{entry.singlingRisk}</span></div>
                            <div style={keyValueRowStyle}><span>{translate('step4.report.linkability_risk', '連結性風險 (Linkability)：')}</span><span>{entry.linkabilityRisk}</span></div>
                            <div style={keyValueRowStyle}><span>{translate('step4.report.inference_risk', '推斷性風險 (Inference)：')}</span><span>{entry.inferenceRisk}</span></div>
                            <div style={mutedTextStyle}>{translate('step4.report.legacy_cap_note', 'CAP 前後對比與整體風險等級：')}{notSavedText}</div>
                        </>
                    ) : (
                        <div style={mutedTextStyle}>{riskNotEvaluatedText}</div>
                    )}
                </div>

                <h4 className="pdf-page-break" style={{ ...sectionHeadingStyle, pageBreakInside: 'avoid' }}>四、 {translate('step4.report.utility_title', '資料效用與失真度評估')}</h4>
                <div className="pdf-page-break" data-testid="compliance-report-utility" style={{ marginBottom: '20px', pageBreakInside: 'avoid' }}>
                    {utility ? (
                        <>
                            {hasDpUnnoisedColumns && (
                                <div data-testid="compliance-report-dp-no-guarantee" style={{ ...mutedTextStyle, color: '#a8071a', fontWeight: 600 }}>
                                    {describeNoDpGuaranteeText(dpUnnoisedColumns)}
                                </div>
                            )}
                            <div style={keyValueRowStyle}>
                                <span>{isKAnonymity ? translate('step4.report.suppression', '資料紀錄抑制率：') : `${translate('step4.report.total_epsilon', '總消耗隱私預算 (Epsilon)：')}${epsilonScopeSuffix}`}</span>
                                <span>{isKAnonymity ? `${(utility.suppressionRatePercent ?? 0).toFixed(3)}%` : `${formatEpsilonForDisplay(utility.consumedEpsilon ?? 0)} ε`}</span>
                            </div>
                            {!isKAnonymity && typeof utility.consumedDelta === 'number' && (
                                <div style={keyValueRowStyle}>
                                    <span>{translate('step4.report.consumed_delta', '本次消耗 δ：')}</span><span>{formatDeltaText(utility.consumedDelta, 'step4.report.delta_zero', '0（純 ε-DP）')}</span>
                                </div>
                            )}
                            <div style={keyValueRowStyle}>
                                <span>{translate('step4.report.total_cols', '實際去識別數 / 總欄位數：')}</span><span>{utility.deidentifiedColumnsCount} / {utility.totalColumnsCount}</span>
                            </div>
                            {isKAnonymity && utility.fidelity && utility.fidelity.columnPairTrends === undefined && (
                                // ★ 2026-11-30（專家回饋 P-11 最終處置）：只剩「欄位分布相似度」，且只計處理後仍保留的欄位；
                                //   註明計算範圍並列出已移除（未納入）的欄位。
                                <>
                                    <div style={keyValueRowStyle}>
                                        <span>{translate('step4.report.fidelity_shapes', '欄位分布相似度：')}</span><span>{formatFidelityScore(utility.fidelity.columnShapes)}</span>
                                    </div>
                                    <div style={keyValueRowStyle}>
                                        <span>{translate('step4.report.fidelity_verdict_single', '資料實用性判定（≥ 0.75）：')}</span><span>{utility.fidelity.isPassed ? translate('step4.report.fidelity_pass', '達標') : translate('step4.report.fidelity_fail', '未達標')}</span>
                                    </div>
                                    <div style={mutedTextStyle}>{translate('step4.report.fidelity_scope_note', '註：資料實用性比較處理前後各欄位的值分布（欄位分布相似度），只計處理後資料仍保留的欄位；不評估欄位之間的關聯。已移除的欄位不會產生失真數值，不納入計算。')}</div>
                                    <div style={keyValueRowStyle} data-testid="fidelity-evaluated-columns">
                                        <span>{translate('step4.report.fidelity_evaluated_columns', '計算範圍（保留欄位）：')}</span>
                                        <span>{(utility.fidelity.evaluatedColumns ?? []).length > 0 ? (utility.fidelity.evaluatedColumns ?? []).join('、') : translate('step4.report.none', '無')}</span>
                                    </div>
                                    <div style={keyValueRowStyle} data-testid="fidelity-removed-columns">
                                        <span>{translate('step4.report.fidelity_removed_columns', '已移除、未納入計算的欄位：')}</span>
                                        <span>{(utility.fidelity.removedColumns ?? []).length > 0 ? (utility.fidelity.removedColumns ?? []).join('、') : translate('step4.report.none', '無')}</span>
                                    </div>
                                </>
                            )}
                            {isKAnonymity && utility.fidelity && utility.fidelity.columnPairTrends !== undefined && (
                                // 2026-11-30 之前的舊紀錄：當時為保真度三項指標（《合成資料技術指引 v1.5》，各 ≥ 0.75 為達標），維持原樣呈現，不重新判定
                                <>
                                    <div style={keyValueRowStyle}>
                                        <span>{translate('step4.report.fidelity_shapes', '欄位分布相似度：')}</span><span>{formatFidelityScore(utility.fidelity.columnShapes)}</span>
                                    </div>
                                    <div style={keyValueRowStyle}>
                                        <span>{translate('step4.report.fidelity_pairs', '欄位間相關性保留：')}</span><span>{utility.fidelity.columnPairTrends === null || utility.fidelity.columnPairTrends === undefined ? '—' : formatFidelityScore(utility.fidelity.columnPairTrends)}</span>
                                    </div>
                                    <div style={keyValueRowStyle}>
                                        <span>{translate('step4.report.fidelity_overall', '整體品質綜合分數：')}</span><span>{typeof utility.fidelity.overall === 'number' ? formatFidelityScore(utility.fidelity.overall) : '—'}</span>
                                    </div>
                                    <div style={keyValueRowStyle}>
                                        <span>{translate('step4.report.fidelity_verdict', '資料實用性判定（各 ≥ 0.75）：')}</span><span>{utility.fidelity.isPassed ? translate('step4.report.fidelity_pass', '達標') : translate('step4.report.fidelity_fail', '未達標')}</span>
                                    </div>
                                    {/* ★ 2026-10-16：註明實用性參考保真度判斷的依據 */}
                                    <div style={mutedTextStyle}>{translate('step4.report.fidelity_basis_note', '註：資料實用性以保真度評估，比較處理前後各欄位的分布、欄位之間的關聯及整體品質，三項分數皆達 0.75 以上即為達標。')}</div>
                                </>
                            )}
                        </>
                    ) : (
                        <div style={mutedTextStyle}>{translate('step4.report.legacy_utility_note', '抑制率／隱私預算與去識別欄位數：')}{notSavedText}</div>
                    )}
                    {typeof entry.inputRowCount === 'number' && (
                        <div style={keyValueRowStyle}>
                            <span>{translate('step4.report.row_stats', '資料筆數（輸入/刪除/輸出）：')}</span>
                            <span>{entry.inputRowCount.toLocaleString()} / {entry.deletedRowCount.toLocaleString()} / {entry.outputRowCount.toLocaleString()}</span>
                        </div>
                    )}
                </div>

                <h4 className="pdf-page-break" style={{ ...sectionHeadingStyle, pageBreakInside: 'avoid' }}>五、 {translate('step4.report.table_title', '欄位處置與技術對照表')}</h4>
                {/* ★ 2026-10-19 使用者反映：捲軸從表頭開始，應只對齊內容。改為表頭與內容分成兩個表格，
                    只有內容區可捲動；兩邊都保留捲軸寬度（scrollbarGutter: stable），欄寬才會上下對齊。PDF 輸出時不捲動。 */}
                <div style={{ border: '1px solid #d9d9d9', borderRadius: '4px', marginBottom: '20px', overflow: 'hidden' }}>
                    <div style={{ backgroundColor: '#f1f5f9', overflowY: 'hidden', scrollbarGutter: isExportingPdf ? 'auto' : 'stable' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', color: '#000000', backgroundColor: '#f1f5f9', tableLayout: 'fixed' }}>
                            <thead>
                                <tr style={{ backgroundColor: '#f1f5f9', pageBreakInside: 'avoid' }}>
                                    <th style={{ borderBottom: '2px solid #d9d9d9', padding: '8px 10px', color: '#000000', textAlign: 'left', background: '#f1f5f9', width: '40%' }}>{translate('step4.report.col_name', '欄位名稱')}</th>
                                    <th style={{ borderBottom: '2px solid #d9d9d9', padding: '8px 10px', color: '#000000', textAlign: 'left', background: '#f1f5f9', width: '30%' }}>{translate('step4.report.col_role', '隱私角色')}</th>
                                    <th style={{ borderBottom: '2px solid #d9d9d9', padding: '8px 10px', color: '#000000', textAlign: 'left', background: '#f1f5f9', width: '30%' }}>{translate('step4.report.col_tech', '套用去識別化技術')}</th>
                                </tr>
                            </thead>
                        </table>
                    </div>
                    <div data-testid="report-column-table-body" style={{ maxHeight: isExportingPdf ? 'none' : '240px', overflowY: isExportingPdf ? 'visible' : 'auto', scrollbarGutter: isExportingPdf ? 'auto' : 'stable' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', color: '#000000', backgroundColor: '#ffffff', tableLayout: 'fixed' }}>
                            <colgroup><col style={{ width: '40%' }} /><col style={{ width: '30%' }} /><col style={{ width: '30%' }} /></colgroup>
                            <tbody>
                                {(entry.columnsSnapshot || []).map((columnNameString) => {
                                    const { role, techText } = resolveReportColumnTechText(entry, columnNameString, translateText);
                                    const roleI18nKeyString = `step4.role.${role.toLowerCase().replace(/ /g, '_').replace(/-/g, '_')}`;
                                    return (
                                        <tr key={columnNameString} style={{ backgroundColor: '#ffffff', pageBreakInside: 'avoid', breakInside: 'avoid' }}>
                                            <td style={{ borderBottom: '1px solid #e2e8f0', padding: '8px 10px', color: '#000000', wordBreak: 'break-word' }}><b>{columnNameString}</b></td>
                                            <td style={{ borderBottom: '1px solid #e2e8f0', padding: '8px 10px', color: '#555555', wordBreak: 'break-word' }}>{translate(roleI18nKeyString, role)}</td>
                                            <td style={{ borderBottom: '1px solid #e2e8f0', padding: '8px 10px', color: '#555555', wordBreak: 'break-word' }}>{techText}</td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>

                <h4 className="pdf-page-break" style={{ ...sectionHeadingStyle, pageBreakInside: 'avoid' }}>六、 {translate('step4.report.measurement_note_title', '量測說明')}</h4>
                <div className="pdf-page-break" style={{ fontSize: scaleFontSize(12), color: '#555555', marginBottom: '20px', pageBreakInside: 'avoid' }}>
                    {attackRisks ? (
                        <div style={{ marginBottom: '4px' }}>
                            {translate('step4.report.measurement_note_attack', '三攻擊風險評估完成。指認性風險: {{singling}}, 連結性風險: {{linkability}}, 推斷性風險: {{inference}}。', {
                                singling: attackRisks.singling.toFixed(2),
                                linkability: attackRisks.linkability.toFixed(2),
                                inference: attackRisks.inference.toFixed(2)
                            })}
                        </div>
                    ) : isLegacyRiskEvaluated ? (
                        <div style={{ marginBottom: '4px' }}>
                            {translate('step4.report.measurement_note_attack', '三攻擊風險評估完成。指認性風險: {{singling}}, 連結性風險: {{linkability}}, 推斷性風險: {{inference}}。', {
                                singling: entry.singlingRisk,
                                linkability: entry.linkabilityRisk,
                                inference: entry.inferenceRisk
                            })}
                        </div>
                    ) : (
                        <div>{translate('step4.report.measurement_note_not_evaluated', '尚未設定「敏感欄位」，本次已略過三攻擊與 CAP 風險評估，故無量測結果可供說明。')}</div>
                    )}
                    {cap && isCapEvaluatedStatus && (
                        <div>
                            {translate('step4.report.measurement_note_cap', 'CAP 前後對比完成。處理前: {{before}}, 處理後: {{after}}。', {
                                before: cap.cap_before.toFixed(2),
                                after: cap.cap_after.toFixed(2)
                            })}
                        </div>
                    )}
                    {/* ★ 2026-10-28：後端回傳的處理與量測說明（套用的預設值、族群筆數、降級等），比照後端 /api/v1/report 的「量測說明」 */}
                    {(snapshot?.backendNotes || []).length > 0 && (
                        <div data-testid="compliance-report-backend-notes" style={{ marginTop: '6px' }}>
                            <div>{translate('step4.report.backend_notes_title', '系統處理說明：')}</div>
                            <ul style={{ margin: '2px 0 0', paddingLeft: '20px' }}>
                                {(snapshot?.backendNotes || []).map((noteText, noteIndex) => <li key={noteIndex}>{noteText}</li>)}
                            </ul>
                        </div>
                    )}
                </div>

                {/* 防篡改指紋與數位簽章（見 components/AuditIntegrityPanel） */}
                <AuditIntegrityPanel
                    entry={entry.id ? (entry as AuditLogItem) : undefined}
                    className="pdf-page-break"
                    style={{ textAlign: 'left', marginTop: '16px', borderTop: '1px dashed #d9d9d9', paddingTop: '12px', fontSize: scaleFontSize(12), color: '#888888', pageBreakInside: 'avoid', lineHeight: 1.7 }}
                />
            </div>
        </div>
    );
}
