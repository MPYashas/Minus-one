import tempfile
import unittest
from pathlib import Path

from app import source_store, store
from app.services.analyzer import analyze
from app.services.dataflow_analyzer import analyze_dataflow
from app.services.parsers import (
    COBOL_EXTENSION_SPEC,
    FORTRAN_EXTENSION_SPEC,
    BaseLanguageParser,
    ParserRegistry,
    build_default_registry,
    empty_parse_result,
)
from app.services.simplification_service import build_simplification_index, get_abstraction_view
from app.services.symbol_navigator import locate_by_source, resolve_symbol
from app.services.workflow_analyzer import analyze_workflows


class LanguageExtensibilityTests(unittest.TestCase):
    def test_registry_extensions_and_planned_cobol_fortran(self):
        reg = build_default_registry()
        for ext, expected_id in (
            (".py", "python"),
            (".js", "javascript"),
            (".mjs", "javascript"),
            (".cjs", "javascript"),
            (".jsx", "jsx"),
            (".ts", "typescript"),
            (".tsx", "tsx"),
            (".java", "java"),
        ):
            det = reg.detect_language(Path(f"sample{ext}"))
            self.assertTrue(det["supported"], f"{ext} should be supported")
            self.assertEqual(det["language_id"], expected_id)

        for ext in (".cob", ".cbl", ".cpy"):
            det = reg.detect_language(Path(f"PROG{ext}"))
            self.assertFalse(det["supported"])
            self.assertEqual(det["category"], "planned_unsupported")
            self.assertEqual(det["language_id"], COBOL_EXTENSION_SPEC.language_id)

        for ext in (".f", ".f90", ".f95"):
            det = reg.detect_language(Path(f"solver{ext}"))
            self.assertFalse(det["supported"])
            self.assertEqual(det["category"], "planned_unsupported")
            self.assertEqual(det["language_id"], FORTRAN_EXTENSION_SPEC.language_id)

        cfg = reg.detect_language(Path("pom.xml"))
        self.assertEqual(cfg["category"], "config_or_asset")

        # Custom adapter registration works independently
        class DummyAdapter(BaseLanguageParser):
            language_id = "custom_lang"
            display_name = "CustomLang"
            extensions = (".cst",)

            def parse(self, filepath: Path, repo_root: Path):
                return empty_parse_result(
                    filepath.relative_to(repo_root).as_posix(),
                    "custom",
                    language=self.display_name,
                    language_id=self.language_id,
                )

        custom_reg = ParserRegistry()
        custom_reg.register(DummyAdapter())
        self.assertTrue(custom_reg.detect_language(Path("demo.cst"))["supported"])

    def test_java_repository_full_analysis_and_visualizations(self):
        repo = Path(tempfile.mkdtemp()) / "java_shop"
        base = repo / "src" / "main" / "java" / "com" / "shop"
        (base / "api").mkdir(parents=True)
        (base / "service").mkdir(parents=True)
        (base / "model").mkdir(parents=True)

        (base / "model" / "OrderStatus.java").write_text(
            '''package com.shop.model;

public enum OrderStatus {
    PENDING,
    PAID,
    CANCELLED;
}
''',
            encoding="utf-8",
        )

        (base / "service" / "Payable.java").write_text(
            '''package com.shop.service;

public interface Payable {
    boolean processPayment(double amount);
}
''',
            encoding="utf-8",
        )

        (base / "service" / "PaymentService.java").write_text(
            '''package com.shop.service;

import java.util.List;
import com.shop.model.*;

public class PaymentService implements Payable {
    private final String provider = "stripe";

    public PaymentService() {}

    @Override
    public boolean processPayment(double amount) {
        if (amount <= 0) {
            throw new IllegalArgumentException("Amount must be positive");
        }
        return chargeGateway(amount);
    }

    public boolean processPayment(int cents, String currency) {
        return processPayment(cents / 100.0);
    }

    private boolean chargeGateway(double amount) {
        return amount > 0;
    }

    public static class Receipt {
        public final String txId = "tx_1";
    }
}
''',
            encoding="utf-8",
        )

        (base / "api" / "OrderController.java").write_text(
            '''package com.shop.api;

import com.shop.service.PaymentService;
import com.shop.model.OrderStatus;

@RestController
public class OrderController {
    private PaymentService paymentService = new PaymentService();

    @GetMapping("/orders")
    public OrderStatus createOrder(double total) {
        if (paymentService.processPayment(total)) {
            return OrderStatus.PAID;
        }
        return OrderStatus.CANCELLED;
    }

    public static void main(String[] args) {
        OrderController ctrl = new OrderController();
        ctrl.createOrder(42.0);
    }
}
''',
            encoding="utf-8",
        )

        result, sources, file_index = analyze(repo, repo_name="java_shop")
        sid = "88888888-8888-8888-8888-888888888888"
        store.save_session(sid, result)
        source_store.save_sources(sid, sources, file_index)

        self.assertEqual(result.summary["languages"], ["Java"])
        self.assertEqual(result.summary["file_count"], 4)
        self.assertGreaterEqual(result.summary["class_count"], 5)  # includes nested Receipt
        self.assertGreaterEqual(result.summary["function_count"], 6)
        self.assertEqual(result.summary["analysis_status"], "complete")

        # Dependency graph resolves internal Java package/class imports vs java.util
        dep_edges = {(e.source, e.target) for e in result.dependency_graph.edges}
        self.assertIn(
            (
                "src/main/java/com/shop/api/OrderController.java",
                "src/main/java/com/shop/service/PaymentService.java",
            ),
            dep_edges,
        )
        self.assertIn(
            (
                "src/main/java/com/shop/service/PaymentService.java",
                "pkg:java",
            ),
            dep_edges,
        )

        # Knowledge graph preserves nested classes, overloaded methods, inheritance & calls
        kg_ids = {n.id for n in result.knowledge_graph.nodes}
        self.assertIn("com.shop.service.PaymentService", kg_ids)
        self.assertIn("com.shop.service.PaymentService.Receipt", kg_ids)
        self.assertIn("com.shop.service.PaymentService.processPayment(double)", kg_ids)
        self.assertIn("com.shop.service.PaymentService.processPayment(int,String)", kg_ids)

        # Entry point detected on OrderController (main)
        ctrl_node = next(
            n for n in result.dependency_graph.nodes
            if n.id.endswith("OrderController.java")
        )
        self.assertTrue(ctrl_node.metadata["is_entry_point"])

        # Workflows generated for Java main / @GetMapping
        wf_bundle = analyze_workflows(sources, result)
        self.assertGreaterEqual(wf_bundle["total_workflows"], 2)
        wf_kinds = {w["entry_kind"] for w in wf_bundle["workflows"]}
        self.assertIn("api_endpoint", wf_kinds)
        self.assertIn("main_entry", wf_kinds)

        # Bidirectional source navigation works on Java file & line
        located = locate_by_source(
            sid,
            "src/main/java/com/shop/service/PaymentService.java",
            12,
            result,
        )
        self.assertIsNotNone(located)
        self.assertEqual(located["symbol"]["file"], "src/main/java/com/shop/service/PaymentService.java")
        resolved = resolve_symbol(sid, "com.shop.service.PaymentService", result)
        self.assertIsNotNone(resolved)
        self.assertTrue(resolved["representations"]["function_map"]["available"])

        # Simplification works for Java
        simp_idx = build_simplification_index(sid, result)
        simp_view = get_abstraction_view(sid, result, simp_idx, level="application")
        self.assertGreaterEqual(len(simp_view["graph"]["nodes"]), 1)

        # Data flow extracts Java function/parameter/return nodes via Upgrade 03 adapter
        df_bundle = analyze_dataflow(sources, result)
        self.assertGreater(df_bundle["total_nodes"], 0)
        self.assertEqual(df_bundle["diagnostics"], [])

    def test_mixed_language_repo_resilience_with_errors_empty_and_unsupported_files(self):
        repo = Path(tempfile.mkdtemp()) / "polyglot_repo"
        repo.mkdir(parents=True)

        (repo / "app.py").write_text("def run():\n    return 1\n", encoding="utf-8")
        (repo / "broken.py").write_text("def bad(:\n    pass\n", encoding="utf-8")
        (repo / "empty.py").write_text("   \n", encoding="utf-8")
        (repo / "index.js").write_text("export function initApp() { return true; }\n", encoding="utf-8")
        (repo / "widget.jsx").write_text("export const Widget = () => {};\n", encoding="utf-8")
        (repo / "types.ts").write_text("export class Model {}\n", encoding="utf-8")
        (repo / "App.tsx").write_text("export function App() { return null; }\n", encoding="utf-8")
        (repo / "Main.java").write_text("public class Main { public static void main(String[] args) {} }\n", encoding="utf-8")
        (repo / "Broken.java").write_text("public class Broken { void f() { \n", encoding="utf-8")
        (repo / "empty.java").write_text("", encoding="utf-8")
        (repo / "worker.go").write_text("package main\nfunc main() {}\n", encoding="utf-8")
        (repo / "payroll.cob").write_text("       IDENTIFICATION DIVISION.\n", encoding="utf-8")
        (repo / "config.json").write_text('{"env": "prod"}\n', encoding="utf-8")

        result, _sources, _index = analyze(repo, repo_name="polyglot_repo")
        s = result.summary
        self.assertEqual(s["analysis_status"], "partial")
        self.assertIn("Python", s["languages"])
        self.assertIn("JavaScript", s["languages"])
        self.assertIn("JSX", s["languages"])
        self.assertIn("TypeScript", s["languages"])
        self.assertIn("TSX", s["languages"])
        self.assertIn("Java", s["languages"])

        # Both syntax errors captured without stopping other files
        err_files = {e["file"] for e in s["parse_errors"]}
        self.assertIn("broken.py", err_files)
        self.assertIn("Broken.java", err_files)

        breakdown = {b["id"]: b for b in s["language_breakdown"]}
        self.assertTrue(breakdown["python"]["supported"])
        self.assertTrue(breakdown["java"]["supported"])
        self.assertTrue(breakdown["go"]["supported"])
        self.assertEqual(breakdown["go"]["status"], "supported")
        self.assertFalse(breakdown["cobol"]["supported"])
        self.assertEqual(breakdown["cobol"]["status"], "planned")
        self.assertNotIn("config", breakdown)


if __name__ == "__main__":
    unittest.main()
