/**
 * ============================================================================
 * 檔案名稱 (File): Step4_Result.tsx
 * 模組功能 (Description): 去識別化工作流第四步：結果展示、風險審計與憑證簽發組件 (整合真實後端 API 串接、全參數 Hash 監聽與 QI 泛化動態設定)
 * 專案名稱 (Project): Privacy Protection Toolkit
 * 規範對照: 符合開發規範 a) ~ e) 識別字命名原則
 * ============================================================================
 */

import { useState, useRef, useMemo, useEffect, useCallback } from 'react';
import type { ReactNode } from 'react';
import {
    Card, Row, Col, Table, Tag, Alert, Button,
    Modal, Segmented, Space, Progress, Spin, Steps, theme, App as AntdApp, Tooltip, Select, Checkbox, InputNumber
} from 'antd';
import {
    CheckCircleOutlined, CheckCircleFilled, DownloadOutlined,
    FileDoneOutlined, EyeOutlined, SafetyCertificateOutlined,
    ReloadOutlined, LoadingOutlined, LineChartOutlined, CloudUploadOutlined,
    WarningFilled, CloseCircleFilled, QuestionCircleOutlined
} from '@ant-design/icons';
import { useTranslation } from 'react-i18next';

import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { RISK_ATTACK_DEFAULT_PARAMS } from '../../utils/riskAssessment';
import { triggerBlobDownload } from '../../utils/blobDownload';
import type { DpStoreField } from '../../utils/pipelineConfig';
import type { KAnonymityQualityReport, DpQualityReport } from '../../api/apiService';

import { usePipelineRunner } from './usePipelineRunner';
import { confirmIfBackendBusy } from '../workspace/backendBusyConfirm';
import { PipelineElapsedText } from './PipelineElapsedText';
import BackendReportDetails from './BackendReportDetails';
import ComplianceReportDocument, { type ComplianceReportEntry } from '../../components/ComplianceReportDocument';
import { findRawPassthroughColumns, excludeColumnsDroppedByPreprocess } from '../../utils/datasetFieldConsistency';
import { buildDownloadFilenameSuffix, resolveDownloadPolicy } from '../../utils/downloadPolicy';
import { buildComplianceReportSnapshot, buildDeidentificationChecks, describeNoDpGuaranteeText, describeUniqueRecordText, extractDpEffectiveEpsilon, formatEpsilonForDisplay, isCapEvaluated, resolveComplianceStatus, resolveSensitiveGuessRisk } from '../../utils/complianceReport';
import { useAuthStore } from '../../store/useAuthStore';
import { describeNoExcess } from '../../utils/noExcessRisk';
import { RiskSummaryCard, UtilitySummaryCard, type RiskQuestionRow, type PlainCardColors } from '../../components/PlainResultSummary';
import { DpUtilityCard } from '../../components/DpUtilityCard';
import { DpDeviationReminder } from '../../components/DpDeviationReminder';
import { DpEffectiveEpsilonHint } from '../../components/DpEffectiveEpsilonHint';
import { classifyKAnonymityFidelity, resolveColumnTreatment, resolveReleaseDecision, pickExampleValue } from '../../utils/plainResultSummary';
import { computeOverallRiskLevel } from '../../utils/riskLevel';
import { useAuditStore } from '../../store/useAuditStore';
import { looksLikeQuasiIdentifierByName } from '../../utils/columnNameRole';
import { getDataUsageNotes, describeProcessingMethod, buildDataUsageNotesText, describeUnmetSuppressionWarning, type DataUsageNotesContext } from '../../utils/dataUsageNotes';

// ★ 2026-10-02：使用者要求暫不顯示「後端處理報告明細」（內容偏技術，一般使用者看了反而更混淆），
//   元件與單元測試保留，日後要恢復顯示把此旗標改回 true 即可。說明見專案文件「修改建議整理」。
const SHOW_BACKEND_REPORT_DETAILS = false;
import { evaluateComplianceValidity, buildPipelineAuditLogEntry } from './pipeline/pipelineResults';
import { BACKEND_ERROR_CODE_CATEGORY_MAP, DEBUG_ERRORS_LOCAL_STORAGE_KEY, buildFriendlyErrorDisplayNode, DEBUG_PANEL_ERROR_CODE_OPTIONS } from './backendErrorCatalog';
import { resolveKAnonymityGeneralizationTechKey } from '../../utils/kAnonymityTechLabel';

import { scaleFontSize } from '../../utils/fontScale';
import { formatFidelityPercent, FIDELITY_PASS_THRESHOLD } from '../../utils/kAnonymityFidelity';
import { printReportElement } from '../../utils/printReport';
const PDF_COMPILATION_DELAY_MS = 400;


// formatEpsilonForDisplay 移至 utils/complianceReport.ts（合規報告元件共用）




