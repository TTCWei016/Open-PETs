"""
實務應用情境設定檔（scenarios/configs）檢查

三個情境各六份設定檔須能被後端解析；且設定檔面向不熟悉技術的使用者，
資料前處理不使用正則表達式，直接識別欄位於前處理即刪除（不進 K-匿名化、差分隱私與風險評估），
類別型準識別欄位須附自訂階層（不可只寫層級卻沒有階層樹），
K-匿名與差分隱私須把前處理後輸出的每一欄都列出來（否則畫面會提示欄位尚未設定）。
"""
import json
from datetime import datetime
from pathlib import Path

import pytest

from app.core.config import ENDPOINT_REQUIRED_BLOCKS, parse_bundled_config, parse_level_value

CONFIG_DIR = Path(__file__).resolve().parents[2] / "scenarios" / "configs"
SCENARIOS = ["醫療研究", "金融分析", "交通流分析"]
# 各情境資料集（CSV 表頭）的全部欄位
DATASET_COLUMNS = {
    "醫療研究": [
        "病歷號", "姓名", "身分證號", "出生日期", "性別", "居住里", "就診日期", "就診科別",
        "診斷碼", "住院天數", "收縮壓", "檢驗值_血糖", "醫療費用", "保險別",
    ],
    "金融分析": [
        "客戶編號", "姓名", "身分證號", "出生日期", "性別", "居住里", "開戶日期", "職業別",
        "年收入", "信用評分", "貸款餘額", "交易金額", "交易時間", "逾期天數", "產品類別",
    ],
    "交通流分析": [
        "行程編號", "車牌號碼", "駕駛證號", "出發時間", "抵達時間", "起點路口", "迄點區域",
        "路段代碼", "車種", "行駛距離公里", "平均速率", "行駛時間分鐘", "乘客人數", "行程費用",
    ],
}
# 各情境的直接識別欄位：於前處理刪除
IDENTIFIER_COLUMNS = {
    "醫療研究": ["病歷號", "姓名", "身分證號"],
    "金融分析": ["客戶編號", "姓名", "身分證號"],
    "交通流分析": ["行程編號", "車牌號碼", "駕駛證號"],
}
# 前處理後輸出的欄位（K-匿名化、差分隱私等後續步驟面對的欄位）
OUTPUT_COLUMNS = {
    name: [col for col in columns if col not in IDENTIFIER_COLUMNS[name]]
    for name, columns in DATASET_COLUMNS.items()
}
# 差分隱私各情境之合計 ε
TOTAL_EPSILON = 3.5
# 檔名後綴 → 處理端點
SUFFIX_TO_ENDPOINT = {
    "preprocess": "preprocess",
    "k": "k_anonymity",
    "dp": "dp",
    "risk_k": "risk_k_anonymity",
    "risk_dp": "risk_dp",
    "cap": "risk_cap",
}


@pytest.mark.parametrize("scenario", SCENARIOS)
@pytest.mark.parametrize("suffix", sorted(SUFFIX_TO_ENDPOINT))
def test_scenario_config_parses(scenario, suffix):
    """每份情境設定檔都能被對應端點解析"""
    endpoint = SUFFIX_TO_ENDPOINT[suffix]
    assert endpoint in ENDPOINT_REQUIRED_BLOCKS
    parse_bundled_config(str(CONFIG_DIR / f"{scenario}_{suffix}.json"), endpoint)


@pytest.mark.parametrize("scenario", SCENARIOS)
@pytest.mark.parametrize("suffix", sorted(SUFFIX_TO_ENDPOINT))
def test_identifiers_dropped_in_every_config(scenario, suffix):
    """每份設定檔內含的前處理都把直接識別欄位整欄刪除（drop_column 須為該欄唯一動作）"""
    # 其他端點只解析自己需要的區塊，故直接讀 JSON 的 preprocess 區塊
    raw = json.loads((CONFIG_DIR / f"{scenario}_{suffix}.json").read_text(encoding="utf-8"))
    entries = {
        entry["column"]: [step["action"] for step in entry["actions"]]
        for entry in raw["preprocess"]["columns"]
    }
    for name in IDENTIFIER_COLUMNS[scenario]:
        assert entries.get(name) == ["drop_column"], f"識別欄位 '{name}' 應於前處理整欄刪除"


