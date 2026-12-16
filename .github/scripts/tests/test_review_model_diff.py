import importlib.util
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / "review-model-diff.py"
spec = importlib.util.spec_from_file_location("review_model_diff", SCRIPT)
model_diff = importlib.util.module_from_spec(spec)
spec.loader.exec_module(model_diff)


def block(path: str, body: str) -> str:
    return f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n@@ -1 +1 @@\n{body}"


def test_transform_keeps_production_hunks_and_summarizes_test_files():
    diff = (
        "# omitted header\n"
        + block("apps/web/lib/api.ts", "+const production = true\n")
        + block(
            "apps/web/lib/__tests__/api.test.ts",
            "+it('covers the cache', () => {})\n+it(\"handles \\\"quoted\\\" names\", () => {})\n+it.concurrent('runs concurrently', () => {})\n+test.skip('skipped case', () => {})\n+describe.only('only suite', () => {})\n+it.each([1, 2])('each case', () => {})\n+expect(true).toBe(true)\n-oldAssertion()\n",
        )
        + block("tests/test_review.py", "+def test_summary():\n+    assert True\n")
    )
    result = model_diff.transform(diff)
    assert "const production = true" in result
    assert "oldAssertion" not in result
    assert "covers the cache" in result
    assert 'handles \\"quoted\\" names' in result
    assert "test_summary" in result
    assert "`apps/web/lib/__tests__/api.test.ts` (+7/-1 lines)" in result
    assert "runs concurrently" in result and "skipped case" in result and "only suite" in result and "each case" in result
    assert result.startswith("# omitted header")
    assert result.index("apps/web/lib/api.ts") < result.index(model_diff.HEADER)


def test_transform_returns_diff_unchanged_without_test_files():
    diff = block("apps/web/lib/api.ts", "+const x = 1\n")
    assert model_diff.transform(diff) == diff