export default function Step4_Result(): React.ReactElement
{
    const { token } = theme.useToken();
    const isDarkModeActiveStatus = token.colorBgContainer !== '#ffffff';
    const { t: translate } = useTranslation();
    const { message: messageApi, modal: modalApi } = AntdApp.useApp();


    const datasetColumnsListArray = useWorkspaceStore((state) => state.columns);
    const previewDataRowsListArray = useWorkspaceStore((state) => state.previewData);

    const currentPrivacyModeTypeStr = useWorkspaceStore((state) => state.privacyMode);
    const currentKValueNumber = useWorkspaceStore((state) => state.kValue);
    const currentLValueNumber = useWorkspaceStore((state) => state.lValue);
    const currentTValueNumber = useWorkspaceStore((state) => state.tValue);
    // ★ 使用者反映：純 K-匿名模式不一定需要 l-多樣性／t-緊密度檢測，若未於 Step3 開啟對應開關，
    //   組裝設定檔時不應送出 l／t 欄位——依交付文件之後端行為，設定檔未提供 l/t 即不執行該項檢測。
    const isEnableLDiversityStatus = useWorkspaceStore((state) => state.enableLDiversity);
    const isEnableTClosenessStatus = useWorkspaceStore((state) => state.enableTCloseness);
    const currentMaxSuppressionNumber = useWorkspaceStore((state) => state.maxSuppression);
    const currentSuppressionMethodStr = useWorkspaceStore((state) => state.suppressionMethod);
    // ★ 使用者反映（2026-09-23）：cell_fill（值抑制填法 star／missing）僅在抑制方式為「值抑制」
    //   時才有作用，先前前端從未讀取／送出這個值，後端只能默默套用內建預設 (star)。這裡讀取 Step3
    //   新增的選單狀態，並在下方組裝 K-匿名 apiOptions／configObject 時，僅於「值抑制」模式才送出。
    const currentCellFillMethodStr = useWorkspaceStore((state) => state.cellFillMethod);
    const currentLimitExceededActionStr = useWorkspaceStore((state) => state.limitExceededAction);
    const budgetLimitEpsilonValue = useWorkspaceStore((state) => state.budgetLimitEpsilon);
    const globalTargetDeltaValue = useWorkspaceStore((state) => state.targetDelta);
    // ★ 使用者反映：config_dp.json 之 accumulated_epsilon／accumulated_delta 為「跨批次累計」值，
    //   先前每次執行皆固定送出 0，等同從未真正累計。此處讀取上次執行後留存之累計值作為本次執行前基準，
    //   執行成功後再依本次消耗更新（見下方 dpAccumulatedEpsilon／dpAccumulatedDelta 更新邏輯）。
    const dpAccumulatedEpsilonValue = useWorkspaceStore((state) => state.dpAccumulatedEpsilon);
    const dpAccumulatedDeltaValue = useWorkspaceStore((state) => state.dpAccumulatedDelta);

    const currentDpFieldsListArray = useWorkspaceStore((state) => state.dpFields);
    const currentPreprocessingRulesMapDict = useWorkspaceStore((state) => state.preprocessingRules);
    const columnPrivacyRolesMapDict = useWorkspaceStore((state) => state.columnRoles);
    

    const currentDatasetFileNameString = useWorkspaceStore((state) => state.fileName);


    const rawKAnonymityFields = useWorkspaceStore((state: unknown) => (state as { kAnonymityFields?: Record<string, unknown>[] }).kAnonymityFields);
    const kAnonymityFieldsList = useMemo(() => rawKAnonymityFields || [], [rawKAnonymityFields]);

    const rawKAnonymityHierarchies = useWorkspaceStore((state: unknown) => (state as { kAnonymityHierarchies?: Record<string, unknown>[] }).kAnonymityHierarchies);
    const kAnonymityHierarchiesList = useMemo(() => rawKAnonymityHierarchies || [], [rawKAnonymityHierarchies]);


    
    // 畫面專用 state（錯誤卡片測試面板、預覽檢視切換、報告視窗、PDF 匯出）
    // ★ 新增：錯誤卡片測試面板下拉選單目前選擇的錯誤碼，預設選第一個。
    const [debugSelectedErrorCodeStr, setDebugSelectedErrorCodeStr] = useState<string>(DEBUG_PANEL_ERROR_CODE_OPTIONS[0].code);
    const [previewViewMode, setPreviewViewMode] = useState<'masked' | 'original'>('masked');
    const [isReportModalVisibleStatus, setIsReportModalVisibleStatus] = useState<boolean>(false);
    const [isExportingPdfStatus, setIsExportingPdfStatus] = useState<boolean>(false);
    // ★ 2026-10-08 諮詢會：下載前先顯示「資料使用注意事項」，可勾選一併下載成文字檔交給資料使用方
    const [isUsageNotesModalOpenStatus, setIsUsageNotesModalOpenStatus] = useState<boolean>(false);
    // ★ 專家回饋 P-09：未達標放行時，下載前要勾選「我了解此資料未達標」；每次開視窗都重新勾
    const [isUnmetAcknowledgedStatus, setIsUnmetAcknowledgedStatus] = useState<boolean>(false);

    const pdfReportContainerRef = useRef<HTMLDivElement>(null);
    const simulationLogsEndRef = useRef<HTMLDivElement>(null);


    const actualProcessedColumnsList = useMemo(
        () => {
            if (datasetColumnsListArray && datasetColumnsListArray.length > 0) {
                return datasetColumnsListArray.map(col => col.replace(/^[\uFEFF\u200B]+/, '').trim());
            }
            if (kAnonymityFieldsList && kAnonymityFieldsList.length > 0) {
                return kAnonymityFieldsList.map((fieldItem: unknown) => (fieldItem as { name: string }).name).filter(Boolean).map(col => col.replace(/^[\uFEFF\u200B]+/, '').trim());
            }
            return [];
        }, 
        [datasetColumnsListArray, kAnonymityFieldsList]
    );

    // ★ 2026-12-09 專家回函：差分隱私保證的是整份輸出；有欄位未加噪（含雜湊）時，整份輸出不具保證，
    //   摘要不再單獨強調 ε，改標示「不具差分隱私保證」。與歷史紀錄用同一算法（resolveDpUnnoisedColumns）。
    const dpUnnoisedColumnsList = useMemo(
        () => currentPrivacyModeTypeStr === 'differential-privacy'
            ? findRawPassthroughColumns(
                (currentDpFieldsListArray || []).filter((field: DpStoreField) => field.enabled).map((field: DpStoreField) => field.fieldName),
                // 前處理「刪除整欄」的欄位不會出現在輸出，不算未加噪（與處理紀錄的欄位快照一致）
                excludeColumnsDroppedByPreprocess(actualProcessedColumnsList, currentPreprocessingRulesMapDict)
            )
            : [],
        [currentPrivacyModeTypeStr, currentDpFieldsListArray, actualProcessedColumnsList, currentPreprocessingRulesMapDict]
    );

    const sampleRawDataRowsList = useMemo(
        () => previewDataRowsListArray && previewDataRowsListArray.length > 0
            ? previewDataRowsListArray.slice(0, 10)
            : [],
        [previewDataRowsListArray]
    );



    const getCalculatedRole = useCallback(
        (targetColumnNameString: string) =>
        {
            const cleanColName = targetColumnNameString.replace(/^[\uFEFF\u200B]+/, '').trim();
            const lowerCaseColumnNameString = cleanColName.toLowerCase();

            // \u2605 \u512A\u5148\u6BD4\u5C0D kAnonymityFieldsList \u2014 \u6B64\u6E05\u55AE\u8207 runFullPipeline \u5BE6\u969B\u7D44\u88DD\u9001\u5F80\u5F8C\u7AEF config \u4E4B
            //   columnsMap \u70BA\u540C\u4E00\u8CC7\u6599\u4F86\u6E90\uFF0C\u907F\u514D\u8207 columnRoles (\u53EF\u80FD\u672A\u540C\u6B65\u66F4\u65B0) \u4E0D\u4E00\u81F4\uFF0C\u5C0E\u81F4\u8AA4\u5224\u70BA\u672A\u53BB\u8B58\u5225
            const matchedKAnonymityFieldItem = kAnonymityFieldsList.find((fieldItem: unknown) => {
                const fieldRecord = fieldItem as Record<string, unknown>;
                return fieldRecord && typeof fieldRecord.name === 'string' && fieldRecord.name.replace(/^[\uFEFF\u200B]+/, '').trim() === cleanColName;
            }) as Record<string, unknown> | undefined;

            const rawConfiguredRoleNameString = (
                (matchedKAnonymityFieldItem?.role as string) || columnPrivacyRolesMapDict[cleanColName] || ''
            ).toLowerCase();
            // ★ 修正：與 cleanColName 同樣先去除 BOM／前後空白再比對，避免欄位名稱帶有
            //   UTF-8 BOM（常見於 Excel 匯出之 CSV 第一欄）時，永遠比對不到對應的 DP 欄位設定。
            const stripLeadingBomAndZeroWidthSpace = (rawTextValue: string): string => {
                let resultTextValue = rawTextValue;
                while (resultTextValue.length > 0 && (resultTextValue.charCodeAt(0) === 0xFEFF || resultTextValue.charCodeAt(0) === 0x200B)) {
                    resultTextValue = resultTextValue.slice(1);
                }
                return resultTextValue.trim();
            };
            const targetDpFieldConfigItem = currentDpFieldsListArray?.find(
                fieldItemRecord => stripLeadingBomAndZeroWidthSpace(fieldItemRecord.fieldName) === cleanColName
            );
            const matchedIdentifierMaskStrategyString = (matchedKAnonymityFieldItem?.maskStrategy as string) || '';

            // ★ 使用者反映（2026-09-30）：差分隱私模式的結果預覽標籤一直顯示「敏感欄位／間接識別」，而非
            //   差分隱私的「加噪／保留」。原因是 DP 的 Step2 會把已啟用欄位寫入 columnRoles 為 sensitive
            //   （數值型）／quasi_identifier（類別型），下方依序比對角色時提早回傳，永遠走不到 DP 分支；
            //   合規報告也因此把沒啟用、實際保留原值的姓名等欄位標成「直接識別／完全遮蔽」。差分隱私模式
            //   只依「Step2 是否啟用該欄位」判斷（與實際送給後端加噪的 column_budgets 條件一致）：
            //   啟用 → 加噪；未啟用 → 保留（未處理，輸出檔內為原始值，以金色標籤提醒）。
            if (currentPrivacyModeTypeStr === 'differential-privacy')
            {
                if (targetDpFieldConfigItem && targetDpFieldConfigItem.enabled)
                    return { role: 'DP Sensitive', tagColor: 'purple', maskStrategy: matchedIdentifierMaskStrategyString };
                return { role: 'Retained', tagColor: 'gold', maskStrategy: matchedIdentifierMaskStrategyString };
            }

            if (rawConfiguredRoleNameString.includes('identifier') && !rawConfiguredRoleNameString.includes('quasi'))
                return { role: 'Identifier', tagColor: 'magenta', maskStrategy: matchedIdentifierMaskStrategyString };

            if (rawConfiguredRoleNameString.includes('quasi') || rawConfiguredRoleNameString === 'qi')
                return { role: 'Quasi-identifier', tagColor: 'orange', maskStrategy: matchedIdentifierMaskStrategyString };

            // ★ 修正：「非敏感」(non-sensitive) 字串本身也包含 "sensitive" 子字串，先前用
            //   .includes('sensitive') 判斷會把使用者明明選的是「非敏感」欄位誤判成「敏感」，
            //   導致 K-匿名模式報告顯示錯誤角色標籤；差分隱私模式下更嚴重——只要該欄位名稱
            //   曾在 K-匿名步驟被設定過角色（哪怕是切換模式前的舊資料），就會在這裡被攔截，
            //   永遠不會走到下面差分隱私專屬的判斷邏輯，造成「實際去識別數」在 DP 模式恆為 0。
            //   比照上面 quasi-identifier／identifier 的排除寫法，加上 !includes('non') 即可修正。
            if (rawConfiguredRoleNameString.includes('sensitive') && !rawConfiguredRoleNameString.includes('non'))
                return { role: 'Sensitive', tagColor: 'purple', maskStrategy: matchedIdentifierMaskStrategyString };

            const isExplicitIdentifierMatched = /(^|_)(id|card_id|sn|person_sn|nric|phone|email|name|ssn)($|_)/i.test(lowerCaseColumnNameString);

            if (isExplicitIdentifierMatched)
                return { role: 'Identifier', tagColor: 'magenta', maskStrategy: matchedIdentifierMaskStrategyString };

            // ★ 專家回饋 P-18：英文關鍵字改為整個單字才算（marriage_cd 不再因含有 age 被標成間接識別碼）
            if (looksLikeQuasiIdentifierByName(lowerCaseColumnNameString))
                return { role: 'Quasi-identifier', tagColor: 'orange', maskStrategy: matchedIdentifierMaskStrategyString };

            return { role: 'Non-sensitive', tagColor: 'blue', maskStrategy: matchedIdentifierMaskStrategyString };
        },
        [columnPrivacyRolesMapDict, currentDpFieldsListArray, currentPrivacyModeTypeStr, kAnonymityFieldsList]
    );

    // ★ 使用者反映（2026-09-22）：「實際去識別數 / 總欄位數」計算錯誤，例如應為 6 卻顯示 7。
    //   根本原因：先前的計算方式只要欄位「角色」被設為 Identifier／Quasi-identifier 就計入，
    //   但角色只是使用者在 Step2 的「分類」，不代表後端真的會對該欄位套用任何遮蔽／泛化——
    //   例如：
    //     - Identifier 欄位的「遮蔽策略」欄位預設值是 'none'（新增欄位時的預設，見
    //       KAnonymityMapping.tsx addField 之 maskStrategy: 'none'），使用者若忘記另外選一個
    //       實際的遮蔽方式，這欄實際上完全不會被送到後端做任何處理（比對 runFullPipeline 組
    //       config 時的判斷：`matchedField.maskStrategy && matchedField.maskStrategy !== 'none'`
    //       才會寫入 strategy），畫面卻仍把它算進「已去識別」。
    //     - 類別型（categorical）Quasi-identifier 選擇「依分類樹泛化」(genStrategy==='tree')
    //       時，若使用者尚未在 Step2「泛化階層對照」分頁實際填寫該欄位的階層對照表，後端收不到
    //       generalization_matrices 對應項目，同樣不會產生任何泛化效果。
    //   下面 isColumnActuallyDeidentifiedFn 比照 runFullPipeline 實際組 K-匿名化 config 時的
    //   判斷條件（見下方 runFullPipeline 之 columnsMap／generalizationHierarchiesMap／
    //   generalizationMatricesMap 組裝邏輯），只有「真的會被送到後端做遮蔽或泛化」的欄位才計入，
    //   確保這裡顯示的數字與實際送出的設定檔一致。
    const isColumnActuallyDeidentifiedFn = useCallback(
        (columnNameString: string): boolean => {
            const cleanColName = columnNameString.replace(/^[\uFEFF\u200B]+/, '').trim();
            const matchedField = kAnonymityFieldsList.find((fieldItem: unknown) => {
                const fieldRecord = fieldItem as Record<string, unknown>;
                return fieldRecord && typeof fieldRecord.name === 'string' && fieldRecord.name.replace(/^[\uFEFF\u200B]+/, '').trim() === cleanColName;
            }) as Record<string, unknown> | undefined;

            const { role: calculatedRoleNameString } = getCalculatedRole(columnNameString);

            if (calculatedRoleNameString === 'Identifier') {
                // 對齊 runFullPipeline：唯有實際選了非 'none' 的遮蔽策略，後端才會真的處理該欄位。
                const maskStrategyValue = matchedField?.maskStrategy as string | undefined;
                return !!(maskStrategyValue && maskStrategyValue !== 'none');
            }

            // ★ 2026-10-28：非敏感欄位選全遮蔽／部分遮蔽／雜湊／清空／刪除時，後端確實會處理該欄位
            if (calculatedRoleNameString === 'Non-sensitive' || calculatedRoleNameString === 'Sensitive') {
                const nonIdentifierStrategy = String(matchedField?.maskStrategy || '');
                return calculatedRoleNameString === 'Non-sensitive'
                    ? ['remove', 'mask', 'partial', 'hash', 'clear'].includes(nonIdentifierStrategy)
                    : nonIdentifierStrategy === 'remove';
            }

            if (calculatedRoleNameString === 'Quasi-identifier') {
                if (!matchedField) return false;
                const colType = String(matchedField.type) || 'string';
                const genStrategyValue = matchedField.genStrategy as string | undefined;

                if (colType === 'numeric') {
                    if (genStrategyValue === 'custom_bins') {
                        const rawCustomBinsList = matchedField.customBins as unknown[] | undefined;
                        return Array.isArray(rawCustomBinsList) && rawCustomBinsList.length > 0;
                    }
                    if (genStrategyValue === 'rounding') {
                        const roundingUnitValue = typeof matchedField.genParam === 'number' ? matchedField.genParam : Number(matchedField.genParam);
                        return Number.isFinite(roundingUnitValue) && roundingUnitValue > 0;
                    }
                    return false;
                }

                if (colType === 'temporal') {
                    if (genStrategyValue === 'time_rounding') return true;
                    if (genStrategyValue === 'time_range') {
                        const rawTimeRangeBinsList = matchedField.customBins as unknown[] | undefined;
                        return Array.isArray(rawTimeRangeBinsList) && rawTimeRangeBinsList.length > 0;
                    }
                    return false;
                }

                if (colType === 'string') {
                    return genStrategyValue === 'prefix' || genStrategyValue === 'length';
                }

                if (colType === 'categorical') {
                    if (genStrategyValue !== 'tree') return false;
                    return kAnonymityHierarchiesList.some((h: unknown) => {
                        const hierarchyRecord = h as Record<string, unknown>;
                        const hFieldNameCleaned = (hierarchyRecord.fieldName as string || '').replace(/^[\uFEFF\u200B]+/, '').trim();
                        if (hFieldNameCleaned !== cleanColName) return false;
                        const mappings = hierarchyRecord.mappings as unknown[][];
                        if (!Array.isArray(mappings)) return false;
                        return mappings.some((row: unknown) => {
                            const rowArray = row as string[];
                            return Array.isArray(rowArray) && rowArray.length > 0 && rowArray[0] && typeof rowArray[0] === 'string' && rowArray[0].trim() !== '';
                        });
                    });
                }

                return false;
            }

            return false;
        },
        [kAnonymityFieldsList, kAnonymityHierarchiesList, getCalculatedRole]
    );

    // ★ 2026-10-05：間接識別欄位實際套用的泛化技術代碼（合規報告對照表與稽核憑證共用）。
    //   原本對照表一律寫「區間/時間泛化」，例如字串型「婚姻」選「字串前後綴」也被標成區間/時間泛化。
    const resolveQiGeneralizationTechKey = useCallback(
        (columnNameString: string): string => {
            const cleanColName = columnNameString.replace(/^[\uFEFF\u200B]+/, '').trim();
            const matchedField = kAnonymityFieldsList.find((fieldItem: unknown) => {
                const fieldRecord = fieldItem as Record<string, unknown>;
                return fieldRecord && typeof fieldRecord.name === 'string' && fieldRecord.name.replace(/^[\uFEFF\u200B]+/, '').trim() === cleanColName;
            }) as Record<string, unknown> | undefined;
            return resolveKAnonymityGeneralizationTechKey(matchedField, isColumnActuallyDeidentifiedFn(columnNameString));
        },
        [kAnonymityFieldsList, isColumnActuallyDeidentifiedFn]
    );

    // 實際去識別欄位數：K-匿名化計入「確實會被送到後端套用遮蔽或泛化」之 Identifier／
    // Quasi-identifier 欄位，差分隱私計入已套用加噪 (DP Sensitive) 之欄位。
    const deidentifiedColumnsCountValue = useMemo(
        () => actualProcessedColumnsList.filter((columnNameString) => {
            if (currentPrivacyModeTypeStr === 'differential-privacy') {
                // ★ 使用者反映（2026-09-29）：DP 模式「實際去識別數」恆為 0。先前靠 getCalculatedRole
                //   回傳 'DP Sensitive' 判斷，但 DP 的 Step2 會把已啟用欄位寫入 columnRoles 為
                //   sensitive（數值型）／quasi_identifier（類別型），getCalculatedRole 依序先比對到
                //   Sensitive／Quasi-identifier 就提早回傳，永遠走不到 DP 專屬分支。改為直接以實際送給
                //   後端加噪的依據——DP 欄位清單中「已啟用」的欄位——計數，與 runFullPipeline 組
                //   column_budgets 的條件（field.enabled）一致。
                const cleanColName = columnNameString.replace(/^[\uFEFF\u200B]+/, '').trim();
                return (currentDpFieldsListArray || []).some((field: DpStoreField) =>
                    field.enabled && String(field.fieldName || '').replace(/^[\uFEFF\u200B]+/, '').trim() === cleanColName
                );
            }
            return isColumnActuallyDeidentifiedFn(columnNameString);
        }).length,
        [actualProcessedColumnsList, currentDpFieldsListArray, currentPrivacyModeTypeStr, isColumnActuallyDeidentifiedFn]
    );

    // ★ 2026-10-06：原「未計入欄位與原因」清單（nonDeidentifiedColumnsDetailList）已由可用性卡片的
    //   「查看每個欄位怎麼處理」取代（utils/plainResultSummary.ts 的 resolveColumnTreatment），故移除。

    // 去識別化／風險評估的執行流程與結果 state 見 usePipelineRunner.ts
    const {
        apiReport,
        processedCsvBlob,
        realMaskedDataRows,
        previewParseDiagnosticText,
        capReportData,
        datasetRowStatsData,
        kAnonymityFidelityData,
        dpUtilityData,
        attackSimulationMetricsData,
        auditMetadataObject,
        highCardinalitySensitiveWarningInfo,
        forceRunHighCardinalitySensitiveFieldsStatus,
        setForceRunHighCardinalitySensitiveFieldsStatus,
        setSensitiveBinWidthOverridesMap,
        sensitiveBinWidthOverridesMap,
        pipelineFailedMessage,
        setPipelineFailedMessage,
        isPipelineCalculatingStatus,
        currentPipelinePhaseType,
        calculationProgressValue,
        systemSimulationLogsList,
        uploadProgressText,
        pipelineStartedAtMs,
        isPipelineCanceledStatus,
        runFullPipeline,
        handleCancelPipeline
    } = usePipelineRunner({ actualProcessedColumnsList, getCalculatedRole, resolveQiGeneralizationTech: resolveQiGeneralizationTechKey, deidentifiedColumnsCount: deidentifiedColumnsCountValue });
    // ★ 2026-10-02：本次憑證的防篡改指紋與數位簽章（簽發時寫入稽核紀錄，見 usePipelineRunner）
    const currentAuditLogEntry = useAuditStore((state) => state.auditLogs.find((logItem) => logItem.certificateId === auditMetadataObject.certificateId));

    // ★ 修正：使用者對照瀏覽器開發者工具的實際後端回應後發現，「脫敏結果預覽對照」在
    //   「K-匿名化後資料／差分隱私加噪後資料」檢視下，表格欄位（姓名、身分證號、生日等
    //   Identifier 角色欄位）與後端實際回傳的 CSV 完全對不上——後端對 Identifier 欄位是直接
    //   「整欄移除」而非留空，但先前這裡的欄位清單一律用 actualProcessedColumnsList（即
    //   Step1 上傳時的「原始資料集全部欄位」），導致畫面上多顯示出 3 個後端根本沒回傳、
    //   徹頭徹尾是空白的假欄位，容易誤以為是資料遺失或程式出錯。正確做法：「遮罩後」檢視應
    //   改以實際解析到的 realMaskedDataRows（即後端回傳的 processedCsvBlob 解析結果）之
    //   欄位鍵值為準，畫面上有幾欄就是後端真的回傳幾欄；「原始明文資料」檢視則維持顯示
    //   Step1 上傳時的全部原始欄位（該檢視本來就應完整呈現原始資料，兩者用途不同、不可
    //   混用同一份欄位清單）。
    const maskedPreviewColumnNamesList = useMemo(
        () => realMaskedDataRows.length > 0 ? Object.keys(realMaskedDataRows[0]) : actualProcessedColumnsList,
        [realMaskedDataRows, actualProcessedColumnsList]
    );

    // ★ 2026-10-02 修正：預覽表格原本以 rowKey = JSON.stringify(整列) 當 key，K-匿名／泛化後常有多列內容
    //   完全相同（例如同一等價類），產生重複 key；React 依 key 比對時會把舊列殘留在畫面上，
    //   「去識別化後 ↔ 原始明文」來回切換後列數越疊越多、兩種檢視的列混在一起。
    //   改為依「檢視模式 + 列序」產生唯一 key（另以 Table key 強制切換時重新掛載）。
    //   __previewRowKey 不在 columns 內，不會顯示成欄位。
    const PREVIEW_ROW_KEY_FIELD = '__previewRowKey';
    const previewTableDataRowsList = useMemo(
        () => (previewViewMode === 'masked' ? realMaskedDataRows : sampleRawDataRowsList)
            .map((rowRecordItem, rowIndexNumber) => ({ ...rowRecordItem, [PREVIEW_ROW_KEY_FIELD]: `${previewViewMode}-${rowIndexNumber}` })),
        [previewViewMode, realMaskedDataRows, sampleRawDataRowsList]
    );



    useEffect(() => { if (simulationLogsEndRef.current) simulationLogsEndRef.current.scrollIntoView({ behavior: 'smooth' }); }, [systemSimulationLogsList]);

    const kReport = currentPrivacyModeTypeStr === 'k-anonymity' ? (apiReport as KAnonymityQualityReport) : null;
    const dpReport = currentPrivacyModeTypeStr === 'differential-privacy' ? (apiReport as DpQualityReport) : null;
    const isComplianceValidStatus = evaluateComplianceValidity(currentPrivacyModeTypeStr, apiReport, budgetLimitEpsilonValue);

    // ★ 2026-10-06 使用者要求：等級只給一個統一結果（三攻擊＋敏感資料猜中取最高）。
    //   CAP 改用「扣除亂猜基線」後的值（utils/capBaseline.ts）：原始 CAP 下限就是最常見敏感值的佔比，
    //   直接比門檻幾乎永遠不通過。舊快取沒有扣除值時該項不納入判定（★ 2026-11-04 等級改為通過／不通過）。
    //   （2026-10-08：判定與取值改用 utils/complianceReport.ts，與合規報告／歷史紀錄共用）
    const isCapEvaluatedStatus = isCapEvaluated(capReportData);
    // ★ 2026-10-06 白話版：三個問題。「猜出敏感資料」取推斷性攻擊與扣除基線後 CAP 的較高者（兩者都在問同一件事）。
    const riskQuestionSinglingText = translate('step4.risk.q_singling', '能否識別個人');
    const riskQuestionLinkabilityText = translate('step4.risk.q_linkability', '能否與其他資料連結');
    const riskQuestionSensitiveText = translate('step4.risk.q_sensitive', '能否推知敏感資料');
    const sensitiveGuessRiskValue = resolveSensitiveGuessRisk(attackSimulationMetricsData?.inference.risk);
    const overallRiskSummary = computeOverallRiskLevel([
        { label: riskQuestionSinglingText, value: attackSimulationMetricsData?.singling.risk },
        { label: riskQuestionLinkabilityText, value: attackSimulationMetricsData?.linkability.risk },
        { label: riskQuestionSensitiveText, value: sensitiveGuessRiskValue },
    ]);
    // ★ 2026-10-02：已跑完但未達合規標準時，不提供下載（CSV／PDF），報告與按鈕字樣也不再稱「合規」
    // ★ 2026-11-06：合規改為一併看風險評估——風險不通過＝未達合規標準、未評估＝未完成風險評估，兩者都不提供下載
    const resultComplianceStatus = resolveComplianceStatus(isComplianceValidStatus, overallRiskSummary);
    const isResultUnassessedStatus = !pipelineFailedMessage && Boolean(apiReport) && resultComplianceStatus === 'unassessed';
    const isResultNonCompliantStatus = !pipelineFailedMessage && Boolean(apiReport) && resultComplianceStatus !== 'passed';
    // ★ 專家回饋 P-09：只有「抑制率超過上限」且使用者選了「仍產出」時，未達標的資料才可下載（需勾選確認、檔名與注意事項標明未達標）；
    //   k／l／t 未達標、輸出 0 筆、風險未評估或不通過、差分隱私一律仍不提供下載。判定見 utils/downloadPolicy.ts。
    const downloadDecision = resolveDownloadPolicy({
        privacyMode: currentPrivacyModeTypeStr,
        limitExceededAction: currentLimitExceededActionStr,
        complianceStatus: resultComplianceStatus,
        checks: buildDeidentificationChecks({ privacyMode: currentPrivacyModeTypeStr, kReport, dpReport, lRequested: isEnableLDiversityStatus, tRequested: isEnableTClosenessStatus, maxSuppressionPercent: currentMaxSuppressionNumber ?? 20, budgetLimitEpsilon: budgetLimitEpsilonValue }),
        isRiskAssessmentPassed: overallRiskSummary?.info.level === 1
    });
    const isUnmetDownloadAllowedStatus = isResultNonCompliantStatus && downloadDecision === 'allowed_unmet';
    const isDownloadBlockedStatus = isResultNonCompliantStatus && !isUnmetDownloadAllowedStatus;
    const downloadFilenameSuffix = buildDownloadFilenameSuffix(isUnmetDownloadAllowedStatus ? downloadDecision : 'allowed');
    const unmetSuppressionInfo = isUnmetDownloadAllowedStatus && kReport
        ? { ratePercent: kReport.suppression_rate_percent, limitPercent: currentMaxSuppressionNumber ?? 20 }
        : null;
    const nonCompliantDownloadBlockedText = isResultUnassessedStatus
        ? translate('step4.btn.unassessed_blocked', '未完成風險評估，無法下載。請回上一步設定風險評估欄位後重新計算。')
        : translate('step4.btn.non_compliant_blocked', '未達標，無法下載。請依上方建議調整設定後重新運算。');
    const riskSummaryRowsList: RiskQuestionRow[] = [
        {
            key: 'singling', question: riskQuestionSinglingText, value: attackSimulationMetricsData?.singling.risk,
            note: describeNoExcess(attackSimulationMetricsData?.noExcess?.singling, translate),
            tooltip: translate('step4.risk.q_singling_tooltip', '模擬攻擊者自資料中鎖定「僅對應至特定個人」之紀錄。每 100 次嘗試中，成功次數超出隨機猜測基線之次數。')
        },
        {
            key: 'linkability', question: riskQuestionLinkabilityText, value: attackSimulationMetricsData?.linkability.risk,
            note: describeNoExcess(attackSimulationMetricsData?.noExcess?.linkability, translate),
            tooltip: translate('step4.risk.q_linkability_tooltip', '模擬攻擊者另持有一份資料（例如其他機關之名冊），能否據以將同一人之紀錄相互比對連結。')
        },
        {
            key: 'sensitive', question: riskQuestionSensitiveText, value: sensitiveGuessRiskValue,
            // 此列取推斷性攻擊與扣除基線後 CAP 的較高者；只有數字確實來自推斷性攻擊時才提示
            note: sensitiveGuessRiskValue === attackSimulationMetricsData?.inference.risk
                ? describeNoExcess(attackSimulationMetricsData?.noExcess?.inference, translate)
                : null,
            tooltip: translate('step4.risk.q_sensitive_tooltip', '模擬攻擊者利用年齡、地區等欄位，推知特定個人之敏感資料（例如疾病）。已扣除純屬隨機猜測可達成之部分。'),
            notEvaluatedText: translate('step4.risk.row_not_evaluated', '未評估')
        },
    ];

    // ★ 2026-10-06 白話版：資料可用性（門檻草案見 utils/plainResultSummary.ts）
    const plainCardColors: PlainCardColors = {
        text: token.colorText, muted: token.colorTextDescription, border: token.colorBorderSecondary,
        panel: isDarkModeActiveStatus ? '#141414' : '#f8fafc'
    };
    const columnTreatmentItemsList = actualProcessedColumnsList.map((columnNameString) => {
        const { role, maskStrategy } = getCalculatedRole(columnNameString);
        const cleanColName = columnNameString.replace(/^[\uFEFF\u200B]+/, '').trim();
        const treatmentItem = resolveColumnTreatment({
            columnName: columnNameString,
            privacyMode: currentPrivacyModeTypeStr,
            role,
            maskStrategy,
            isActuallyDeidentified: isColumnActuallyDeidentifiedFn(columnNameString),
            generalizationTechKey: role === 'Quasi-identifier' ? resolveQiGeneralizationTechKey(columnNameString) : undefined,
            isDpNoised: (currentDpFieldsListArray || []).some((field: DpStoreField) => field.enabled && String(field.fieldName || '').replace(/^[\uFEFF\u200B]+/, '').trim() === cleanColName),
            isDroppedByPreprocess: excludeColumnsDroppedByPreprocess([columnNameString], currentPreprocessingRulesMapDict).length === 0
        });
        // 每個欄位附一個處理後的範例值（取自去識別化結果預覽），讓使用者看到實際長相。
        // ★ 2026-10-28 使用者要求：「保留原值」等欄位也顯示實際值（原本只有「去識別化」欄位有範例，其餘顯示「—」）；
        //   已移除的欄位在處理後資料中不存在，取不到值時仍顯示「—」。
        return { ...treatmentItem, exampleText: pickExampleValue(realMaskedDataRows as Record<string, unknown>[], columnNameString) };
    });
    const isCellSuppressionUnitStatus = kReport?.suppression_unit === 'cell';
    // ★ 2026-10-14 使用者決定：差分隱私不顯示可用性等級（只用 ε 合計判斷不準，後端也沒有可用性指標）。
    // ★ 2026-10-15 使用者決定「以指引為主」：K-匿名實用性改依《合成資料技術指引 v1.5》保真度三項指標
    //   （原三項：欄位分布、欄位間相關性、整體綜合，各 ≥ 0.75 為達標），不再以保留筆數 95%／80% 判斷。
    // ★ 2026-11-30（專家回饋 P-11 最終處置）：只剩「欄位分布相似度」（≥ 0.75 達標），且只計處理後仍保留的欄位。
    //   計算見 utils/kAnonymityFidelity.ts；無法計算（例如配對失敗）時不顯示等級。
    // ★ 2026-10-16 使用者要求：抑制（刪除／遮蔽）比例由小數三位改為四捨五入到小數一位（100.000% → 100.0%）。
    //   進位後若與「超過／未超過上限」的判斷矛盾（例如實際 14.04% 超過上限 14%，四捨五入卻顯示 14.0%），
    //   超過時改為無條件進位到小數一位（14.1%），避免畫面看起來沒超過卻說已超過。
    const formatSuppressionPercentText = (ratePercent: number, capPercent?: number | null): string => {
        const roundedValue = Math.round(ratePercent * 10) / 10;
        if (typeof capPercent === 'number' && ratePercent > capPercent && roundedValue <= capPercent) return (Math.ceil(ratePercent * 10) / 10).toFixed(1);
        return roundedValue.toFixed(1);
    };
    const utilityLevelInfo = currentPrivacyModeTypeStr === 'k-anonymity'
        ? classifyKAnonymityFidelity(kAnonymityFidelityData)
        : null;
    // ★ 2026-10-06 白話版：頂部一句話結論「能不能提供、下一步做什麼」
    const releaseDecision = resolveReleaseDecision({
        riskLevel: overallRiskSummary ? overallRiskSummary.info.level : null,
        utilityLevel: utilityLevelInfo ? utilityLevelInfo.level : null,
        privacyMode: currentPrivacyModeTypeStr
    });
    const utilityRecordRow = (() => {
        if (!datasetRowStatsData) return null;
        if (currentPrivacyModeTypeStr === 'k-anonymity' && isCellSuppressionUnitStatus && kReport) {
            const maskedCellCount = kReport.suppressed_count;
            return {
                question: translate('step4.utility.q_cells', '被遮蔽的資料格'),
                tooltip: translate('step4.utility.q_cells_tooltip', '為使間接識別欄位（如年齡、地區）取值相同之紀錄至少有 K 筆，不足 K 筆之群組中，部分資料格將改為「*」。比例越低，資料可用性越高。'),
                answer: typeof maskedCellCount === 'number'
                    ? translate('step4.utility.cells_answer', '{{cells}} 格（{{percent}}%）', { cells: maskedCellCount.toLocaleString(), percent: kReport.suppression_rate_percent.toFixed(1) })
                    : `${kReport.suppression_rate_percent.toFixed(1)}%`,
                detail: translate('step4.utility.rows_kept_detail', '資料筆數全部保留（{{rows}} 筆）', { rows: datasetRowStatsData.output.toLocaleString() })
            };
        }
        // ★ 2026-10-15：四捨五入到小數一位（取整數時 99.84% 會顯示「保留 100%」卻有刪除筆數，已改回）。
        //   有刪除時最多顯示 99.9%，避免 99.96% 進位成「100.0%」。
        const keptPercentValue = datasetRowStatsData.input > 0 ? Math.round((datasetRowStatsData.output / datasetRowStatsData.input) * 1000) / 10 : 0;
        const keptPercentText = (datasetRowStatsData.deleted > 0 ? Math.min(keptPercentValue, 99.9) : keptPercentValue).toFixed(1);
        return {
            question: translate('step4.utility.q_rows', '保留的資料筆數'),
            tooltip: translate('step4.utility.q_rows_tooltip', '為使間接識別欄位（如年齡、地區）取值相同之紀錄至少有 K 筆，不足 K 筆之群組的紀錄將整筆刪除。保留比例越高，資料可用性越高。'),
            answer: datasetRowStatsData.deleted === 0
                ? translate('step4.utility.rows_all_kept', '全部保留')
                : translate('step4.utility.rows_kept_percent', '保留 {{percent}}%', { percent: keptPercentText }),
            detail: translate('step4.utility.rows_kept_count', '{{output}} / {{input}} 筆，刪除 {{deleted}} 筆', {
                output: datasetRowStatsData.output.toLocaleString(), input: datasetRowStatsData.input.toLocaleString(), deleted: datasetRowStatsData.deleted.toLocaleString()
            })
        };
    })();
    // ★ 2026-10-16：「對應關係」改稱「搭配情形」、「欄位關係」改稱「欄位搭配」（使用者：「對應關係」不夠清楚）。
    // ★ 2026-10-15：K-匿名「與原始資料的相似度」列（指引保真度三項指標）。
    //   使用者回饋（沒有背景知識的公務人員看不懂）：分數改以百分比呈現（0.96 → 96%、≥ 0.75 → 75% 以上），
    //   「欄位分布／欄位間關聯」改白話，「變化較大」的項目移到問號說明。合規報告仍用指引正式名稱與小數分數。
    const utilityFidelityRow = currentPrivacyModeTypeStr === 'k-anonymity' && kAnonymityFidelityData
        ? (() => {
            // ★ 2026-11-30（專家回饋 P-11 最終處置）：只剩欄位分布相似度，只計處理後仍保留的欄位；已移除的欄位不納入並列出。
            //   畫面列出「處理後資料沒有的欄位」；前處理刪除整欄的欄位另在報告的「資料預先處理」與完整已移除清單中列出。
            const removedFidelityColumns = kAnonymityFidelityData.excludedColumns;
            const weakestColumnItems = kAnonymityFidelityData.belowThresholdItems.slice(0, 3);
            return {
                question: translate('step4.utility.q_fidelity', '與原始資料的相似度'),
                tooltip: translate('step4.utility.q_fidelity_tooltip_v3', '實用性是參照「保真度」來評判：比較處理後仍保留的欄位，和原始資料有多像（只看各欄位的值分布，不評估欄位之間的關聯）。達到 75% 才算達標。已移除的欄位不會產生失真數值，不納入計算。'),
                answer: formatFidelityPercent(kAnonymityFidelityData.columnShapes),
                detail: (
                    <>
                        <div>
                            {kAnonymityFidelityData.columnShapes < FIDELITY_PASS_THRESHOLD
                                ? <span style={{ color: '#dc2626', fontWeight: 600 }} data-testid="fidelity-item-failed">{translate('step4.utility.fidelity_shapes', '欄位分布')} {formatFidelityPercent(kAnonymityFidelityData.columnShapes)}{translate('step4.utility.fidelity_below_mark', '（未達 75%）')}</span>
                                : <span>{translate('step4.utility.fidelity_shapes', '欄位分布')} {formatFidelityPercent(kAnonymityFidelityData.columnShapes)}</span>}
                            <span>{translate('step4.utility.fidelity_scope', '（計算 {{count}} 個保留欄位）', { count: kAnonymityFidelityData.evaluatedColumns.length })}</span>
                        </div>
                        {!kAnonymityFidelityData.isPassed && weakestColumnItems.length > 0 && (
                            <div style={{ marginTop: 2 }} data-testid="fidelity-weakest-columns">
                                {translate('step4.utility.fidelity_weakest_columns', '變化最大的欄位：{{columns}}', { columns: weakestColumnItems.map((fidelityItem) => `${fidelityItem.label} ${formatFidelityPercent(fidelityItem.score)}`).join('、') })}
                            </div>
                        )}
                        {removedFidelityColumns.length > 0 && (
                            <div style={{ marginTop: 2 }} data-testid="fidelity-removed-columns">
                                {translate('step4.utility.fidelity_removed_columns', '已移除、不納入計算的欄位：{{columns}}', { columns: removedFidelityColumns.join('、') })}
                            </div>
                        )}
                    </>
                )
            };
        })()
        : currentPrivacyModeTypeStr === 'k-anonymity' && datasetRowStatsData
            // ★ 2026-10-16：算不出相似度時不再整列消失，改顯示「無法計算」並說明原因
            ? {
                question: translate('step4.utility.q_fidelity', '與原始資料的相似度'),
                tooltip: translate('step4.utility.fidelity_unavailable_tooltip', '處理前後的資料無法逐筆對應（例如欄位格式被改變），因此無法計算相似度。請重新計算；若仍無法計算，請提供資料與設定檔以便檢查。'),
                answer: translate('step4.utility.fidelity_unavailable', '無法計算')
            }
            : null;
    const utilityNoiseRow = currentPrivacyModeTypeStr === 'differential-privacy' && dpReport
        ? {
            // ★ 2026-10-14：不再下「雜訊較少／中等／較多」的判定，只列出隱私預算
            question: translate('step4.utility.q_budget', '隱私預算'),
            tooltip: dpUnnoisedColumnsList.length > 0
                ? translate('step4.utility.q_budget_unnoised_tooltip', '{{note}}各加噪欄位的隱私預算合計為 ε {{epsilon}}，僅適用於已加噪欄位，不代表整份輸出的隱私保證。', { note: describeNoDpGuaranteeText(dpUnnoisedColumnsList), epsilon: formatEpsilonForDisplay(dpReport.consumed_epsilon) })
                : translate('step4.utility.q_budget_tooltip', '差分隱私會在每個加噪欄位加入隨機雜訊。ε 越小，雜訊越多、保護越強，數字和原值差得越多。'),
            answer: dpUnnoisedColumnsList.length > 0
                ? translate('step4.utility.budget_unnoised_answer', '含 {{count}} 個未加噪欄位，不具差分隱私保證', { count: dpUnnoisedColumnsList.length })
                : translate('step4.utility.budget_answer', 'ε 合計 {{epsilon}}', { epsilon: formatEpsilonForDisplay(dpReport.consumed_epsilon) })
        }
        : null;

    // ★ 2026-10-08：合規報告內容一律取自本次簽發的稽核紀錄（與歷史檢測紀錄調閱同一份資料）；
    //   找不到紀錄時（例如紀錄尚未寫入）才以目前畫面狀態即時組出同格式內容。
    //   報告「隱私強化處理配置」的三攻擊固定參數直接取 RISK_ATTACK_DEFAULT_PARAMS（與實際送給後端的值相同）。
    const currentUserSession = useAuthStore((state) => state.user);
    // ★ 2026-10-28：實驗參數可由設定檔匯入／Step3 調整，報告顯示實際送出的值
    const riskAttackParamsForReport = useWorkspaceStore((state) => state.riskAttackParams) ?? RISK_ATTACK_DEFAULT_PARAMS;
    const complianceReportEntry: ComplianceReportEntry | null = (() => {
        if (currentAuditLogEntry) return currentAuditLogEntry;
        if (!datasetRowStatsData) return null;
        return buildPipelineAuditLogEntry({
            certificateId: auditMetadataObject.certificateId,
            auditTime: auditMetadataObject.auditTime,
            auditTimestamp: 0, // 僅供畫面顯示，報告不使用此欄位
            fileName: currentDatasetFileNameString,
            privacyMode: currentPrivacyModeTypeStr,
            operatorName: currentUserSession?.name,
            operatorRole: currentUserSession?.role,
            kValue: currentKValueNumber,
            queryCount: 0,
            hasAttackReport: Boolean(attackSimulationMetricsData),
            simulationMetrics: attackSimulationMetricsData ?? { singling: { risk: 0 }, linkability: { risk: 0 }, inference: { risk: 0 }, overallRiskPercent: '0' },
            datasetRowStats: datasetRowStatsData,
            isComplianceValid: isComplianceValidStatus,
            columnNames: actualProcessedColumnsList,
            resolveColumnRole: getCalculatedRole,
            resolveQiGeneralizationTech: resolveQiGeneralizationTechKey,
            dpEnabledFieldNames: (currentDpFieldsListArray || []).filter((field: DpStoreField) => field.enabled).map((field: DpStoreField) => field.fieldName),
            reportSnapshot: buildComplianceReportSnapshot({
                privacyMode: currentPrivacyModeTypeStr,
                kValue: currentKValueNumber,
                maxSuppressionPercent: currentMaxSuppressionNumber,
                limitExceededAction: currentLimitExceededActionStr,
                suppressionMethod: currentSuppressionMethodStr,
                cellFillMethod: currentCellFillMethodStr,
                dpAccumulatedEpsilon: dpAccumulatedEpsilonValue,
                dpAccumulatedDelta: dpAccumulatedDeltaValue,
                dpDefaultDelta: globalTargetDeltaValue,
                riskAttackParams: riskAttackParamsForReport,
                attackRisks: attackSimulationMetricsData
                    ? { singling: attackSimulationMetricsData.singling.risk, linkability: attackSimulationMetricsData.linkability.risk, inference: attackSimulationMetricsData.inference.risk, noExcess: attackSimulationMetricsData.noExcess ?? null }
                    : null,
                capReport: capReportData,
                suppressionRatePercent: kReport ? kReport.suppression_rate_percent : null,
                consumedEpsilon: dpReport ? dpReport.consumed_epsilon : null,
                deidentifiedColumnsCount: deidentifiedColumnsCountValue,
                totalColumnsCount: actualProcessedColumnsList.length,
                fidelity: kAnonymityFidelityData,
                uniqueRecord: attackSimulationMetricsData?.uniqueRecord ?? null,
                dpEffectiveEpsilon: extractDpEffectiveEpsilon(dpReport?.per_column)
            })
        });
    })();


    const handleOpenReportModal = () => setIsReportModalVisibleStatus(true);

    // ★ 2026-10-08 諮詢會（郭博鈞執行長）：資料使用方可能誤用不適用的統計方法而錯誤解讀，下載時附上注意事項。
    const dataUsageNotesContext: DataUsageNotesContext = {
        mode: currentPrivacyModeTypeStr === 'differential-privacy' ? 'differential-privacy' : 'k-anonymity',
        sourceFileName: currentDatasetFileNameString,
        kValue: currentKValueNumber,
        consumedEpsilon: dpReport ? dpReport.consumed_epsilon : null,
        // ★ 專家回饋 P-01：原樣輸出的欄位寫進注意事項（取自報告快照；舊紀錄沒有則不列）
        rawOutputColumns: complianceReportEntry?.reportSnapshot?.outputScope?.rawColumns,
        unnoisedColumns: dpUnnoisedColumnsList,
        // ★ 專家回饋 P-09：未達標放行時，注意事項文字檔第一段寫明未達標
        unmetSuppression: unmetSuppressionInfo,
    };

    /** 按「下載處理後資料」：先開注意事項視窗，確認後才下載 */
    const handleDownloadCSV = () =>
    {
        if (isDownloadBlockedStatus) return; // 不提供下載的未達標（按鈕已停用，此處再防一次）
        if (!processedCsvBlob)
        {
            messageApi.error(translate('step4.msg.download_failed', '無法取得脫敏檔案，請重新運算。'));
            return;
        }
        setIsUnmetAcknowledgedStatus(false); // 每次開視窗都要重新勾選確認
        setIsUsageNotesModalOpenStatus(true);
    };

    // ★ 專家回饋 P-19：同一份下載的 CSV 與注意事項 txt 共用檔名時間戳（開啟視窗時決定，兩個檔案的檔名才對得起來）
    const usageNotesDownloadStampRef = useRef<number>(0);
    useEffect(() => {
        if (isUsageNotesModalOpenStatus) usageNotesDownloadStampRef.current = Date.now();
    }, [isUsageNotesModalOpenStatus]);

    /** 注意事項視窗按「下載資料」：只下載 CSV（一次點擊一個檔案，瀏覽器不會把第二個下載當成連續下載而攔截） */
    const handleConfirmDownloadCSV = () =>
    {
        if (isDownloadBlockedStatus) return;
        if (isUnmetDownloadAllowedStatus && !isUnmetAcknowledgedStatus) return; // 未達標放行：未勾選確認不能下載
        if (!processedCsvBlob)
        {
            setIsUsageNotesModalOpenStatus(false);
            messageApi.error(translate('step4.msg.download_failed', '無法取得脫敏檔案，請重新運算。'));
            return;
        }
        triggerBlobDownload(processedCsvBlob, `deidentified_dataset_${usageNotesDownloadStampRef.current}${downloadFilenameSuffix}.csv`);
        setIsUsageNotesModalOpenStatus(false);
        messageApi.success(translate('step4.msg.download_success', '已成功匯出全量脫敏 CSV 數據！'));
    };

    /** 注意事項視窗內另一顆按鈕：單獨下載注意事項文字檔（自己的一次點擊），視窗維持開啟，方便接著再下載資料 */
    const handleDownloadUsageNotesFile = () =>
    {
        // 加 UTF-8 BOM，Windows 記事本開啟中文不會亂碼
        const usageNotesBlob = new Blob(['\uFEFF' + buildDataUsageNotesText(dataUsageNotesContext)], { type: 'text/plain;charset=utf-8' });
        triggerBlobDownload(usageNotesBlob, `deidentified_dataset_${usageNotesDownloadStampRef.current}${downloadFilenameSuffix}_使用注意事項.txt`);
        messageApi.success(translate('step4.msg.download_notes_success', '已下載使用注意事項，請一併提供給資料使用方。'));
    };

    // ★ 專家回饋 P-13：原本用 html2pdf 把畫面轉成圖片，PDF 沒有文字層（不能選取、搜尋）。
    //   改交給瀏覽器列印：在列印視窗選「另存為 PDF」會保留真正的文字，見 utils/printReport.ts。
    const handleDownloadPDF = async () =>
    {
        if (isDownloadBlockedStatus) return; // 不提供下載的未達標，也不提供 PDF 匯出
        const targetPdfPrintHtmlElement = document.getElementById('printable-audit-report');
        if (!targetPdfPrintHtmlElement) return;
        setIsExportingPdfStatus(true);
        // 等畫面切到「匯出模式」（欄位表不再捲動、完整展開）後再複製進列印用頁框
        await new Promise((resolveDelayPromise) => setTimeout(resolveDelayPromise, PDF_COMPILATION_DELAY_MS));
        try
        {
            printReportElement(targetPdfPrintHtmlElement, `Privacy_Audit_Certificate_${auditMetadataObject.certificateId}`);
        }
        catch (pdfExecutionErrorPayload: unknown)
        {
            messageApi.error(translate('step4.msg.pdf_failed', '無法開啟列印視窗'));
            console.error(pdfExecutionErrorPayload);
        }
        finally
        {
            setIsExportingPdfStatus(false);
        }
    };

    // ★ 新增：錯誤卡片測試面板只在網址加上 ?debugErrors=1 (重新整理過一次) 時才會出現，
    //   一般使用者不會看到、也不會誤觸；用來檢查 26 個後端錯誤碼各自的前端卡片顯示是否
    //   正確、好懂，不必真的想辦法讓後端在那些不容易操作觸發的情境下失敗。
    //   ★ 修正：判斷依據改成 localStorage (由 App.tsx 在頁面載入當下寫入)，而不是直接看
    //   目前網址參數——因為切換到第四步的過程中，App.tsx 的路由邏輯一定會把網址參數改寫成
    //   只剩 ?step=4，若還是看網址參數，使用者根本不可能帶著 debugErrors=1 走到這一頁。
    let isErrorDebugPanelVisibleStatus = false;
    try {
        isErrorDebugPanelVisibleStatus = window.localStorage.getItem(DEBUG_ERRORS_LOCAL_STORAGE_KEY) === '1';
    } catch (localStorageReadErrorPayload) {
        console.warn('讀取除錯旗標失敗，錯誤卡片測試面板維持隱藏:', localStorageReadErrorPayload);
    }

    const handleDisableDebugPanelClick = (): void => {
        try {
            window.localStorage.removeItem(DEBUG_ERRORS_LOCAL_STORAGE_KEY);
        } catch (localStorageRemoveErrorPayload) {
            console.warn('清除除錯旗標失敗:', localStorageRemoveErrorPayload);
        }
        setPipelineFailedMessage(null);
        window.location.reload();
    };

    const handleShowDebugErrorCardClick = (): void => {
        const selectedOption = DEBUG_PANEL_ERROR_CODE_OPTIONS.find((optionItem) => optionItem.code === debugSelectedErrorCodeStr);
        if (!selectedOption) return;
        const displayStatus = BACKEND_ERROR_CODE_CATEGORY_MAP[selectedOption.code]?.status;
        setPipelineFailedMessage(buildFriendlyErrorDisplayNode({
            responseErrorCode: selectedOption.code,
            responseHttpStatus: displayStatus,
            backendRawMessageText: selectedOption.sampleMessage,
            responseRecommendationsList: selectedOption.sampleRecommendations ?? []
        }));
    };

    return (
        <div style={{ maxWidth: '100em', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '24px' }}>
            {isErrorDebugPanelVisibleStatus && (
                <div
                    style={{
                        position: 'fixed', bottom: 16, right: 16, zIndex: 1000, width: '24.5em',
                        background: '#fff', border: '1px solid #d9d9d9', borderRadius: 8,
                        padding: 12, boxShadow: '0 2px 8px rgba(0,0,0,0.15)'
                    }}
                >
                    <div style={{ fontWeight: 600, marginBottom: 8 }}>
                        🧪 錯誤卡片測試面板（僅供內部測試）
                    </div>
                    <Select
                        value={debugSelectedErrorCodeStr}
                        onChange={setDebugSelectedErrorCodeStr}
                        style={{ width: '100%', marginBottom: 8 }}
                        showSearch
                        options={DEBUG_PANEL_ERROR_CODE_OPTIONS.map((optionItem) => ({ value: optionItem.code, label: optionItem.code }))}
                    />
                    <Space wrap>
                        <Button size="small" type="primary" onClick={handleShowDebugErrorCardClick}>顯示這個錯誤卡片</Button>
                        <Button size="small" onClick={() => setPipelineFailedMessage(null)}>清除（恢復正常畫面）</Button>
                        <Button size="small" danger onClick={handleDisableDebugPanelClick}>關閉測試模式</Button>
                    </Space>
                </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                {isPipelineCalculatingStatus ? (
                    <Alert
                        title={<span style={{ fontWeight: 600 }}>{translate('step4.alert.title_running_plain', '正在進行去識別化與風險評估')}</span>}
                        description={translate('step4.alert.desc_running', '請稍候，系統正在進行運算，完成後將顯示報告。')}
                        type="info"
                        showIcon={false}
                        style={{ flex: 1, marginRight: '24px' }}
                    />
                ) : (
                    <Alert
                        title={
                            <Space>
                                {pipelineFailedMessage
                                    ? <CloseCircleFilled style={{ color: '#ff4d4f' }} />
                                    : isComplianceValidStatus && releaseDecision.tone === 'success'
                                        ? <CheckCircleFilled style={{ color: '#52c41a' }} />
                                        : isComplianceValidStatus && releaseDecision.tone === 'error'
                                            ? <CloseCircleFilled style={{ color: '#ff4d4f' }} />
                                            : <WarningFilled style={{ color: '#faad14' }} />}
                                <span style={{ fontWeight: 600, fontSize: isComplianceValidStatus && !pipelineFailedMessage ? scaleFontSize(18) : undefined }}>
                                    {pipelineFailedMessage
                                        ? (isPipelineCanceledStatus
                                            ? translate('step4.alert.title_canceled', '已取消運算，未產出結果')
                                            : translate('step4.alert.title_error', '後端運算失敗，未產出結果'))
                                        : isComplianceValidStatus
                                            ? releaseDecision.headline
                                            : translate('step4.alert.title_failed_plain', '處理完成，但未達設定的標準')}
                                </span>
                            </Space>
                        }
                        description={pipelineFailedMessage
                            ? pipelineFailedMessage
                            : isComplianceValidStatus
                                ? (
                                    // ★ 2026-10-06 白話版：保護程度＋資料可用性，再一句下一步建議
                                    <div>
                                        <div>
                                            {overallRiskSummary && (
                                                <>{translate('step4.alert.summary_risk', '再識別風險評估')}：<b style={{ color: overallRiskSummary.info.color }}>{translate('step4.alert.risk_verdict', '{{verdict}}', { verdict: overallRiskSummary.info.labelText })}</b><span style={{ marginRight: 16 }} /></>
                                            )}
                                            {utilityLevelInfo && (
                                                <>{translate('step4.alert.summary_utility', '資料實用性')}：<b style={{ color: utilityLevelInfo.color }}>{utilityLevelInfo.labelText}</b></>
                                            )}
                                        </div>
                                        <div style={{ marginTop: 4 }}>{releaseDecision.adviceText}</div>
                                        {/* ★ 2026-11-30：差分隱私有欄位資料變化偏大時，在結論頂部提醒一句（細節在下方「各欄位資料變化」） */}
                                        {currentPrivacyModeTypeStr === 'differential-privacy' && <DpDeviationReminder result={dpUtilityData} color={token.colorWarning} />}
                                        {currentPrivacyModeTypeStr === 'differential-privacy' && <DpEffectiveEpsilonHint items={extractDpEffectiveEpsilon(dpReport?.per_column)} color={token.colorWarning} />}
                                        {/* ★ 專家回饋 P-01／P-02：結論只適用已設定去識別化處理的欄位；原樣輸出的欄位請使用者自行確認 */}
                                        {(complianceReportEntry?.reportSnapshot?.outputScope?.rawColumns?.length ?? 0) > 0 && (
                                            <div data-testid="output-scope-note" style={{ marginTop: 4, color: token.colorTextSecondary }}>
                                                {translate('step4.alert.scope_note', '以上結論只適用已設定去識別化處理的欄位。以下欄位未經處理、原樣輸出，請自行確認是否為非隱私資料：{{columns}}', { columns: complianceReportEntry?.reportSnapshot?.outputScope?.rawColumns.join('、') })}
                                            </div>
                                        )}
                                    </div>
                                )
                                : (
                                    <div>
                                        {/* ★ 使用者反映：先前把後端 message／recommendations 原文整段列出，
                                            對非技術背景的使用者來說文字量過大、看不出重點。改為只保留一行
                                            「哪裡沒過」＋一行「怎麼改」的極簡提示，不顯示後端原始長篇文字。 */}
                                        {currentPrivacyModeTypeStr === 'k-anonymity' && kReport && (() => {
                                            const isSuppressionExceededStatus = kReport.suppression_rate_percent > (currentMaxSuppressionNumber ?? 20);
                                            // ★ 專家回饋 P-03：後端報告新增「輸出 0 筆」這種未達標原因，原本畫面只認 k／l／t／抑制率，會被誤顯示成「抑制率」。
                                            // ★ 未啟用 l-多樣性／t-緊密度檢測時，即使報告內 l_passed／t_passed 剛好是
                                            // false（例如後端對「未檢測」的預設值不是 true），畫面上也不歸咎於 l／t，
                                            // 避免使用者誤以為自己沒關掉的 l/t 造成失敗。
                                            const failedCheckNamesList = [
                                                kReport.k_passed === false ? 'k' : null,
                                                (isEnableLDiversityStatus && kReport.l_passed === false) ? 'l-多樣性' : null,
                                                (isEnableTClosenessStatus && kReport.t_passed === false) ? 't-緊密度' : null,
                                                isSuppressionExceededStatus ? '抑制率' : null,
                                                kReport.output_empty ? '輸出為空' : null
                                            ].filter((item): item is string => item !== null);
                                            const failedCheckSummaryText = failedCheckNamesList.length > 0
                                                ? failedCheckNamesList.join('、')
                                                : translate('step4.alert.failed_detail_suppression', '抑制率');
                                            // ★ 2026-10-08：畫面顯示用的白話名稱（failedCheckNamesList 仍保留 'k' 等代號供下方判斷）。
                                            const failedCheckDisplayNameMap: Record<string, string> = {
                                                'k': `每組至少 ${currentKValueNumber} 筆（k）`,
                                                'l-多樣性': `每組敏感值至少 ${currentLValueNumber} 種（l）`,
                                                't-緊密度': `分布差距不超過 ${currentTValueNumber}（t）`,
                                                '抑制率': '刪除／遮蔽比例超過上限',
                                                '輸出為空': '處理後 0 筆資料（全部被刪除或遮蔽），無從檢測'
                                            };
                                            const failedCheckDisplayText = failedCheckNamesList.length > 0
                                                ? failedCheckNamesList.map((nameItem) => failedCheckDisplayNameMap[nameItem] ?? nameItem).join('、')
                                                : failedCheckSummaryText;
                                            const isCellSuppressionModeStatus = currentSuppressionMethodStr === 'cell' || currentSuppressionMethodStr === 'cell_suppression';
                                            const suppressionActionVerbText = isCellSuppressionModeStatus ? '遮蔽' : '刪除';
                                            const currentSuppressionCapForDisplay = currentMaxSuppressionNumber ?? 20;

                                            // ★ 使用者反映：改為依失敗項目挑選後端建議文字後，內容仍偏技術（等價類／
                                            // l-diversity／t-closeness／QI 等專有名詞＋長句），沒有相關背景的使用者
                                            // 仍難以判斷「具體該調整哪個數字」。改為：針對每個實際未通過的項目，各自
                                            // 產生一句帶入目前實際設定值與違規數量的白話說明，加上條列式、方向正確的
                                            // 具體調整選項（例如 l 值該調低到多少、t 值該調高到多少），技術名詞僅以
                                            // 「?」提示註解、不影響略讀即可操作。
                                            // ★ 方向性務必區分：l-diversity 的 l 越大越嚴格，要放寬須「調低」；
                                            // t-closeness 的 t 是「容許的分佈距離上限」，t 越小越嚴格，要放寬須
                                            // 「調高」——兩者方向相反，不可用同一句話帶過，否則會誤導使用者。
                                            // 違規分組數量（l_fail_count／t_fail_count）目前僅存在於後端 recommendations
                                            // 的自然語言描述中，未拆成獨立欄位，故以固定格式的正規表示式擷取數字；
                                            // 擷取不到時該部分文字自然省略，不影響其餘白話說明與選項的呈現。
                                            const backendRecommendationTextList = Array.isArray(kReport.recommendations)
                                                ? (kReport.recommendations as unknown[]).filter((item): item is string => typeof item === 'string')
                                                : [];
                                            const parseFirstIntegerMatch = (patternRegex: RegExp): number | null => {
                                                for (const recommendationText of backendRecommendationTextList) {
                                                    const matchResult = recommendationText.match(patternRegex);
                                                    if (matchResult) {
                                                        const parsedNumberValue = Number(matchResult[1]);
                                                        if (Number.isFinite(parsedNumberValue)) {
                                                            return parsedNumberValue;
                                                        }
                                                    }
                                                }
                                                return null;
                                            };

                                            type FailureGuidanceSectionType = { key: string; headlineNode: ReactNode; optionTextList: string[] };
                                            const failureGuidanceSectionsList: FailureGuidanceSectionType[] = [];

                                            const isLFailedStatus = failedCheckNamesList.includes('l-多樣性');
                                            const isTFailedStatus = failedCheckNamesList.includes('t-緊密度');
                                            if (isLFailedStatus || isTFailedStatus) {
                                                const lFailGroupCount = parseFirstIntegerMatch(/l-diversity 不足的等價類 (\d+) 個/);
                                                const tFailGroupCount = parseFirstIntegerMatch(/t-closeness 超標的等價類 (\d+) 個/);
                                                const failGroupDescriptionPartsList = [
                                                    (isLFailedStatus && lFailGroupCount !== null)
                                                        ? `l-多樣性不足的分組有 ${lFailGroupCount} 組（目前門檻 l = ${currentLValueNumber}）`
                                                        : null,
                                                    (isTFailedStatus && tFailGroupCount !== null)
                                                        ? `t-緊密度超標的分組有 ${tFailGroupCount} 組（目前門檻 t = ${currentTValueNumber}）`
                                                        : null
                                                ].filter((item): item is string => item !== null);

                                                // ★ 2026-10-19 使用者要求：建議值原本是前端簡單公式（K×2、l−1、t+0.05、抑制比例+1%），
                                                // 未經後端驗證，照填仍可能不通過，改為只給調整方向、不給具體數值。
                                                // 同時刪除／遮蔽比例已超過上限時，不再建議「調高 K」（會刪更多，與抑制率建議互相矛盾），改以欄位分粗優先。
                                                const ltOptionTextList: string[] = [];
                                                ltOptionTextList.push(translate(
                                                    'step4.alert.lt_option_coarser_qi',
                                                    '回到 Step2，把「間接識別碼」欄位分廣泛一點（例如把年齡區間放寬），讓更多筆資料落在同一組'
                                                ));
                                                if (!isSuppressionExceededStatus) {
                                                    ltOptionTextList.push(translate(
                                                        'step4.alert.lt_option_raise_k',
                                                        `回到 Step3，把 K 值調高：筆數太少的分組會被${suppressionActionVerbText}，留下的分組筆數較多，比較容易同時包含不同的敏感值；但${suppressionActionVerbText}的資料也會變多，請留意不要超過抑制上限`
                                                    ));
                                                }
                                                if (isLFailedStatus) {
                                                    ltOptionTextList.push(currentLValueNumber <= 2
                                                        ? translate(
                                                            'step4.alert.lt_option_disable_l',
                                                            '回到 Step3，關閉「進階：敏感資料保護」的敏感值種類（l）檢查（l 設為 1 等於不檢查）'
                                                        )
                                                        : translate(
                                                            'step4.alert.lt_option_lower_l_v2',
                                                            '回到 Step3，把 l 值調低（數字越小，要求越寬鬆）'
                                                        ));
                                                }
                                                if (isTFailedStatus) {
                                                    ltOptionTextList.push(translate(
                                                        'step4.alert.lt_option_raise_t',
                                                        '回到 Step3，把 t 值調高（t 是容許的分佈距離上限，數字越大，門檻越寬鬆）'
                                                    ));
                                                }

                                                failureGuidanceSectionsList.push({
                                                    key: 'lt',
                                                    headlineNode: (
                                                        <>
                                                            {translate('step4.alert.lt_plain_issue_prefix', '系統依照目前的分組結果檢查後發現，')}
                                                            {failGroupDescriptionPartsList.length > 0
                                                                ? failGroupDescriptionPartsList.join('、')
                                                                : translate('step4.alert.lt_plain_issue_fallback', '部分分組的敏感資料多樣性不足')}
                                                            {translate('step4.alert.lt_plain_issue_suffix', '，尚未達到您設定的隱私要求。')}
                                                            <Tooltip title={translate('step4.alert.equivalence_class_tooltip', '「分組」是指依照間接識別碼欄位（如年齡、地區）模糊化後，被歸為同一群、彼此無法被區分的一批資料，專業上稱為「等價類」。')}>
                                                                <QuestionCircleOutlined style={{ marginLeft: 4, color: token.colorTextDescription, cursor: 'help' }} />
                                                            </Tooltip>
                                                        </>
                                                    ),
                                                    optionTextList: ltOptionTextList
                                                });
                                            }

                                            if (failedCheckNamesList.includes('k')) {
                                                failureGuidanceSectionsList.push({
                                                    key: 'k',
                                                    headlineNode: (
                                                        <>{translate('step4.alert.k_plain_issue', `部分分組的資料筆數不足您設定的 k = ${currentKValueNumber} 筆，代表這些分組裡的人仍可能被單獨辨識出來。`)}</>
                                                    ),
                                                    optionTextList: [
                                                        translate('step4.alert.k_option_coarser_qi', '回到 Step2，把「間接識別碼」欄位分廣泛一點（例如把年齡區間放寬），讓每個分組的筆數變多'),
                                                        translate('step4.alert.k_option_lower_k', '回到 Step3，把 k 值調低（數字越小，要求越寬鬆，但保護也較弱）')
                                                    ]
                                                });
                                            }

                                            if (kReport.output_empty) {
                                                failureGuidanceSectionsList.push({
                                                    key: 'empty',
                                                    headlineNode: <>{translate('step4.alert.empty_plain_issue', '處理後沒有留下任何一筆資料（全部被刪除或遮蔽），空的資料集不能算通過檢測，也不能提供。')}</>,
                                                    optionTextList: [
                                                        translate('step4.alert.empty_option_coarser_qi', '回到 Step2，把「間接識別碼」欄位分廣泛一點，或減少間接識別碼的欄位數，讓更多筆資料能湊滿一組'),
                                                        translate('step4.alert.empty_option_lower_k', '回到 Step3，把 K 值調低')
                                                    ]
                                                });
                                            }

                                            if (isSuppressionExceededStatus) {
                                                const currentSuppressionCapNumber = currentMaxSuppressionNumber ?? 20;
                                                // ★ 2026-10-19：刪除／遮蔽比例很高（≥ 50%）時，不建議調高抑制上限（照做會只剩很少資料），改為提醒設定可能不適合
                                                const isSuppressionSevereStatus = kReport.suppression_rate_percent >= 50;
                                                const suppressionOptionTextList: string[] = [
                                                    translate('step4.alert.suppression_option_raise_level', `回到 Step2，把「間接識別碼」欄位分廣泛一點（例如把年齡區間放寬），減少需要被${suppressionActionVerbText}的筆數`),
                                                    translate('step4.alert.suppression_option_lower_k', `回到 Step3，把 K 值調低：分組需要的筆數變少，被${suppressionActionVerbText}的資料也會減少（保護會變弱）`)
                                                ];
                                                if (!isSuppressionSevereStatus) {
                                                    suppressionOptionTextList.push(translate('step4.alert.suppression_option_raise_cap', `回到 Step3，調高「抑制上限」（上限越高，可能被${suppressionActionVerbText}的資料越多）`));
                                                }
                                                failureGuidanceSectionsList.push({
                                                    key: 'suppression',
                                                    headlineNode: (
                                                        <>
                                                            {translate('step4.alert.suppression_plain_issue', `目前有 ${formatSuppressionPercentText(kReport.suppression_rate_percent, currentSuppressionCapNumber)}% 的資料筆數太特殊、必須被刪除或打上「*」才符合隱私要求，已超過您設定的上限 ${currentSuppressionCapNumber}%。`)}
                                                            {isSuppressionSevereStatus && translate('step4.alert.suppression_severe_note', '須處理之資料已超過半數，不建議直接調高抑制上限（保留之資料將甚少），此組設定可能不適用於本資料。')}
                                                        </>
                                                    ),
                                                    optionTextList: suppressionOptionTextList
                                                });
                                            }

                                            return (
                                                <>
                                                    {/* ★ 2026-10-08 使用者反映：原本寫成「未通過項目：k（抑制率 4.752%）」，k 與抑制率擠在同一個括號，
                                                        容易誤以為是 Step3 的「上限」沒過。改為兩行：第一行白話寫出未通過的項目，第二行另外說明
                                                        實際刪除／遮蔽比例與上限的關係（未超過／已超過）。 */}
                                                    <div>{translate('step4.alert.failed_detail', '未通過項目')}：{failedCheckDisplayText}</div>
                                                    <div style={{ color: token.colorTextSecondary }}>
                                                        {isSuppressionExceededStatus
                                                            ? translate('step4.alert.suppression_status_exceeded', `目前${suppressionActionVerbText} ${formatSuppressionPercentText(kReport.suppression_rate_percent, currentSuppressionCapForDisplay)}% 的資料，已超過上限 ${currentSuppressionCapForDisplay}%。`)
                                                            : translate('step4.alert.suppression_status_within', `目前${suppressionActionVerbText} ${formatSuppressionPercentText(kReport.suppression_rate_percent)}% 的資料，未超過上限 ${currentSuppressionCapForDisplay}%。`)}
                                                    </div>
                                                    {failureGuidanceSectionsList.length > 0
                                                        ? failureGuidanceSectionsList.map((sectionItem) => (
                                                            <div key={sectionItem.key} style={{ marginTop: 8 }}>
                                                                <div>{sectionItem.headlineNode}</div>
                                                                <div style={{ marginTop: 2 }}>{translate('step4.alert.options_label', '可以試試以下任一做法：')}</div>
                                                                <ol style={{ margin: '2px 0 0 20px', padding: 0 }}>
                                                                    {sectionItem.optionTextList.map((optionTextValue, optionIndexValue) => (
                                                                        <li key={optionIndexValue} style={{ marginTop: 2 }}>{optionTextValue}</li>
                                                                    ))}
                                                                </ol>
                                                            </div>
                                                        ))
                                                        : (
                                                            <div style={{ marginTop: 4 }}>{translate('step4.alert.suggest_label', '建議')}：{translate('step4.alert.suggest_k_detail', '提高間接識別碼欄位的泛化層級，或調整抑制上限後重新運算。')}</div>
                                                        )}
                                                </>
                                            );
                                        })()}
                                        {currentPrivacyModeTypeStr === 'differential-privacy' && dpReport && (
                                            <>
                                                {dpUnnoisedColumnsList.length > 0 && (
                                                    <div data-testid="dp-unnoised-alert">{describeNoDpGuaranteeText(dpUnnoisedColumnsList)}</div>
                                                )}
                                                <div>{dpUnnoisedColumnsList.length > 0 ? translate('step4.alert.epsilon_detail_noised_only', '已加噪欄位的預算合計') : translate('step4.alert.epsilon_detail', '消耗預算')}：{formatEpsilonForDisplay(dpReport.consumed_epsilon)} ε（{translate('step4.alert.epsilon_limit', '門檻')} {formatEpsilonForDisplay(budgetLimitEpsilonValue)} ε）</div>
                                                <div style={{ marginTop: 4 }}>{translate('step4.alert.suggest_label', '建議')}：{translate('step4.alert.suggest_dp_detail', '提高預算上限，或減少啟用差分隱私的欄位數後重新運算。')}</div>
                                            </>
                                        )}
                                    </div>
                                )}
                        type={pipelineFailedMessage ? 'error' : (isComplianceValidStatus ? releaseDecision.tone : 'warning')}
                        showIcon={false}
                        style={{ flex: 1, marginRight: '24px' }}
                    />
                )}

                <Space size="middle">
                    <Button icon={<ReloadOutlined spin={isPipelineCalculatingStatus} />} onClick={() => confirmIfBackendBusy({ modalApi, translate, proceedAction: () => runFullPipeline(true), context: 'rerun' })} disabled={isPipelineCalculatingStatus} size="large">
                        {translate('step4.btn.recalculate_plain', '重新計算')}
                    </Button>
                    <Button type="default" icon={<FileDoneOutlined />} disabled={isPipelineCalculatingStatus || !!pipelineFailedMessage} onClick={handleOpenReportModal} size="large">
                        {isResultNonCompliantStatus
                            ? translate('step4.btn.view_report_non_compliant', '檢視檢測紀錄')
                            : translate('step4.btn.view_report_plain', '查看與下載報告')}
                    </Button>
                    <Tooltip title={isDownloadBlockedStatus ? nonCompliantDownloadBlockedText : undefined}>
                        <Button type="primary" icon={<DownloadOutlined />} disabled={isPipelineCalculatingStatus || !!pipelineFailedMessage || isDownloadBlockedStatus} onClick={handleDownloadCSV} size="large" style={isDownloadBlockedStatus ? undefined : { background: '#4F46E5', borderColor: '#4F46E5' }}>
                            {translate('step4.btn.download_csv_plain', '下載處理後資料')}
                        </Button>
                    </Tooltip>
                </Space>
            </div>

            {isPipelineCalculatingStatus ? (
                <Card variant="borderless" style={{ background: token.colorBgContainer }}>
                    <div style={{ padding: '32px 16px', background: isDarkModeActiveStatus ? '#141414' : '#f8fafc', borderRadius: '12px' }}>
                        <Row justify="center" style={{ marginBottom: '32px' }}>
                            <Col xs={24} md={20} lg={16}>
                                <Steps
                                    current={currentPipelinePhaseType === 'uploading' ? 0 : currentPipelinePhaseType === 'processing' ? 1 : currentPipelinePhaseType === 'auditing' ? 2 : 3}
                                    items={[
                                        { title: translate('step4.steps.upload.title', '上傳資料'), content: 'Upload', icon: <CloudUploadOutlined /> },
                                        { title: translate('step4.steps.process.title', '後端脫敏'), content: 'Data Processing', icon: <LoadingOutlined /> },
                                        { title: translate('step4.steps.audit.title', '風險審計'), content: 'Risk Auditing', icon: <SafetyCertificateOutlined /> },
                                        { title: translate('step4.steps.complete.title', '完成簽發'), content: 'Completed', icon: <CheckCircleOutlined /> },
                                    ]}
                                />
                            </Col>
                        </Row>

                        <div style={{ textAlign: 'center', marginBottom: '24px' }}>
                            <Spin indicator={<LoadingOutlined style={{ fontSize: scaleFontSize(48), color: token.colorPrimary }} spin />} />
                            <h3 style={{ marginTop: '16px', color: token.colorText }}>
                                {currentPipelinePhaseType === 'uploading' && translate('step4.loading.uploading', '正在將資料上傳至後端伺服器...')}
                                {currentPipelinePhaseType === 'processing' && translate('step4.loading.processing', '後端正在執行去識別化矩陣與加噪演算...')}
                                {currentPipelinePhaseType === 'auditing' && translate('step4.loading.auditing', '正在執行蒙地卡羅攻擊模擬與實用性評估...')}
                                {currentPipelinePhaseType === 'completed' && translate('step4.loading.completed', '後端演算完畢，正在生成最終檢測報告...')}
                            </h3>
                            <Progress percent={calculationProgressValue} status="active" style={{ maxWidth: '43em', margin: '16px auto' }} strokeColor={token.colorPrimary} />
                            {uploadProgressText && (
                                <div style={{ fontSize: scaleFontSize(13), color: token.colorTextSecondary, marginBottom: '12px' }}>{uploadProgressText}</div>
                            )}
                            {pipelineStartedAtMs !== null && (
                                <PipelineElapsedText startedAtMs={pipelineStartedAtMs} style={{ fontSize: scaleFontSize(13), color: token.colorTextSecondary, marginBottom: '12px' }} />
                            )}
                            {/* ★ 2026-10-30：Progress 為 inline-block，按鈕直接接在後面會和百分比擠在同一行，獨立一行顯示 */}
                            <div style={{ marginTop: '8px' }}>
                                <Button danger onClick={handleCancelPipeline}>
                                    {translate('step4.btn.cancel_pipeline', '取消運算')}
                                </Button>
                            </div>
                        </div>
                        
                        <div style={{ maxWidth: '57em', margin: '0 auto', background: isDarkModeActiveStatus ? '#000000' : '#1e1e1e', color: '#00ff66', fontFamily: 'monospace', padding: '16px', borderRadius: '8px', textAlign: 'left', fontSize: scaleFontSize(13), height: '180px', overflowY: 'auto', boxShadow: 'inset 0 2px 4px rgba(0,0,0,0.5)' }}>
                            {systemSimulationLogsList.map((logItemString, logItemIndexNumber) => <div key={logItemIndexNumber} style={{ marginBottom: '4px' }}>{logItemString}</div>)}
                            <div ref={simulationLogsEndRef} />
                        </div>
                    </div>
                </Card>
            ) : (
                // ★ 修正：先前「安全性評估／效用評估」Row 與下方「脫敏結果預覽對照」Card 是
                // 兩個各自獨立輸出的區塊——Row 有正確依 isPipelineCalculatingStatus 隱藏，但
                // 預覽 Card 卻沒有一起被包進來，永遠顯示在畫面上。使用者反映：差分隱私處理時
                // 往下滑動頁面，會看到這張已經有欄位、有資料列（或至少有資料表框架）的預覽卡片，
                // 容易誤以為運算已經完成。修正方式：把兩者合併成同一個「統一輸出」區塊。
                // ★ 使用者反映（2026-09-22）：K-匿名「敏感欄位 = 0」時三攻擊整段跳過，
                //   attackSimulationMetricsData 會維持 null（見上方 setAttackSimulationMetricsData
                //   的說明），但這裡先前把整個統一輸出區塊（含去識別化結果預覽、效用評估）都用
                //   attackSimulationMetricsData 是否有值來控制顯示，導致「敏感欄位=0」時連已經
                //   算好的去識別化資料預覽都一起被藏起來，使用者誤以為沒有跑完。改用
                //   datasetRowStatsData 作為「這一輪是否已經成功跑完」的判斷依據——它是在
                //   runFullPipeline 中，不論三攻擊/CAP 是否被跳過，只要整個流程走到最後都會被
                //   設值（見 setDatasetRowStatsData），且發生錯誤時不會被設值，比
                //   attackSimulationMetricsData 更準確地反映「這輪有沒有真的跑完」，而不會被
                //   風險評估本身有沒有執行過影響。下方「安全性評估」卡片內部另外針對
                //   attackSimulationMetricsData 是否存在做了未評估的提示（見下方），不受影響。
                datasetRowStatsData && (
                    <>
                    <Row gutter={24} style={{ display: 'flex', alignItems: 'stretch' }}>
                        <Col span={16} style={{ display: 'flex' }}>
                            <Card 
                                title={<span><SafetyCertificateOutlined style={{ marginRight: 8, color: token.colorPrimary }} />{translate('step4.risk.title_plain', '再識別風險評估（三種攻擊模擬）')}</span>}
                                variant="borderless" style={{ background: token.colorBgContainer, width: '100%', display: 'flex', flexDirection: 'column' }} styles={{ body: { flex: 1, display: 'flex', flexDirection: 'column' } }}
                            >
                                {/* ★ 專家回饋 P-03：去識別化本身未達標時，上方結論是「未達標」，這張卡的風險數字卻可能全是「通過」，
                                    兩者並列讓人誤讀成可以提供。這裡明講整體結論以未達標為準。 */}
                                {apiReport && !pipelineFailedMessage && !isComplianceValidStatus && (
                                    <Alert
                                        type="warning"
                                        showIcon
                                        style={{ marginBottom: 12 }}
                                        title={isUnmetDownloadAllowedStatus
                                            ? translate('step4.risk.processing_unmet_allowed_note', '抑制率超過上限，整體結論為「未達標」。因您選了「仍產出」，仍可下載，但下載前須確認，檔名與注意事項文字檔會標明「未達標」；k／l／t 與風險評估皆通過。')
                                            : translate('step4.risk.processing_failed_note', '去識別化本身未達標，整體結論為「未達標」，不提供下載。下方的風險數字只是參考，不代表這份資料可以提供。')}
                                    />
                                )}
                                {/* ★ 2026-10-06 白話版（見 components/PlainResultSummary.tsx）：結論＋三個白話問題，
                                    數字改說「每 100 筆約幾筆」；CAP 處理前後與亂猜基線只留在合規報告。 */}
                                <RiskSummaryCard
                                    summary={overallRiskSummary}
                                    rows={riskSummaryRowsList}
                                    colors={plainCardColors}
                                    helpIcon={(tooltipContent) => (
                                        <Tooltip title={tooltipContent}>
                                            <QuestionCircleOutlined style={{ color: token.colorTextDescription, cursor: 'help', fontSize: scaleFontSize(12) }} />
                                        </Tooltip>
                                    )}
                                />
                                {attackSimulationMetricsData?.uniqueRecord && (
                                    // ★ 2026-12-09 專家回函：補充指標，不依賴使用者標記的欄位，不列入通過判定
                                    <div data-testid="unique-record-ratio" style={{ marginTop: '8px', fontSize: scaleFontSize(12), color: token.colorTextDescription }}>
                                        {translate('step4.risk.unique_record_label', '保留欄位組合下的唯一紀錄比例')}：{describeUniqueRecordText(attackSimulationMetricsData.uniqueRecord)}
                                    </div>
                                )}
                                {!attackSimulationMetricsData && (
                                    <div style={{ marginTop: '8px', fontSize: scaleFontSize(12), color: token.colorTextDescription }}>
                                        {translate('step4.risk.attacks_not_evaluated', '未評估（尚未設定「敏感欄位」，本次已略過三攻擊風險評估；不影響去識別化結果本身）')}
                                    </div>
                                )}
                                {capReportData && !isCapEvaluatedStatus && capReportData.message && (
                                    <div style={{ marginTop: '4px', fontSize: scaleFontSize(12), color: token.colorTextDescription }}>
                                        {translate('step4.risk.cap_backend_message_prefix', '後端回應原因：')}{capReportData.message}
                                    </div>
                                )}
                                {/* ★ 使用者反映（2026-09-22）：K-匿名多重敏感欄位跑 CAP／三攻擊時，若某敏感欄位
                                    的值幾乎每筆都不同（唯一值佔比過高），後端底層 sklearn 分類器會讓服務容器當掉
                                    （詳見上方 highCardinalitySensitiveWarningInfo 狀態宣告處的完整說明）。這裡顯示
                                    本次執行偵測到的高風險欄位清單，並提供「仍要強制執行」勾選框——預設不勾選時
                                    這些欄位已被自動略過（不影響去識別化結果本身），使用者明確知情風險後可自行
                                    勾選強制送出，勾選後需按下方「重新運算」才會真的重新呼叫 API。 */}
                                {highCardinalitySensitiveWarningInfo.length > 0 && (() => {
                                    // 舊版快照沒有 handling 欄位，依當時的勾選狀態推回「強制」或「略過」。
                                    const resolveHandling = (item: typeof highCardinalitySensitiveWarningInfo[number]) =>
                                        item.handling || (forceRunHighCardinalitySensitiveFieldsStatus ? 'forced' : 'skipped');
                                    const binnedItemsList = highCardinalitySensitiveWarningInfo.filter((item) => resolveHandling(item) === 'binned');
                                    const skippedItemsList = highCardinalitySensitiveWarningInfo.filter((item) => resolveHandling(item) === 'skipped');
                                    const forcedItemsList = highCardinalitySensitiveWarningInfo.filter((item) => resolveHandling(item) === 'forced');
                                    const describeColumnsText = (itemsList: typeof highCardinalitySensitiveWarningInfo) =>
                                        itemsList.map((item) => `「${item.columnName}」(唯一值佔比 ${item.uniqueRatioPercent}%)`).join('、');
                                    // 級距可調的欄位：本次已分級距的，加上「數值型但級距太細仍被略過」的（有 binWidth）。
                                    const adjustableItemsList = highCardinalitySensitiveWarningInfo.filter((item) => item.binWidth !== undefined && resolveHandling(item) !== 'forced');
                                    const isOnlyBinnedStatus = skippedItemsList.length === 0 && forcedItemsList.length === 0;
                                    return (
                                        <Alert
                                            type={isOnlyBinnedStatus ? 'info' : 'warning'}
                                            showIcon
                                            style={{ marginTop: '12px' }}
                                            message={isOnlyBinnedStatus
                                                ? translate('step4.risk.sensitive_binned_title', '連續數值敏感欄位已自動分級距')
                                                : translate('step4.risk.high_cardinality_warning_title', '偵測到高風險敏感欄位')}
                                            description={
                                                <div>
                                                    <div style={{ marginBottom: 6 }}>
                                                        {translate('step4.risk.high_cardinality_reason', '推斷性攻擊以準識別欄位預測敏感欄位的值，並以「預測值與真實值完全相等」判定攻擊成功，因此敏感欄位需為可列舉的類別。值幾乎每筆都不同的欄位（如薪資）無法得到有意義的結果，運算量也會暴增。')}
                                                    </div>
                                                    {binnedItemsList.length > 0 && (
                                                        <div>
                                                            {translate('step4.risk.sensitive_binned_desc', '{{columns}} 已依級距轉換後再執行三攻擊／CAP（僅用於風險評估，去識別化結果本身不受影響）。', { columns: binnedItemsList.map((item) => `「${item.columnName}」每 ${item.binWidth!.toLocaleString()} 一級（共 ${item.binCount} 級）`).join('、') })}
                                                        </div>
                                                    )}
                                                    {skippedItemsList.length > 0 && (
                                                        <div>
                                                            {translate('step4.risk.high_cardinality_warning_desc', '{{columns}} 已略過三攻擊／CAP（不影響去識別化結果本身）。數值欄位可調大下方級距寬度；文字欄位請先自行歸併為類別後重新上傳。', { columns: describeColumnsText(skippedItemsList) })}
                                                        </div>
                                                    )}
                                                    {forcedItemsList.length > 0 && (
                                                        <div>
                                                            {translate('step4.risk.high_cardinality_forced_desc', '{{columns}} 已依設定以原始值強制執行三攻擊／CAP，結果不具評估意義，且可能執行失敗。', { columns: describeColumnsText(forcedItemsList) })}
                                                        </div>
                                                    )}
                                                    {adjustableItemsList.length > 0 && !forceRunHighCardinalitySensitiveFieldsStatus && (
                                                        <div style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
                                                            {adjustableItemsList.map((item) => (
                                                                <Space key={item.columnName} size={4}>
                                                                    <span>{translate('step4.risk.bin_width_label', '「{{column}}」級距寬度', { column: item.columnName })}</span>
                                                                    <InputNumber
                                                                        min={0}
                                                                        size="small"
                                                                        style={{ width: '8.5em' }}
                                                                        value={sensitiveBinWidthOverridesMap[item.columnName] ?? item.binWidth}
                                                                        onChange={(nextValue) => setSensitiveBinWidthOverridesMap((prev) => {
                                                                            const nextMap = { ...prev };
                                                                            if (typeof nextValue === 'number' && nextValue > 0) nextMap[item.columnName] = nextValue;
                                                                            else delete nextMap[item.columnName];
                                                                            return nextMap;
                                                                        })}
                                                                    />
                                                                </Space>
                                                            ))}
                                                            <span style={{ color: token.colorTextDescription, fontSize: scaleFontSize(12) }}>
                                                                {translate('step4.risk.bin_width_hint', '調整後請按「重新運算」；清空則恢復自動級距')}
                                                            </span>
                                                        </div>
                                                    )}
                                                    {(skippedItemsList.length > 0 || forcedItemsList.length > 0) && (
                                                        <Checkbox
                                                            checked={forceRunHighCardinalitySensitiveFieldsStatus}
                                                            onChange={(e) => setForceRunHighCardinalitySensitiveFieldsStatus(e.target.checked)}
                                                            style={{ marginTop: 6 }}
                                                        >
                                                            {translate('step4.risk.high_cardinality_force_run_checkbox', '我了解風險，仍以原始值（不分級距）強制對這些欄位執行三攻擊／CAP（勾選後請按「重新運算」，若導致後端無回應請取消勾選）')}
                                                        </Checkbox>
                                                    )}
                                                </div>
                                            }
                                        />
                                    );
                                })()}
                            </Card>
                        </Col>
                        <Col span={8} style={{ display: 'flex' }}>
                            <Card 
                                title={<span><LineChartOutlined style={{ marginRight: 8, color: '#1677ff' }} />{currentPrivacyModeTypeStr === 'differential-privacy' ? translate('step4.utility.title_dp', '資料處理摘要') : translate('step4.utility.title_plain', '資料實用性')}</span>}
                                variant="borderless" style={{ background: token.colorBgContainer, width: '100%', display: 'flex', flexDirection: 'column' }} styles={{ body: { flex: 1, display: 'flex', flexDirection: 'column' } }}
                            >
                                {/* ★ 2026-10-06 白話版：原「抑制率／實際去識別數 / 總欄位數」大數字改為「結論＋保留筆數＋欄位處理方式」，
                                    原數字（抑制率、ε）改放在小字與合規報告。 */}
                                <UtilitySummaryCard
                                    info={utilityLevelInfo}
                                    // ★ 2026-10-15：實用性標題旁問號說明（「這裡只看保留了多少筆資料…」）依使用者要求移除；
                                    //   UtilitySummaryCard 的 levelTooltip 參數保留供日後使用。
                                    recordRow={currentPrivacyModeTypeStr === 'differential-privacy' ? null : utilityRecordRow} // ★ 2026-10-14：差分隱私不刪資料，「保留的資料筆數」恆為全部保留，不顯示
                                    extraRow={utilityNoiseRow ?? utilityFidelityRow}
                                    columnItems={columnTreatmentItemsList}
                                    colors={plainCardColors}
                                    helpIcon={(tooltipContent) => (
                                        <Tooltip title={tooltipContent}>
                                            <QuestionCircleOutlined style={{ color: token.colorTextDescription, cursor: 'help', fontSize: scaleFontSize(12) }} />
                                        </Tooltip>
                                    )}
                                />
                            </Card>
                        </Col>
                    </Row>

                    {/* ★ 專家回饋 P-06：差分隱私模式補上實用性指標（逐欄資料變化，僅供參考） */}
                    {currentPrivacyModeTypeStr === 'differential-privacy' && dpUtilityData && (
                        <Card
                            title={<span><LineChartOutlined style={{ marginRight: 8, color: '#1677ff' }} />{translate('step4.dp_utility.title', '各欄位資料變化（僅供參考）')}</span>}
                            variant="borderless" style={{ background: token.colorBgContainer, marginTop: '24px' }}
                        >
                            <DpUtilityCard result={dpUtilityData} />
                        </Card>
                    )}

                    <Card
                        title={
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <span><EyeOutlined style={{ marginRight: 8, color: '#13c2c2' }} />{translate('step4.preview.title', '脫敏結果預覽對照 (First 10 Rows)')}</span>
                                <Segmented options={[{ label: currentPrivacyModeTypeStr === 'k-anonymity' ? translate('step4.preview.masked.k_anon', 'K-匿名化後資料') : translate('step4.preview.masked.dp', '差分隱私加噪後資料'), value: 'masked' }, { label: translate('step4.preview.raw', '原始明文數據 (Raw)'), value: 'original' }]} value={previewViewMode} onChange={(selectedViewModeVal) => setPreviewViewMode(selectedViewModeVal as 'masked' | 'original')} />
                            </div>
                        }
                        variant="borderless" style={{ background: token.colorBgContainer, marginTop: '24px' }}
                    >
                        {/* ★ 新增：使用者反映對照原始資料時，看到年齡／bmi 等欄位變成「*」，不清楚
                            原因，還以為是對照錯誤。已對照後端原始碼確認 (app/engines/anonymization/
                            strategies/generalize.py 的 apply_numeric_bins／categorical_mapping_generalize)：
                            「*」代表這一格的原始值沒有落在 Step2「泛化階層對照」設定的任何一段區間／
                            分類裡，系統為了避免外洩「沒被泛化到」的原始值，才整格改顯示「*」完全遮蔽，
                            並非程式出錯。Step2 雖然已經說明過，但使用者容易在跑到 Step4 時忘記，故在
                            這裡（實際看到「*」的當下）就地補充一次提醒。僅 K-匿名模式、且目前畫面上
                            確實有出現「*」時才顯示，避免無關時多一條用不到的提示。 */}
                        {currentPrivacyModeTypeStr === 'k-anonymity' && previewViewMode === 'masked'
                            && realMaskedDataRows.some((rowRecordItem) => Object.values(rowRecordItem).some((cellValue) => cellValue === '*')) && (
                            <Alert
                                type="info"
                                showIcon
                                style={{ marginBottom: '12px', textAlign: 'left' }}
                                message={translate('step4.preview.wildcard_hint_title', '欄位顯示「*」是什麼意思？')}
                                description={translate(
                                    'step4.preview.wildcard_hint_desc',
                                    '「*」不是錯誤，代表這筆資料的原始值沒有被您在 Step2「泛化階層對照」設定的分類或區間涵蓋到，系統為了避免外洩沒被泛化到的原始值，直接整格改顯示「*」。如果想保留這些資料的實用性，請回到 Step2，把這個值也加進對照設定中。'
                                )}
                            />
                        )}
                        {previewViewMode === 'masked' && previewParseDiagnosticText && (
                            <Alert
                                type="warning"
                                showIcon
                                style={{ marginBottom: '12px', textAlign: 'left' }}
                                message={translate('step4.preview.parse_diagnostic_title', '預覽表格暫時無法顯示資料')}
                                description={
                                    <>
                                        <div>{translate('step4.preview.parse_diagnostic_desc', '後端已成功回傳去識別化後的檔案（上方分數皆以此檔案計算得出），但畫面在解析內容以顯示預覽表格時發生問題，這是顯示層的問題，不代表去識別化處理本身失敗或輸出檔案有誤。請將以下除錯資訊截圖回報：')}</div>
                                        <div style={{ marginTop: '8px', fontSize: scaleFontSize(12), fontFamily: 'monospace', wordBreak: 'break-all', color: token.colorTextDescription }}>{previewParseDiagnosticText}</div>
                                    </>
                                }
                            />
                        )}
                        <Table
                            key={`preview-table-${previewViewMode}`}
                            dataSource={previewTableDataRowsList}
                            columns={(previewViewMode === 'masked' ? maskedPreviewColumnNamesList : actualProcessedColumnsList).map((columnNameString) => {
                                const { role: configuredRoleNameString, tagColor: mappedTagColorString } = getCalculatedRole(columnNameString);
                                const localizedRoleI18nKeyString = `step4.role.${configuredRoleNameString.toLowerCase().replace(/ /g, '_').replace(/-/g, '_')}`;
                                // ★ 2026-09-29：此欄位若在本次風險評估中被自動分級距（僅套用在送三攻擊／CAP 的資料副本），
                                //   在標籤旁加提示，避免使用者看到預覽仍是原始值而誤以為分級距沒生效或輸出也被分級距。
                                const cleanPreviewColumnName = columnNameString.replace(/^[\uFEFF\u200B]+/, '').trim();
                                const binnedInfoForColumn = highCardinalitySensitiveWarningInfo.find(
                                    (item) => item.handling === 'binned' && item.binWidth !== undefined && item.columnName === cleanPreviewColumnName
                                );
                                return {
                                    title: (<div><div>{columnNameString}</div><Tag color={mappedTagColorString} style={{ fontSize: scaleFontSize(10), margin: 0 }}>{translate(localizedRoleI18nKeyString, configuredRoleNameString)}</Tag>{binnedInfoForColumn && (
                                        <Tooltip title={translate('step4.preview.binned_column_tooltip', '風險評估時以每 {{width}} 分級距（共 {{count}} 級）；去識別化輸出保留原始值', { width: binnedInfoForColumn.binWidth!.toLocaleString(), count: binnedInfoForColumn.binCount })}>
                                            <QuestionCircleOutlined style={{ marginLeft: 4, fontSize: scaleFontSize(11), cursor: 'help', color: token.colorTextDescription }} />
                                        </Tooltip>
                                    )}</div>),
                                    dataIndex: columnNameString, key: columnNameString,
                                };
                            })}
                            // ★ 使用者確認維持預覽 10 筆即可：資料來源（realMaskedDataRows／
                            // sampleRawDataRowsList）本身都已經只有最多 10 筆，分頁永遠只會有
                            // 1 頁，右下角的分頁按鈕形同虛設、只是多餘的雜訊，故關閉分頁功能。
                            pagination={false} size="small" rowKey={PREVIEW_ROW_KEY_FIELD} scroll={{ x: 'max-content' }}
                        />
                    </Card>

                    {/* ★ 2026-10-01：後端報告中先前未呈現的項目（雜湊演算法／加鹽／系統預設值；DP 逐欄預算明細），預設收合
                        ★ 2026-10-02：暫不顯示，見 SHOW_BACKEND_REPORT_DETAILS */}
                    {SHOW_BACKEND_REPORT_DETAILS && <BackendReportDetails kReport={kReport} dpReport={dpReport} />}
                    </>
                )
            )}

            {/* ★ 2026-10-08 諮詢會：下載前的資料使用注意事項 */}
            <Modal
                title={translate('step4.usage_notes.title', '下載前請確認：資料使用注意事項')}
                open={isUsageNotesModalOpenStatus}
                onCancel={() => setIsUsageNotesModalOpenStatus(false)}
                width={'45.5em'}
                destroyOnHidden
                footer={[
                    <Button key="cancel" onClick={() => setIsUsageNotesModalOpenStatus(false)}>{translate('common.cancel', '取消')}</Button>,
                    <Button key="download" type="primary" icon={<DownloadOutlined />} data-testid="usage-notes-confirm-download" disabled={isUnmetDownloadAllowedStatus && !isUnmetAcknowledgedStatus} onClick={handleConfirmDownloadCSV} style={{ background: '#4F46E5', borderColor: '#4F46E5' }}>
                        {translate('step4.usage_notes.confirm', '我已了解，下載資料（CSV）')}
                    </Button>
                ]}
            >
                <div data-testid="usage-notes-modal" style={{ fontSize: scaleFontSize(14), lineHeight: 1.7 }}>
                    {/* ★ 專家回饋 P-09：抑制率超限但使用者選了「仍產出」：明確標示未達標，需勾選確認才能下載 */}
                    {unmetSuppressionInfo && (
                        <Alert
                            type="warning"
                            showIcon
                            data-testid="usage-notes-unmet-alert"
                            style={{ marginBottom: 12 }}
                            title={translate('step4.usage_notes.unmet_title', '這份資料未達標')}
                            description={(
                                <div>
                                    <div>{describeUnmetSuppressionWarning(unmetSuppressionInfo)}</div>
                                    <Checkbox
                                        data-testid="usage-notes-unmet-ack"
                                        checked={isUnmetAcknowledgedStatus}
                                        onChange={(changeEvent) => setIsUnmetAcknowledgedStatus(changeEvent.target.checked)}
                                        style={{ marginTop: 8 }}
                                    >
                                        {translate('step4.usage_notes.unmet_ack', '我了解這份資料未達標，下載的檔名與注意事項會標明「未達標」')}
                                    </Checkbox>
                                </div>
                            )}
                        />
                    )}
                    <div style={{ color: token.colorTextSecondary, marginBottom: 8 }}>
                        {translate('step4.usage_notes.intro', '處理後的資料與原始資料不同，若用錯統計方法可能得出錯誤結論。請將以下注意事項一併告知資料使用方。')}
                    </div>
                    <div style={{ marginBottom: 8 }}>
                        <span style={{ color: token.colorTextSecondary }}>{translate('step4.usage_notes.method', '處理方式：')}</span>
                        <span style={{ fontWeight: 600 }}>{describeProcessingMethod(dataUsageNotesContext)}</span>
                    </div>
                    <ol data-testid="usage-notes-list" style={{ paddingLeft: 22, margin: 0, background: token.colorFillQuaternary, borderRadius: 8, padding: '10px 12px 10px 32px' }}>
                        {getDataUsageNotes(dataUsageNotesContext.mode, dataUsageNotesContext.rawOutputColumns, dataUsageNotesContext.unnoisedColumns).map((noteText) => (
                            <li key={noteText} style={{ marginBottom: 4 }}>{noteText}</li>
                        ))}
                    </ol>
                    {/* ★ 專家回饋 P-19：注意事項文字檔改成獨立按鈕（各自一次點擊），不再與 CSV 在同一次點擊連續下載 */}
                    <div style={{ marginTop: 12 }}>
                        <Button size="small" icon={<DownloadOutlined />} data-testid="usage-notes-download-file" onClick={handleDownloadUsageNotesFile}>
                            {translate('step4.usage_notes.download_file', '另外下載注意事項文字檔（.txt），方便隨資料交給使用方')}
                        </Button>
                    </div>
                    <div data-testid="usage-notes-multi-download-hint" style={{ marginTop: 8, fontSize: scaleFontSize(12), color: token.colorTextSecondary }}>
                        {translate('step4.usage_notes.multi_download_hint', '一次下載多個檔案時，瀏覽器可能詢問是否允許下載多個檔案，請選「允許」。')}
                    </div>
                </div>
            </Modal>

            <Modal
                title={isResultUnassessedStatus
                    ? translate('step4.modal.title_unassessed', '檢測紀錄（未完成風險評估）')
                    : isResultNonCompliantStatus
                        ? translate('step4.modal.title_non_compliant', '檢測紀錄（未達標）')
                        : translate('step4.modal.title', '隱私風險評估報告')}
                open={isReportModalVisibleStatus} onCancel={() => setIsReportModalVisibleStatus(false)} width={'57em'} styles={{ body: { maxHeight: '72vh', overflowY: 'auto', paddingRight: '6px' } }}
                footer={[
                    <Button key="close" onClick={() => setIsReportModalVisibleStatus(false)}>{translate('step4.modal.close', '關閉')}</Button>,
                    <Tooltip key="download" title={isDownloadBlockedStatus ? nonCompliantDownloadBlockedText : undefined}>
                        <Button type="primary" icon={<DownloadOutlined />} loading={isExportingPdfStatus} disabled={isDownloadBlockedStatus} onClick={handleDownloadPDF} style={isDownloadBlockedStatus ? undefined : { background: '#4F46E5' }}>{translate('step4.modal.export_pdf', '列印／另存 PDF')}</Button>
                    </Tooltip>
                ]}
            >
                {/* ★ 使用者反映（2026-09-22）：與上方主畫面同理，這裡先前也用
                    attackSimulationMetricsData 是否有值來決定整份合規報告 Modal 開起來是否有
                    內容，K-匿名「敏感欄位=0」時會整份報告都是空的。改用 datasetRowStatsData
                    判斷「這一輪是否真的跑完」，報告內「隱私安全風險評估」那個象限另外處理
                    attackSimulationMetricsData 是否存在（見下方），其餘象限（檔案資訊、效用
                    評估、欄位處置對照表）不受風險評估是否執行影響，應正常顯示。

                    ★ 使用者反映（2026-09-23）：這份「合規審計報告」跟「官方風險評估報告」
                    （後端 /api/v1/report 簽發）風格版面不一致、內容各自獨立，使用者覺得太
                    複雜。這裡整份改版比照官方報告的樸素風格（深色品牌列、置中大標題、
                    一二三四五六編號段落、樸素邊框表格、無彩色卡片），並把官方報告獨有的
                    「隱私強化處理配置」段落（去識別技術參數＋三攻擊固定參數）一併合併進來，
                    讓使用者只需要看這一份、視覺風格與官方報告一致的完整報告——原本合規報告
                    才有的專案資訊、資料效用評估、欄位對照表、數位簽章則完整保留，不因改版而
                    遺失內容。 */}
                {/* ★ 2026-10-08 使用者反映：此報告與「歷史檢測紀錄」調閱內容不一致。報告本文改由
                    components/ComplianceReportDocument.tsx 繪製，資料取自本次簽發的稽核紀錄（含報告快照），
                    與歷史紀錄調閱為同一元件、同一份資料。原 09-22／09-23 的改版說明見該元件。 */}
                {datasetRowStatsData && complianceReportEntry && (
                    <ComplianceReportDocument
                        entry={complianceReportEntry}
                        isExportingPdf={isExportingPdfStatus}
                        containerId="printable-audit-report"
                        isUnmetDownloadAllowed={isUnmetDownloadAllowedStatus}
                        containerRef={pdfReportContainerRef}
                    />
                )}
            </Modal>
        </div>
    );
}