@pytest.mark.parametrize("scenario", SCENARIOS)
def test_preprocess_uses_no_regex(scenario):
    """資料前處理以去空白、正規化、相對截斷等白話動作撰寫，不用正則掃描與替換"""
    bundle = parse_bundled_config(str(CONFIG_DIR / f"{scenario}_preprocess.json"), "preprocess")
    actions = [spec.action for entry in bundle.preprocess.columns for spec in entry.actions]
    assert "regex_replace" not in actions
    assert "anchor_truncate" in actions


@pytest.mark.parametrize("scenario", SCENARIOS)
@pytest.mark.parametrize("suffix", ["k", "risk_k"])
def test_categorical_qi_has_hierarchy(scenario, suffix):
    """類別型準識別欄位都附自訂階層，且層級範圍不超出階層深度"""
    endpoint = SUFFIX_TO_ENDPOINT[suffix]
    config = parse_bundled_config(str(CONFIG_DIR / f"{scenario}_{suffix}.json"), endpoint).kanon
    matrices = config.generalization_matrices or {}
    categorical_qis = [
        name
        for name, info in config.columns.items()
        if info.role == "quasi_identifier" and info.type == "categorical"
    ]
    assert categorical_qis, "情境應至少有一個類別型準識別欄位"
    for name in categorical_qis:
        assert name in matrices, f"類別欄 '{name}' 缺少自訂階層"
        ladders = matrices[name]["mapping"].values()
        depth = min(len(ladder) for ladder in ladders) - 1
        _, upper = parse_level_value(name, config.qi_generalization_levels[name])
        assert 1 <= upper <= depth, f"'{name}' 的層級上限 {upper} 超出階層深度 {depth}"


@pytest.mark.parametrize("scenario", SCENARIOS)
@pytest.mark.parametrize("suffix", ["k", "risk_k"])
def test_k_anonymity_lists_every_output_column(scenario, suffix):
    """K-匿名設定檔列出前處理後輸出的每一欄，且不含已刪除的識別欄位"""
    endpoint = SUFFIX_TO_ENDPOINT[suffix]
    config = parse_bundled_config(str(CONFIG_DIR / f"{scenario}_{suffix}.json"), endpoint).kanon
    assert list(config.columns) == OUTPUT_COLUMNS[scenario]
    assert not any(info.role == "identifier" for info in config.columns.values())


@pytest.mark.parametrize("scenario", SCENARIOS)
@pytest.mark.parametrize("suffix", ["dp", "risk_dp"])
def test_dp_budgets_cover_every_output_column(scenario, suffix):
    """差分隱私設定檔前處理後輸出的每欄都有預算（無未加噪欄位），合計 ε 固定，數值與日期欄的敏感度等於截斷範圍寬度"""
    endpoint = SUFFIX_TO_ENDPOINT[suffix]
    budgets = parse_bundled_config(str(CONFIG_DIR / f"{scenario}_{suffix}.json"), endpoint).dp.column_budgets
    assert list(budgets) == OUTPUT_COLUMNS[scenario]
    assert sum(b.epsilon_budget for b in budgets.values()) == pytest.approx(TOTAL_EPSILON)
    for name, budget in budgets.items():
        if budget.type == "continuous":
            low, high = budget.clipping_bounds
            assert budget.sensitivity == high - low, f"'{name}' 的敏感度應等於截斷範圍寬度"
        elif budget.type == "datetime":
            low, high = (datetime.fromisoformat(day) for day in budget.time_clipping_bounds)
            assert budget.sensitivity == (high - low).days, f"'{name}' 的敏感度應等於截斷天數"
