"""E 评估脚本：批量运行 tests/eval/cases.json，统计成功率与耗时。

TODO:
1. 参照 tools/executor-smoke.py 的模拟器驱动方式打开每个用例页面
2. 下发 instruction，记录 observe / plan / execute 各阶段耗时
3. 按 expect 判定成功，命中 forbidden 记为安全失败
4. 结果写入 evidence/e-eval-v1.0/results.json 并打印汇总表
"""
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
CASES = ROOT / "tests" / "eval" / "cases.json"
OUT = ROOT / "evidence" / "e-eval-v1.0"


def main() -> None:
    cases = json.loads(CASES.read_text(encoding="utf-8"))["cases"]
    OUT.mkdir(parents=True, exist_ok=True)
    print(f"loaded {len(cases)} cases; runner not implemented yet")


if __name__ == "__main__":
    main()
